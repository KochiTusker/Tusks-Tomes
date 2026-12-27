// What the upload panel is told while a session is still being measured, with
// the decoding stood in for.
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const plan = vi.hoisted(() => vi.fn())
vi.mock('../whisper/pieces.js', async (original) => ({
  ...(await original<typeof import('../whisper/pieces.js')>()),
  planTrack: plan,
}))
const manifest = vi.hoisted(() => ({ participants: [] as unknown[] }))
const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('./sessionManifest.js', () => ({
  readManifest: async () => manifest,
  sessionDir: () => dirs.root,
  audioDir: () => dirs.root,
}))

const { estimateSessionSpeech, withMeasuringStopped } = await import('./speechMeasure.js')

const track = { trackMs: 60_000, thresholdDb: -55, pieces: [{ startMs: 0, endMs: 6_000 }], hardCuts: 0 }

beforeEach(async () => {
  dirs.root = await fs.mkdtemp(path.join(os.tmpdir(), 'speech-estimate-'))
  manifest.participants = []
  for (const name of ['a', 'b']) {
    await fs.writeFile(path.join(dirs.root, `${name}.flac`), name)
    manifest.participants.push({ discordUserId: name, utterances: [{ filename: `${name}.flac`, startedAtMs: 0, durationMs: 60_000 }] })
  }
  plan.mockReset()
})
afterEach(async () => {
  await fs.rm(dirs.root, { recursive: true, force: true })
})

describe('estimateSessionSpeech', () => {
  it('answers with the lengths at once and the speech as tracks finish', async () => {
    let finish = () => {}
    plan.mockImplementation((file: string) =>
      file.endsWith('a.flac') ? Promise.resolve(track) : new Promise((r) => (finish = () => r(track))),
    )
    const early = await estimateSessionSpeech('s1', false)
    expect(early).toMatchObject({ tracks: 1, totalTracks: 2, sentMs: 6_000, recordingMs: 60_000, allTrackMs: 120_000, players: 2 })
    finish()
    expect(await estimateSessionSpeech('s1', true)).toMatchObject({ tracks: 2, sentMs: 12_000 })
  })

  it('stops when the audio is about to be deleted, and keeps no part answer', async () => {
    plan.mockImplementation(
      (_file: string, _opts: unknown, signal: AbortSignal) =>
        new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')))),
    )
    const asked = estimateSessionSpeech('s2', true)
    await vi.waitFor(() => expect(plan).toHaveBeenCalled())
    let removed = false
    await withMeasuringStopped('s2', async () => void (removed = true))
    expect(removed).toBe(true)
    await expect(asked).rejects.toThrow('Aborted')
    await expect(fs.access(path.join(dirs.root, 'speech-measure.json'))).rejects.toThrow()
  })
})
