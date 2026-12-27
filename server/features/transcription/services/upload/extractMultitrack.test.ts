// Zip Slip defence regression. zipAudio.ts iterates the zip
// entries before extraction and rejects any whose resolved target
// escapes the workdir.
//
// adm-zip itself sanitises `../` segments away on addFile() — so a
// proper hostile zip can't be constructed through its public API.
// The runtime defence still matters because the .zip on disk could
// have been crafted by another library (or by hand) with traversal
// entries intact; that's the actual attack scenario.
//
// This test exercises the predicate directly on a synthesised entry
// list rather than crafting a real malicious archive (which would
// require building a zip header by hand).

import AdmZip from 'adm-zip'
import { describe, expect, it } from 'vitest'
import path from 'node:path'

// Import the REAL predicate from the production module. Phase 6.3
// closed the copy-paste regression that previously had a stale copy
// here. A future change to that predicate trips this
// test the same day, not weeks later in a /ship.
import { isEntrySafe } from './zipAudio.js'

describe('Zip Slip predicate (workdir containment)', () => {
  const workdir = path.resolve('/tmp/zipslip-fixture')

  // Hostile entry names — must all be rejected.
  const hostile = [
    '../escape.flac',
    '../../escape.flac',
    '../../../etc/passwd',
    '/etc/passwd',
    '/C:/Windows/System32/foo',
    'sub/../../escape.flac',
    'a/../../../../../escape.flac',
  ]
  for (const name of hostile) {
    it(`rejects hostile entry ${JSON.stringify(name)}`, () => {
      expect(isEntrySafe(workdir, name)).toBe(false)
    })
  }

  // Benign entries — must all pass.
  const benign = [
    'a.flac',
    'sub/b.flac',
    'deep/nested/path/c.flac',
    './d.flac',
  ]
  for (const name of benign) {
    it(`accepts benign entry ${JSON.stringify(name)}`, () => {
      expect(isEntrySafe(workdir, name)).toBe(true)
    })
  }
})

// ── Duration probing ────────────────────────────────────────────────────
//
// A chunk's length is max(track durations), and the NEXT batch's start
// offset is the running total of chunk lengths. So a mis-read duration
// doesn't just mislabel one track — it shifts every following part of a
// staged upload down the timeline.
//
// ffmpeg's `Duration:` header is a bitrate estimate for raw streams with
// no container index. The strings below are real ffmpeg output for a
// Craig ADTS .aac track whose measured length is 1h41m23s: the header
// claims 8h19m14s, a 4.9x overshoot.

import { parseHeaderDurationMs, parseLastProgressTimeMs } from './extractMultitrack.js'

const CRAIG_AAC_STDERR = `[aac @ 0000021a664c1980] Estimating duration from bitrate, this may be inaccurate
  Duration: 08:19:14.94, bitrate: 5 kb/s
  Stream #0:0: Audio: aac (LC), 48000 Hz, stereo, fltp, 5 kb/s
size=       0kB time=00:00:00.00 bitrate=N/A speed=N/A
size=N/A time=00:29:21.57 bitrate=N/A speed=3.52e+03x
size=N/A time=01:22:18.81 bitrate=N/A speed=3.29e+03x
size=N/A time=01:41:23.26 bitrate=N/A speed=3.3e+03x`

