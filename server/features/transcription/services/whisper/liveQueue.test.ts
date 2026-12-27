// Tests for the transcription queue's account of a run.
//
// The engine is a stub `transcribeFile`: what is under test is what the
// queue records about a run — audio totals, throughput, the device each
// utterance ran on, the retry ladder, the snapshot it leaves in the
// manifest — and none of that needs Python. Each test gets a fresh module,
// because the GPU-unavailable flag is deliberately module-level and only a
// server restart clears it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TranscribeOptions, TranscribeResult } from './invoke.js'
import type { SessionManifest } from '../sessions/sessionManifest.js'
import { throughputOf } from '../sessions/liveSessionBridge.js'

type TranscribeFn = (opts: TranscribeOptions) => Promise<TranscribeResult>

let WORK: string
let transcribeFile: ReturnType<typeof vi.fn<TranscribeFn>>
let resetGpuWorker: ReturnType<typeof vi.fn<() => Promise<void>>>

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(os.tmpdir(), 'live-queue-test-'))
  vi.resetModules()
  vi.doMock('../../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../../platform/appData.js')>('../../../../platform/appData.js')
    return {
      ...actual,
      sessionsRoot: () => path.join(WORK, 'sessions'),
      configDir: () => WORK,
      // These resolve configDir inside the real module, so they need their
      // own overrides or the queue would read the developer's own files.
      glossaryFile: () => path.join(WORK, 'glossary.json'),
      speakersFile: () => path.join(WORK, 'speakers.json'),
    }
  })
  // No lore folder unless a test names one, so nothing is copied out of WORK.
  vi.doMock('../../../../platform/loreRoot.js', async () => {
    const actual = await vi.importActual<typeof import('../../../../platform/loreRoot.js')>('../../../../platform/loreRoot.js')
    return { ...actual, resolveLoreRoot: async () => ({ root: null, source: 'none' as const, notes: [] }) }
  })
  transcribeFile = vi.fn<TranscribeFn>()
  resetGpuWorker = vi.fn<() => Promise<void>>(async () => {})
  vi.doMock('./invoke.js', () => ({
    transcribeFile,
    activeEngine: async () => 'faster-whisper',
    resetGpuWorker,
    getEngineInfo: () => undefined,
    isCudaClassError: (message: string) =>
      /cuda|cudnn|cublas|out of memory|device-side assert/i.test(message),
    buildInitialPrompt: (names: string[]) => names.join(', '),
  }))
})

