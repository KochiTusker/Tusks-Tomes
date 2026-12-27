// A recording deleted while its levels are still being measured stays deleted.
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ root: '', manifest: null as unknown, whileMeasuring: async () => {} }))

vi.mock('../sessions/sessionManifest.js', () => ({
  readManifest: async () => at.manifest,
  sessionDir: (id: string) => path.join(at.root, id),
  audioDir: (id: string, user: string) => path.join(at.root, id, 'audio', user),
}))
vi.mock('../audio/levels.js', async (original) => ({
  ...(await original<typeof import('../audio/levels.js')>()),
  decodePcm: async () => {
    await at.whileMeasuring()
    return new Int16Array(16_000)
  },
}))

const { sessionLoudness } = await import('./loudness.js')

beforeEach(async () => {
  at.root = await mkdtemp(path.join(tmpdir(), 'loudness-'))
  at.whileMeasuring = async () => {}
  at.manifest = {
    processing: { sbvPath: 'session.sbv', transcribedAt: '2026-12-01T10:00:00.000Z' },
    participants: [{ discordUserId: 'u1', utterances: [{ utteranceId: 'a', filename: 'a.flac', startedAtMs: 0 }] }],
  }
  const session = path.join(at.root, 's1')
  await mkdir(path.join(session, 'audio', 'u1'), { recursive: true })
  await mkdir(path.join(session, 'transcripts', 'u1'), { recursive: true })
  await writeFile(path.join(session, 'audio', 'u1', 'a.flac'), 'x')
  await writeFile(
    path.join(session, 'transcripts', 'u1', 'a.json'),
    JSON.stringify({ segments: [{ startMs: 0, endMs: 900, text: 'Hello.' }] }),
  )
})
afterEach(() => rm(at.root, { recursive: true, force: true }))

it('keeps what it measured beside the recording', async () => {
  await sessionLoudness('s1')
  expect(await readdir(path.join(at.root, 's1'))).toContain('loudness.json')
})

it('leaves nothing behind for a recording deleted meanwhile', async () => {
  at.whileMeasuring = async () => {
    at.manifest = null
    await rm(path.join(at.root, 's1'), { recursive: true })
  }
  await sessionLoudness('s1')
  expect(await readdir(at.root)).toEqual([])
})