describe('duration probe parsing', () => {
  it('takes the measured end-of-stream, not the bitrate estimate', () => {
    // 1h41m23.26s — the real length.
    expect(parseLastProgressTimeMs(CRAIG_AAC_STDERR)).toBe(6083260)
  })

  it('would have produced the bogus 8h19m offset from the header alone', () => {
    // Pins the actual regression: this is the value that landed in a real
    // manifest as Part 2's startedAtMs.
    expect(parseHeaderDurationMs(CRAIG_AAC_STDERR)).toBe(29954940)
  })

  it('measured duration is far enough off the estimate to matter', () => {
    const measured = parseLastProgressTimeMs(CRAIG_AAC_STDERR)
    const estimated = parseHeaderDurationMs(CRAIG_AAC_STDERR)
    expect(estimated / measured).toBeGreaterThan(4)
  })

  it('takes the LAST progress line, not the first', () => {
    expect(parseLastProgressTimeMs('time=00:00:01.00\ntime=00:10:00.50')).toBe(600500)
  })

  it('returns 0 when ffmpeg produced no usable output', () => {
    expect(parseLastProgressTimeMs('')).toBe(0)
    expect(parseLastProgressTimeMs('time=N/A')).toBe(0)
    expect(parseHeaderDurationMs('')).toBe(0)
    expect(parseHeaderDurationMs('Duration: N/A, bitrate: N/A')).toBe(0)
  })

  it('handles a duration with no fractional part and multi-hour values', () => {
    expect(parseHeaderDurationMs('Duration: 100:00:00, bitrate: 1 kb/s')).toBe(360000000)
    expect(parseLastProgressTimeMs('time=01:02:03')).toBe(3723000)
  })
})

// ── Unreadable audio refusal (F37 part 2) ───────────────────────────────
//
// A plain text file renamed `.wav` used to pass through probeDurationMs()
// as 0 ms and be saved as a 0:00 session with no error.

import { afterAll, beforeAll, beforeEach } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { appendMultitrackUpload, extractMultitrackUpload } from './extractMultitrack.js'
import { listSessions, readManifest } from '../sessions/sessionManifest.js'

const hasFfmpeg = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

function makeSilentWav(targetPath: string, durationSec: number): void {
  const res = spawnSync(
    process.env.FFMPEG_PATH || 'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', String(durationSec), targetPath],
    { stdio: 'pipe' },
  )
  if (res.status !== 0) {
    throw new Error(`ffmpeg failed to create silent fixture: ${res.stderr?.toString()}`)
  }
}