afterEach(async () => {
  vi.doUnmock('./invoke.js')
  vi.doUnmock('../appData.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function stubResult(over: Partial<TranscribeResult> = {}): TranscribeResult {
  return {
    speakerId: 'a',
    speakerDisplay: 'A',
    durationMs: 1000,
    elapsedMs: 10,
    model: 'large-v3',
    device: 'cuda',
    language: 'en',
    segments: [{ startMs: 0, endMs: 900, text: 'hello there', words: [], confidence: null }],
    ...over,
  }
}

type Seed = { speaker: string; durationMs: number }

/** Utterances land in the manifest in the order given, back to back. */
async function seedSession(id: string, seeds: Seed[]): Promise<void> {
  const dir = path.join(WORK, 'sessions', id)
  await fs.mkdir(dir, { recursive: true })
  const participants: SessionManifest['participants'] = []
  let cursor = 0
  seeds.forEach((seed, i) => {
    let participant = participants.find((p) => p.discordUserId === seed.speaker)
    if (!participant) {
      participant = {
        discordUserId: seed.speaker,
        discordDisplayName: seed.speaker.toUpperCase(),
        utterances: [],
      }
      participants.push(participant)
    }
    participant.utterances.push({
      utteranceId: `u_${i}`,
      startedAtMs: cursor,
      endedAtMs: cursor + seed.durationMs,
      filename: `u_${i}.flac`,
      durationMs: seed.durationMs,
    })
    cursor += seed.durationMs
  })
  const manifest: SessionManifest = {
    version: 1,
    sessionId: id,
    guildId: '',
    voiceChannelId: '',
    voiceChannelName: 'Test',
    startedAt: new Date().toISOString(),
    endedAt: null,
    participants,
    processing: { transcribedAt: null, sbvPath: null },
  }
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
}

async function readManifestFile(id: string): Promise<SessionManifest> {
  const raw = await fs.readFile(path.join(WORK, 'sessions', id, 'manifest.json'), 'utf8')
  return JSON.parse(raw) as SessionManifest
}

async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<void> {
  const until = Date.now() + timeoutMs
  while (!pred()) {
    if (Date.now() > until) throw new Error('waitFor timed out')
    await sleep(5)
  }
}

describe('liveQueue — the account of a run', () => {
  it('records audio totals, utterance counts, throughput and a snapshot after every utterance', async () => {
    await seedSession('s1', [
      { speaker: 'a', durationMs: 60_000 },
      { speaker: 'b', durationMs: 30_000 },
    ])
    const queue = await import('./liveQueue.js')
    const runStatesSeen: string[] = []
    const snapshotDoneSeen: Array<number | undefined> = []
    let calls = 0
    transcribeFile.mockImplementation(async () => {
      calls += 1
      const first = calls === 1
      runStatesSeen.push(queue.getLiveSessionState('s1')!.runState)
      snapshotDoneSeen.push((await readManifestFile('s1')).processing.progress?.utterancesDone)
      await sleep(first ? 30 : 15)
      return stubResult({ durationMs: first ? 60_000 : 30_000, elapsedMs: first ? 30 : 15 })
    })

    const t0 = Date.now()
    const state = await queue.transcribeExistingSession('s1')
    const t1 = Date.now()

    expect(state.utterancesTotal).toBe(2)
    expect(state.utterancesDone).toBe(2)
    expect(state.totalAudioMs).toBe(90_000)
    expect(state.processedAudioMs).toBe(90_000)
    // 90 s of audio in 45 ms of engine time.
    expect(throughputOf(state.completed)).toBe(2000)
    expect(state.lastActivityAt).toBeGreaterThanOrEqual(t0)
    expect(state.lastActivityAt).toBeLessThanOrEqual(t1)
    expect(state.runState).toBe('done')
    expect(state.current).toBeNull()
    expect(state.devices).toEqual({ cuda: 2 })
    expect(state.engine).toMatchObject({ device: 'cuda', fallback: false, model: 'large-v3' })
    expect(state.errors).toEqual([])
    expect(runStatesSeen).toEqual(['transcribing', 'transcribing'])
    // One snapshot before the first utterance, then one after each.
    expect(snapshotDoneSeen).toEqual([0, 1])
    expect(queue.isLiveSessionRunning('s1')).toBe(false)

    const manifest = await readManifestFile('s1')
    expect(manifest.processing.transcribedAt).toBeTruthy()
    expect(manifest.processing.sbvPath).toBe('session.sbv')
    expect(manifest.processing.errors).toEqual([])
    expect(manifest.processing.devices).toEqual({ cuda: 2 })
    expect(manifest.processing.progress).toMatchObject({
      runState: 'done',
      startedAt: state.startedAt,
      utterancesTotal: 2,
      utterancesDone: 2,
      totalAudioMs: 90_000,
      processedAudioMs: 90_000,
      throughput: 2000,
      devices: { cuda: 2 },
      failure: null,
    })
    const sbv = await fs.readFile(path.join(WORK, 'sessions', 's1', 'session.sbv'), 'utf8')
    expect(sbv).toContain('[A] hello there')
    expect(sbv).toContain('[B] hello there')
  })

  it('copies the finished SBV to the Output folder, again when a speaker gets a name', async () => {
    await seedSession('s9', [{ speaker: 'a', durationMs: 1000 }])
    const out = path.join(WORK, 'output')
    vi.doMock('../../../../platform/loreRoot.js', async () => {
      const actual = await vi.importActual<typeof import('../../../../platform/loreRoot.js')>('../../../../platform/loreRoot.js')
      return { ...actual, resolveLoreRoot: async () => ({ root: out, source: 'chosen', notes: [] }) }
    })
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () => stubResult())
    await queue.transcribeExistingSession('s9')
    const raw = await fs.readdir(path.join(out, 'Transcripts', 'Raw'))
    expect(raw).toHaveLength(1)
    expect(raw[0]).toMatch(/_s9\.sbv$/)
    const speakers = [{ discordUserId: 'a', discordDisplayName: 'A', playerName: '', characterName: 'Rowan' }]
    await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers }))
    queue.forgetLiveSession('s9')
    await queue.refreshLiveSbv('s9')
    const copy = await fs.readFile(path.join(out, 'Transcripts', 'Raw', raw[0]), 'utf8')
    expect(copy).toContain('[Rowan]')
    expect(copy).not.toContain('[A]')
  })

  it('progress and status callbacks drive current.progressMs, lastActivityAt and runState', async () => {
    await seedSession('s2', [{ speaker: 'a', durationMs: 60_000 }])
    const queue = await import('./liveQueue.js')
    const seen: Array<Record<string, unknown>> = []
    transcribeFile.mockImplementation(async (opts) => {
      const state = queue.getLiveSessionState('s2')!
      const before = state.lastActivityAt!
      seen.push({ attempt: state.current?.attempt, audioMs: state.current?.audioMs })
      opts.onStatus?.('loading_model')
      seen.push({ runState: state.runState })
      await sleep(10)
      opts.onStatus?.('transcribing')
      opts.onProgress?.({ processedMs: 12_000, durationMs: 60_000 })
      seen.push({
        runState: state.runState,
        progressMs: state.current?.progressMs,
        bumped: state.lastActivityAt! > before,
        // Completed audio only; the in-flight figure is added at response time.
        processedAudioMs: state.processedAudioMs,
      })
      return stubResult({ durationMs: 60_000 })
    })

    await queue.transcribeExistingSession('s2')

    expect(seen).toEqual([
      { attempt: 1, audioMs: 60_000 },
      { runState: 'loading_model' },
      { runState: 'transcribing', progressMs: 12_000, bumped: true, processedAudioMs: 0 },
    ])
  })

  it('resets the GPU worker once after a CUDA-class failure and retries on the GPU', async () => {
    await seedSession('s3', [{ speaker: 'a', durationMs: 5_000 }])
    const queue = await import('./liveQueue.js')
    transcribeFile
      .mockRejectedValueOnce(new Error('CUDA error: out of memory'))
      .mockResolvedValueOnce(stubResult({ durationMs: 5_000 }))

    const state = await queue.transcribeExistingSession('s3')

    expect(resetGpuWorker).toHaveBeenCalledTimes(1)
    expect(transcribeFile).toHaveBeenCalledTimes(2)
    // The retry stayed on the GPU: no device override.
    expect(transcribeFile.mock.calls[1][0].device).toBeUndefined()
    expect(state.engine).toMatchObject({ device: 'cuda', fallback: false })
    expect(state.engine?.fallbackReason).toBeUndefined()
    expect(state.devices).toEqual({ cuda: 1 })
    expect(state.utterancesDone).toBe(1)
    expect(state.processedAudioMs).toBe(5_000)
    expect(state.errors).toEqual([expect.stringMatching(/^note: .*GPU worker reset/)])
  })

  it('falls back to the CPU after two GPU failures and sends later utterances straight there', async () => {
    await seedSession('s4', [
      { speaker: 'a', durationMs: 5_000 },
      { speaker: 'a', durationMs: 5_000 },
    ])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async (opts) =>
      stubResult({ durationMs: 5_000, device: opts.device === 'cpu' ? 'cpu' : 'cuda' }),
    )
    transcribeFile
      .mockRejectedValueOnce(new Error('worker exited with code 1'))
      .mockRejectedValueOnce(new Error('worker exited with code 1'))

    const state = await queue.transcribeExistingSession('s4')

    // Not a CUDA-class message, so no reset.
    expect(resetGpuWorker).not.toHaveBeenCalled()
    // GPU, GPU, CPU for the first utterance; CPU only for the second.
    expect(transcribeFile.mock.calls.map((c) => c[0].device ?? 'gpu')).toEqual(['gpu', 'gpu', 'cpu', 'cpu'])
    expect(state.engine).toMatchObject({
      device: 'cpu',
      computeType: 'int8',
      fallback: true,
      fallbackReason: 'worker exited with code 1',
    })
    expect(state.devices).toEqual({ cpu: 2 })
    expect(state.utterancesDone).toBe(2)
    expect(state.processedAudioMs).toBe(10_000)
    // The transition is noted once, not once per utterance.
    expect(state.errors.filter((e) => e.startsWith('note:'))).toHaveLength(1)
    expect(state.errors[0]).toMatch(/GPU unavailable/)

    const manifest = await readManifestFile('s4')
    expect(manifest.processing.devices).toEqual({ cpu: 2 })
    expect(manifest.processing.errors).toHaveLength(1)
    expect(manifest.processing.progress?.engine).toMatchObject({
      device: 'cpu',
      fallback: true,
      fallbackReason: 'worker exited with code 1',
    })
  })

  it('an utterance that fails on all three attempts is counted, listed and persisted, and the run finishes', async () => {
    await seedSession('s5', [
      { speaker: 'a', durationMs: 5_000 },
      { speaker: 'a', durationMs: 7_000 },
    ])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () => stubResult({ durationMs: 7_000, costUsd: 0.02 }))
    transcribeFile
      .mockRejectedValueOnce(new Error('worker exited with code 1'))
      .mockRejectedValueOnce(new Error('worker exited with code 1'))
      .mockRejectedValueOnce(Object.assign(new Error('CPU worker exited with code 1'), { costUsd: 0.01 }))

    const state = await queue.transcribeExistingSession('s5')

    expect(state.runState).toBe('done')
    expect(state.utterancesDone).toBe(2)
    expect(state.utterancesTotal).toBe(2)
    // Only the utterance that completed counts towards the audio done.
    expect(state.processedAudioMs).toBe(7_000)
    expect(state.devices).toEqual({ cuda: 1 })
    // What the failed one was charged is money spent all the same.
    expect(state.costUsd).toBeCloseTo(0.03)
    expect(state.errors).toEqual(['a/u_0: CPU worker exited with code 1'])
    // The CPU did not succeed, so the GPU is still tried first.
    expect(transcribeFile.mock.calls.map((c) => c[0].device ?? 'gpu')).toEqual(['gpu', 'gpu', 'cpu', 'gpu'])

    const manifest = await readManifestFile('s5')
    expect(manifest.processing.errors).toEqual(['a/u_0: CPU worker exited with code 1'])
    expect(manifest.processing.progress).toMatchObject({ runState: 'done', utterancesDone: 2 })
  })

  it('reports the run in the server log as counts, never names or error text', async () => {
    await seedSession('s5b', [
      { speaker: 'a', durationMs: 5_000 },
      { speaker: 'a', durationMs: 7_000 },
    ])
    const lines: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () => stubResult({ durationMs: 7_000 }))
    transcribeFile
      .mockRejectedValueOnce(new Error('worker exited with code 1'))
      .mockRejectedValueOnce(new Error('worker exited with code 1'))
      .mockRejectedValueOnce(new Error('CPU worker exited with code 1'))

    await queue.transcribeExistingSession('s5b')
    log.mockRestore()

    expect(lines.filter((l) => l.startsWith('[status]'))).toEqual([
      "[status] Transcribing session audio: started. Keep Tusk's Tomes running.",
      expect.stringContaining('1 of 2 clips (50%)'),
      expect.stringContaining('clips that could not be transcribed: 1.'),
    ])
  })

  it('names a track by its number in the log, and keeps the speaker in the run\'s own list', async () => {
    const account = '123456789012345678'
    await seedSession('s5c', [
      { speaker: 'a', durationMs: 5_000 },
      { speaker: account, durationMs: 7_000 },
    ])
    const lines: string[] = []
    const spies = (['log', 'warn', 'error'] as const).map((kind) =>
      vi.spyOn(console, kind).mockImplementation((...said: unknown[]) => void lines.push(said.map(String).join(' '))),
    )
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async (request) => {
      if (request.audio.includes(account)) throw new Error(`could not decode ${request.audio}`)
      return stubResult({ durationMs: 5_000 })
    })

    const state = await queue.transcribeExistingSession('s5c')
    for (const spy of spies) spy.mockRestore()

    const log = lines.join('\n')
    expect(log).toContain('[liveQueue] done  track 1, u_')
    expect(log).toContain('[liveQueue] retry track 2, u_')
    expect(log).toContain('[liveQueue] FAIL track 2, u_')
    expect(log).not.toContain(account)
    expect(state.errors.join('\n')).toContain(`${account}/u_`)
  })

  it('failLiveSession marks a live run failed and persists the failure', async () => {
    await seedSession('s6', [{ speaker: 'a', durationMs: 5_000 }])
    const queue = await import('./liveQueue.js')
    let release: (() => void) | undefined
    transcribeFile.mockImplementation(
      () =>
        new Promise<TranscribeResult>((resolve) => {
          release = () => resolve(stubResult({ durationMs: 5_000 }))
        }),
    )

    const run = queue.transcribeExistingSession('s6')
    await waitFor(() => release !== undefined)
    expect(queue.isLiveSessionRunning('s6')).toBe(true)

    await queue.failLiveSession('s6', 'disk full')

    const state = queue.getLiveSessionState('s6')!
    expect(state.runState).toBe('failed')
    expect(state.failure).toBe('disk full')
    expect(state.current).toBeNull()
    expect(queue.isLiveSessionRunning('s6')).toBe(false)
    expect((await readManifestFile('s6')).processing.progress).toMatchObject({
      runState: 'failed',
      failure: 'disk full',
      utterancesTotal: 1,
    })

    // Let the parked utterance through so nothing is left draining.
    release!()
    await run
  })

  it('failLiveSession records the failure on the manifest when nothing is in memory', async () => {
    await seedSession('s7', [{ speaker: 'a', durationMs: 5_000 }])
    const queue = await import('./liveQueue.js')

    await queue.failLiveSession('s7', 'session directory vanished')

    expect(queue.getLiveSessionState('s7')).toBeUndefined()
    expect((await readManifestFile('s7')).processing.progress).toMatchObject({
      runState: 'failed',
      failure: 'session directory vanished',
    })
  })

  it('a second call while a run is under way joins it instead of enqueuing the manifest again', async () => {
    await seedSession('s8', [
      { speaker: 'a', durationMs: 1_000 },
      { speaker: 'a', durationMs: 1_000 },
      { speaker: 'b', durationMs: 1_000 },
    ])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () => {
      await sleep(5)
      return stubResult({ durationMs: 1_000 })
    })

    const [first, second] = await Promise.all([
      queue.transcribeExistingSession('s8'),
      queue.transcribeExistingSession('s8'),
    ])

    expect(transcribeFile).toHaveBeenCalledTimes(3)
    expect(second).toBe(first)
    expect(first.utterancesTotal).toBe(3)
    expect(first.utterancesDone).toBe(3)
    expect(first.segments).toHaveLength(3)
    expect(first.runState).toBe('done')
  })

  it('a recording deleted part way is not transcribed further, and nothing of it is written again', async () => {
    await seedSession('gone', [
      { speaker: 'a', durationMs: 1_000 },
      { speaker: 'a', durationMs: 1_000 },
      { speaker: 'b', durationMs: 1_000 },
    ])
    const queue = await import('./liveQueue.js')
    const dir = path.join(WORK, 'sessions', 'gone')
    transcribeFile.mockImplementation(async () => {
      await fs.rm(dir, { recursive: true })
      return stubResult({ durationMs: 1_000 })
    })
    await expect(queue.transcribeExistingSession('gone')).rejects.toThrow(/deleted/)
    expect(transcribeFile).toHaveBeenCalledTimes(1)
    await expect(fs.access(dir)).rejects.toThrow()
  })

  it('a run after a finished one starts from fresh counters', async () => {
    await seedSession('s9', [{ speaker: 'a', durationMs: 2_000 }])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () => stubResult({ durationMs: 2_000 }))

    const first = await queue.transcribeExistingSession('s9')
    const second = await queue.transcribeExistingSession('s9')

    expect(second).not.toBe(first)
    expect(second.utterancesDone).toBe(1)
    expect(second.processedAudioMs).toBe(2_000)
    expect(second.segments).toHaveLength(1)
    expect(transcribeFile).toHaveBeenCalledTimes(2)
  })
})

