// Characterises the two file writes in libraryLocation: moving the library's
// records into the lore folder (copy, verify, remove the source) and writing
// the cleaned transcript as Markdown.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let WORK: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(os.tmpdir(), 'library-location-test-'))
  vi.resetModules()
  vi.doMock('../../../platform/loreRoot.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/loreRoot.js')>('../../../platform/loreRoot.js')
    return { ...actual, resolveLoreRoot: async () => ({ root: path.join(WORK, 'lore'), source: 'chosen', notes: [] }) }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  vi.doUnmock('../../../platform/loreRoot.js')
  vi.restoreAllMocks()
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

const leftovers = async (dir: string) => (await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'))

describe('moveLibraryInto', () => {
  it('copies a record into the destination, removes the source and leaves no .tmp file', async () => {
    const { moveLibraryInto } = await import('./libraryLocation.js')
    const from = path.join(WORK, 'from')
    const to = path.join(WORK, 'to')
    await fs.mkdir(from, { recursive: true })
    await fs.mkdir(to, { recursive: true })
    await fs.writeFile(path.join(from, 'run-1.json'), '{"a":1}')

    expect(await moveLibraryInto(to, from)).toBe(1)
    expect(await fs.readFile(path.join(to, 'run-1.json'), 'utf8')).toBe('{"a":1}')
    expect(await fs.readdir(from)).toEqual([])
    expect(await leftovers(to)).toEqual([])
  })

  it('keeps a differing record at the source and never overwrites the destination', async () => {
    const { moveLibraryInto } = await import('./libraryLocation.js')
    const from = path.join(WORK, 'from')
    const to = path.join(WORK, 'to')
    await fs.mkdir(from, { recursive: true })
    await fs.mkdir(to, { recursive: true })
    await fs.writeFile(path.join(from, 'run-1.json'), 'old')
    await fs.writeFile(path.join(to, 'run-1.json'), 'new')

    expect(await moveLibraryInto(to, from)).toBe(0)
    expect(await fs.readFile(path.join(to, 'run-1.json'), 'utf8')).toBe('new')
    expect(await fs.readFile(path.join(from, 'run-1.json'), 'utf8')).toBe('old')
  })
})

describe('exportTranscript', () => {
  it('writes the cleaned transcript under Transcripts/<campaign>/ with a heading and no .tmp file', async () => {
    const { exportTranscript, transcriptFileName } = await import('./libraryLocation.js')
    const rec = { createdAt: '2026-12-10T19:00:00Z', campaign: 'Campaign-Alpha', sessionNumber: 7, groundedTranscript: 'PC-Alpha: hello' }
    const written = await exportTranscript(rec)
    expect(written).not.toBeNull()
    expect(path.basename(written!)).toBe(transcriptFileName(rec))
    expect(await fs.readFile(written!, 'utf8')).toBe(
      '# Campaign-Alpha: Session 7 (cleaned transcript)\n\nPC-Alpha: hello\n',
    )
    expect(await leftovers(path.dirname(written!))).toEqual([])
  })
})