describe.skipIf(!hasFfmpeg)('unreadable audio refusal', () => {
  let sessionsDir: string
  let inputsDir: string
  let priorSessionsDir: string | undefined

  beforeAll(async () => {
    priorSessionsDir = process.env.TUSKS_SESSIONS_DIR
    sessionsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-extract-sessions-'))
    inputsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-extract-inputs-'))
    process.env.TUSKS_SESSIONS_DIR = sessionsDir
  })

  beforeEach(async () => {
    const existing = await fs.readdir(sessionsDir)
    for (const name of existing) {
      await fs.rm(path.join(sessionsDir, name), { recursive: true, force: true })
    }
  })

  afterAll(async () => {
    if (priorSessionsDir === undefined) delete process.env.TUSKS_SESSIONS_DIR
    else process.env.TUSKS_SESSIONS_DIR = priorSessionsDir
    await fs.rm(sessionsDir, { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(inputsDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('refuses a plain text file renamed .wav and leaves no session on disk', async () => {
    const brokenPath = path.join(inputsDir, 'broken.wav')
    await fs.writeFile(brokenPath, 'this is plain text, not audio\n', 'utf8')

    await expect(
      extractMultitrackUpload({
        inputs: [{ path: brokenPath, originalName: 'broken.wav' }],
        voiceChannelName: 'Broken upload',
      }),
    ).rejects.toThrow(/broken\.wav.*not audio Tomes can read/i)

    expect(await listSessions()).toEqual([])
    expect(await fs.readdir(sessionsDir)).toEqual([])
  })

  it('refuses a plain text file renamed .wav when appending and leaves the session unchanged', async () => {
    const validPath = path.join(inputsDir, 'PC-Alpha.wav')
    makeSilentWav(validPath, 1)
    const created = await extractMultitrackUpload({
      inputs: [{ path: validPath, originalName: 'PC-Alpha.wav' }],
      voiceChannelName: 'Part one',
    })
    const speakerId = created.tracks[0].speakerId
    const manifestBefore = await readManifest(created.sessionId)
    const audioBefore = await fs.readdir(path.join(sessionsDir, created.sessionId, 'audio', speakerId))

    // Include a valid file alongside the broken file to prove nothing in the
    // rejected batch is written to the existing session's manifest or audio dir.
    const validPart2 = path.join(inputsDir, 'PC-Beta.wav')
    makeSilentWav(validPart2, 1)
    const brokenPart2 = path.join(inputsDir, 'broken-part2.wav')
    await fs.writeFile(brokenPart2, 'still just text\n', 'utf8')

    await expect(
      appendMultitrackUpload({
        sessionId: created.sessionId,
        inputs: [
          { path: validPart2, originalName: 'PC-Beta.wav' },
          { path: brokenPart2, originalName: 'broken-part2.wav' },
        ],
      }),
    ).rejects.toThrow(/broken-part2\.wav.*not audio Tomes can read/i)

    const manifestAfter = await readManifest(created.sessionId)
    expect(manifestAfter).toEqual(manifestBefore)
    const speakerDirs = await fs.readdir(path.join(sessionsDir, created.sessionId, 'audio'))
    expect(speakerDirs).toEqual([speakerId])
    const audioAfter = await fs.readdir(path.join(sessionsDir, created.sessionId, 'audio', speakerId))
    expect(audioAfter).toEqual(audioBefore)
  })

  it('takes a zip made on a Mac, leaving out its hidden companion files', async () => {
    const wav = path.join(inputsDir, 'mac-track.wav')
    makeSilentWav(wav, 1)
    const zip = new AdmZip()
    zip.addLocalFile(wav, '', '1-alpha.wav')
    zip.addFile('__MACOSX/._1-alpha.wav', Buffer.from('not audio'))
    zip.addFile('._1-alpha.wav', Buffer.from('not audio'))
    const zipPath = path.join(inputsDir, 'mac.zip')
    zip.writeZip(zipPath)

    const result = await extractMultitrackUpload({
      inputs: [{ path: zipPath, originalName: 'mac.zip' }],
      voiceChannelName: 'Mac zip',
    })

    expect(result.tracks).toHaveLength(1)
  })

  it('keeps when the recording was made, over every part added to it', async () => {
    const wav = path.join(inputsDir, 'timed.wav')
    makeSilentWav(wav, 1)
    const craig = (name: string, start: string) => {
      const zip = new AdmZip()
      zip.addLocalFile(wav, '', '1-alpha.wav')
      zip.addFile('info.txt', Buffer.from(`Recording x\n\nStart time:\t${start}\n\nTracks:\n`))
      zip.writeZip(path.join(inputsDir, name))
      return { path: path.join(inputsDir, name), originalName: name }
    }
    const { sessionId } = await extractMultitrackUpload({ inputs: [craig('one.zip', '2026-11-13T19:00:00.000Z')] })
    expect((await readManifest(sessionId))?.recorded?.from).toBe('2026-11-13T19:00:00.000Z')
    await appendMultitrackUpload({ sessionId, inputs: [craig('two.zip', '2026-11-13T21:30:00.000Z')] })
    const recorded = (await readManifest(sessionId))?.recorded
    expect(recorded?.from).toBe('2026-11-13T19:00:00.000Z')
    expect(recorded?.to).toMatch(/^2026-11-13T21:30:0[01]/)
  })

  it('still accepts a genuinely silent but valid .wav file', async () => {
    const silentPath = path.join(inputsDir, 'silent-valid.wav')
    makeSilentWav(silentPath, 1)

    const result = await extractMultitrackUpload({
      inputs: [{ path: silentPath, originalName: 'silent-valid.wav' }],
      voiceChannelName: 'Silent session',
    })

    expect(result.tracks).toHaveLength(1)
    // ffmpeg reports where the last packet starts, which varies by version.
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(850)
    expect(result.totalDurationMs).toBeLessThanOrEqual(1100)
    const saved = await readManifest(result.sessionId)
    expect(saved?.participants).toHaveLength(1)
  })
})