// Re-labelling a finished session (F37). Both callers of
// transcribeExistingSession drop the in-memory state straight after the run,
// so a refresh has to rebuild the cues from what the run left on disk: the
// manifest's utterance offsets and each utterance's saved engine result.
describe('liveQueue — re-labelling a session whose run has been forgotten', () => {
  const words = (spans: Array<[number, number, string]>) =>
    spans.map(([startMs, endMs, text]) => ({ startMs, endMs, text, confidence: 0.9 }))

  /** Two speakers; speaker a's one segment holds a 3 s silence, so it splits in two. */
  async function transcribeAndForget(id: string) {
    await seedSession(id, [
      { speaker: 'a', durationMs: 8_000 },
      { speaker: 'b', durationMs: 2_000 },
    ])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async (opts) =>
      opts.speakerId === 'a'
        ? stubResult({
            segments: [{
              startMs: 0, endMs: 6_500, text: 'the caravan stops here', confidence: null,
              words: words([[0, 400, 'the'], [400, 900, 'caravan'], [4_000, 4_600, 'stops'], [4_600, 6_500, 'here']]),
            }],
          })
        : stubResult({ segments: [{ startMs: 100, endMs: 1_500, text: 'by the marsh', words: [], confidence: null }] }),
    )
    await queue.transcribeExistingSession(id)
    const sbvPath = path.join(WORK, 'sessions', id, 'session.sbv')
    const finalSbv = await fs.readFile(sbvPath, 'utf8')
    queue.forgetLiveSession(id)
    expect(queue.getLiveSessionState(id)).toBeUndefined()
    return { queue, sbvPath, finalSbv }
  }

  const timestampLines = (sbv: string) => sbv.split('\n').filter((l) => /^\d+:\d\d:\d\d\.\d{3},/.test(l))

  it('rewrites the labels from the saved mapping and keeps every cue and timestamp', async () => {
    const { queue, sbvPath, finalSbv } = await transcribeAndForget('r1')
    expect(finalSbv).toContain('[A] the caravan')
    await fs.writeFile(
      path.join(WORK, 'speakers.json'),
      JSON.stringify({ version: 1, speakers: [{ discordUserId: 'a', discordDisplayName: 'A', playerName: 'Player 2', characterName: 'Rowan' }] }),
    )

    await queue.refreshLiveSbv('r1')

    const after = await fs.readFile(sbvPath, 'utf8')
    expect(after).toContain('[Rowan (Player 2)] the caravan')
    expect(after).not.toContain('[A]')
    expect(after).toContain('[B] by the marsh')
    expect(timestampLines(after)).toEqual(timestampLines(finalSbv))
    // Rebuilding must not bring the forgotten run back: /live would then
    // prefer an empty in-memory account over the manifest's snapshot.
    expect(queue.getLiveSessionState('r1')).toBeUndefined()
  })

  it('with no mapping change, the rebuilt transcript is byte-identical to the one the run wrote', async () => {
    const { queue, sbvPath, finalSbv } = await transcribeAndForget('r2')
    // the gap split happened, so the rebuild has to split the same way
    expect(timestampLines(finalSbv)).toHaveLength(3)

    await queue.refreshLiveSbv('r2')

    expect(await fs.readFile(sbvPath, 'utf8')).toBe(finalSbv)
  })

  it('a transcript made before lines kept their first word is mended by labelling it again', async () => {
    await seedSession('r6', [{ speaker: 'a', durationMs: 12_000 }])
    const queue = await import('./liveQueue.js')
    transcribeFile.mockImplementation(async () =>
      stubResult({
        segments: [{
          startMs: 0, endMs: 9_000, text: 'the caravan stops I hear bells', confidence: null,
          words: words([[0, 400, 'the'], [400, 900, 'caravan'], [900, 1_400, 'stops'], [1_400, 2_000, 'I'], [8_000, 8_400, 'hear'], [8_400, 9_000, 'bells']]),
        }],
      }),
    )
    await queue.transcribeExistingSession('r6')
    queue.forgetLiveSession('r6')
    const sbvPath = path.join(WORK, 'sessions', 'r6', 'session.sbv')
    await fs.writeFile(sbvPath, '0:00:00.000,0:00:02.000\n[A] the caravan stops I\n\n0:00:08.000,0:00:09.000\n[A] hear bells\n')

    await queue.refreshLiveSbv('r6')

    const after = await fs.readFile(sbvPath, 'utf8')
    expect(after).toContain('0:00:00.000,0:00:01.400\n[A] the caravan stops\n')
    expect(after).toContain('0:00:08.000,0:00:09.000\n[A] I hear bells')
  })

  it('a failed run kept in memory does not overwrite the finished transcript', async () => {
    const { queue, sbvPath, finalSbv } = await transcribeAndForget('r4')
    // A second run fails before any utterance finishes: its state is kept,
    // with no cues, so the panel can show the failure.
    transcribeFile.mockImplementation(async () => { throw new Error('model failed to load') })
    await queue.transcribeExistingSession('r4').catch(() => {})
    await queue.failLiveSession('r4', 'model failed to load')
    expect(queue.getLiveSessionState('r4')?.runState).toBe('failed')
    await fs.writeFile(sbvPath, finalSbv) // what the user had before the rerun

    await queue.refreshLiveSbv('r4')

    expect(await fs.readFile(sbvPath, 'utf8')).toBe(finalSbv)
  })

  it('a saved result that cannot be read stops the refresh instead of dropping its cues', async () => {
    const { queue, sbvPath, finalSbv } = await transcribeAndForget('r5')
    const dir = path.join(WORK, 'sessions', 'r5', 'transcripts', 'a')
    const [first] = await fs.readdir(dir)
    await fs.writeFile(path.join(dir, first), '{ not json')

    await expect(queue.refreshLiveSbv('r5')).rejects.toThrow()
    expect(await fs.readFile(sbvPath, 'utf8')).toBe(finalSbv)
  })

  it('says so when nothing on disk can be re-labelled, and writes no transcript', async () => {
    await seedSession('r3', [{ speaker: 'a', durationMs: 1_000 }])
    const queue = await import('./liveQueue.js')

    await expect(queue.refreshLiveSbv('r3')).rejects.toThrow(/nothing/i)
    await expect(fs.stat(path.join(WORK, 'sessions', 'r3', 'session.sbv'))).rejects.toThrow()
  })
})

