import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let WORK: string
let OUT: string | null

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(os.tmpdir(), 'raw-export-test-'))
  OUT = path.join(WORK, 'output')
  await fs.mkdir(OUT, { recursive: true })
  vi.resetModules()
  vi.doMock('../../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../../platform/appData.js')>('../../../../platform/appData.js')
    return { ...actual, sessionsRoot: () => path.join(WORK, 'sessions') }
  })
  vi.doMock('../../../../platform/loreRoot.js', async () => {
    const actual = await vi.importActual<typeof import('../../../../platform/loreRoot.js')>('../../../../platform/loreRoot.js')
    return { ...actual, resolveLoreRoot: async () => ({ root: OUT, source: 'chosen', notes: [] }) }
  })
})

afterEach(async () => {
  vi.doUnmock('../../../../platform/appData.js')
  vi.doUnmock('../../../../platform/loreRoot.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function seed(id: string, sbv: string, opts: { transcribed?: boolean; startedAt?: string; channel?: string } = {}) {
  const dir = path.join(WORK, 'sessions', id)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      version: 1, sessionId: id, guildId: 'g', voiceChannelId: 'v',
      voiceChannelName: opts.channel ?? 'Table: One/Two', startedAt: opts.startedAt ?? '2026-12-10T19:00:00Z',
      endedAt: null, participants: [],
      processing: { transcribedAt: 'x', sbvPath: opts.transcribed === false ? null : 'session.sbv' },
    }),
  )
  await fs.writeFile(path.join(dir, 'session.sbv'), sbv)
}

const rawDir = () => path.join(OUT!, 'Transcripts', 'Raw')

describe('rawTranscriptFileName', () => {
  it('reads as date, sanitised channel and the id', async () => {
    const { rawTranscriptFileName } = await import('./rawTranscriptExport.js')
    expect(rawTranscriptFileName({ sessionId: 'abc-1', startedAt: '2026-12-10T19:00:00Z', voiceChannelName: 'Table: One/Two' }))
      .toBe('2026-12-10_Table-OneTwo_abc-1.sbv')
    expect(rawTranscriptFileName({ sessionId: 'abc-1', startedAt: 'now', voiceChannelName: '' })).toBe('undated_session_abc-1.sbv')
  })
})

describe('exportRawTranscript', () => {
  it('copies the SBV and drops the not-lore marker above Raw/', async () => {
    await seed('s1', '0:00:01.000,0:00:02.000\n[DM] hi\n')
    const { exportRawTranscript } = await import('./rawTranscriptExport.js')
    const dest = await exportRawTranscript('s1')
    expect(dest && path.basename(dest)).toBe('2026-12-10_Table-OneTwo_s1.sbv')
    expect(await fs.readFile(dest!, 'utf8')).toContain('[DM] hi')
    await expect(fs.access(path.join(OUT!, 'Transcripts', '.tusks-not-lore'))).resolves.toBeUndefined()
  })

  it('replaces its own earlier copy when the source is newer', async () => {
    await seed('s1', 'one')
    const { exportRawTranscript } = await import('./rawTranscriptExport.js')
    const first = (await exportRawTranscript('s1'))!
    const old = new Date(Date.now() - 60_000)
    await fs.utimes(first, old, old)
    await fs.writeFile(path.join(WORK, 'sessions', 's1', 'session.sbv'), 'two')
    await exportRawTranscript('s1')
    expect(await fs.readFile(first, 'utf8')).toBe('two')
    expect(await fs.readdir(rawDir())).toHaveLength(1)
  })

  it('keeps a copy that is newer than the source', async () => {
    await seed('s1', 'one')
    const { exportRawTranscript } = await import('./rawTranscriptExport.js')
    const first = (await exportRawTranscript('s1'))!
    const future = new Date(Date.now() + 60_000)
    await fs.writeFile(first, 'hand-edited')
    await fs.utimes(first, future, future)
    await exportRawTranscript('s1')
    expect(await fs.readFile(first, 'utf8')).toBe('hand-edited')
  })

  it('does nothing with no Output folder, and never throws when the folder is unwritable', async () => {
    await seed('s1', 'one')
    const { exportRawTranscript } = await import('./rawTranscriptExport.js')
    OUT = null
    expect(await exportRawTranscript('s1')).toBeNull()
    OUT = path.join(WORK, 'file-not-dir')
    await fs.writeFile(OUT, 'x')
    expect(await exportRawTranscript('s1')).toBeNull()
  })

  it('skips an empty SBV', async () => {
    await seed('s1', '')
    const { exportRawTranscript } = await import('./rawTranscriptExport.js')
    expect(await exportRawTranscript('s1')).toBeNull()
  })
})

describe('backfillRawTranscripts', () => {
  it('copies only transcribed sessions missing from Raw/ and is idempotent', async () => {
    await seed('s1', 'one')
    await seed('s2', 'two')
    await seed('s3', 'three', { transcribed: false })
    const { backfillRawTranscripts, exportRawTranscript } = await import('./rawTranscriptExport.js')
    await exportRawTranscript('s1')
    const keep = path.join(rawDir(), (await fs.readdir(rawDir()))[0])
    await fs.writeFile(keep, 'kept')
    expect(await backfillRawTranscripts()).toBe(1)
    expect(await fs.readdir(rawDir())).toHaveLength(2)
    expect(await fs.readFile(keep, 'utf8')).toBe('kept')
    expect(await backfillRawTranscripts()).toBe(0)
  })

  it('does nothing without an Output folder', async () => {
    await seed('s1', 'one')
    const { backfillRawTranscripts } = await import('./rawTranscriptExport.js')
    OUT = null
    expect(await backfillRawTranscripts()).toBe(0)
  })
})