describe('liveQueue: the names Whisper is given', () => {
  it.each([true, false])('are the saved corrections only, with nameHints saved as %s by an earlier version', async (nameHints) => {
    await seedSession('h1', [{ speaker: 'a', durationMs: 1000 }])
    await fs.writeFile(path.join(WORK, 'transcription-engine.json'), JSON.stringify({ version: 1, nameHints }))
    await fs.writeFile(
      path.join(WORK, 'glossary.json'),
      JSON.stringify({
        version: 1,
        safeReplacements: [{ from: 'thornwick', to: 'Thornwyke' }],
        contextualHints: [{ canonical: 'Corvane', notes: '' }],
      }),
    )
    transcribeFile.mockImplementation(async () => stubResult())
    const queue = await import('./liveQueue.js')
    await queue.transcribeExistingSession('h1')
    const request = transcribeFile.mock.calls[0][0]
    expect(request.initialPrompt).toBe('Corvane, Thornwyke')
    expect(request).not.toHaveProperty('hotwords')
  })
})

describe('liveQueue — trying a cloud run again', () => {
  const cloud = () => stubResult({ model: 'openai/whisper-large-v3 (OpenRouter)', device: 'cloud' })

  async function cloudEngine() {
    await fs.writeFile(path.join(WORK, 'transcription-engine.json'), JSON.stringify({ version: 1, engine: 'openrouter' }))
    vi.doMock('./invoke.js', () => ({
      transcribeFile,
      activeEngine: async () => 'openrouter',
      resetGpuWorker,
      getEngineInfo: () => undefined,
      isCudaClassError: () => false,
      buildInitialPrompt: () => '',
    }))
    return import('./liveQueue.js')
  }

  it('cut off again before the next track, still says what it has', async () => {
    await seedSession('c2', [
      { speaker: 'a', durationMs: 1000 },
      { speaker: 'b', durationMs: 1000 },
    ])
    const queue = await cloudEngine()
    transcribeFile.mockResolvedValueOnce(cloud()).mockRejectedValueOnce(new Error('OpenRouter could not be reached.'))
    await queue.transcribeExistingSession('c2')

    queue.forgetLiveSession('c2')
    // The second track never comes back, as when the server stops under it.
    let release = () => {}
    transcribeFile.mockReset()
    transcribeFile.mockImplementation(() => new Promise((resolve) => { release = () => resolve(cloud()) }))
    const run = queue.transcribeExistingSession('c2')
    await vi.waitFor(() => expect(transcribeFile).toHaveBeenCalled())
    const { progress } = (await readManifestFile('c2')).processing
    expect(progress).toMatchObject({ utterancesDone: 1, utterancesTotal: 2 })
    release()
    await run
  })

  it('keeps what was already paid for and sends only the track that failed', async () => {
    await seedSession('c1', [
      { speaker: 'a', durationMs: 1000 },
      { speaker: 'b', durationMs: 1000 },
    ])
    const queue = await cloudEngine()
    transcribeFile.mockResolvedValueOnce(cloud()).mockRejectedValueOnce(new Error('OpenRouter could not be reached.'))
    await queue.transcribeExistingSession('c1')
    expect((await readManifestFile('c1')).processing.errors).toHaveLength(1)

    queue.forgetLiveSession('c1')
    transcribeFile.mockClear()
    transcribeFile.mockResolvedValue(cloud())
    const state = await queue.transcribeExistingSession('c1')

    expect(transcribeFile).toHaveBeenCalledTimes(1)
    expect(transcribeFile.mock.calls[0][0].speakerId).toBe('b')
    expect(state.utterancesDone).toBe(2)
    expect(state.segments).toHaveLength(2)
    expect(state.errors).toEqual(['note: 1 already transcribed; kept, not done again'])
  })

  it('a run in which nothing was transcribed fails, and is not marked as a finished transcript', async () => {
    await seedSession('c2', [{ speaker: 'a', durationMs: 1000 }])
    const queue = await cloudEngine()
    transcribeFile.mockRejectedValue(new Error('OpenRouter says the account is out of credit.'))
    const state = await queue.transcribeExistingSession('c2')

    expect(state.runState).toBe('failed')
    expect(state.failure).toBe('OpenRouter says the account is out of credit.')
    const manifest = await readManifestFile('c2')
    expect(manifest.processing.sbvPath).toBeNull()
    expect(manifest.processing.progress?.runState).toBe('failed')
  })

  it('keeps the transcript it had when trying again transcribes nothing', async () => {
    await seedSession('c3', [
      { speaker: 'a', durationMs: 1000 },
      { speaker: 'b', durationMs: 1000 },
    ])
    const queue = await cloudEngine()
    transcribeFile.mockResolvedValueOnce(cloud()).mockRejectedValueOnce(new Error('dropped'))
    await queue.transcribeExistingSession('c3')
    const before = await fs.readFile(path.join(WORK, 'sessions', 'c3', 'session.sbv'), 'utf8')
    // The one saved result is gone too, so every track has to be done again.
    await fs.rm(path.join(WORK, 'sessions', 'c3', 'transcripts'), { recursive: true })
    queue.forgetLiveSession('c3')
    transcribeFile.mockRejectedValue(new Error('no credit'))
    const state = await queue.transcribeExistingSession('c3')

    expect(state.runState).toBe('done')
    expect((await readManifestFile('c3')).processing.sbvPath).toBe('session.sbv')
    expect(await fs.readFile(path.join(WORK, 'sessions', 'c3', 'session.sbv'), 'utf8')).toBe(before)
  })
})
