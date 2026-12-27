import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NotesListing } from '@shared/contracts/notesChanges'
import { isFolderGone, syncFolderToTomes, type ChosenFolder } from './browserFolder'

/** What the browser offered the server, for a folder holding these files. */
async function offered(folder: ChosenFolder): Promise<string[]> {
  let paths: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url).endsWith('/last-read')) return Response.json({ notes: null })
    if (String(url).endsWith('/plan')) {
      paths = JSON.parse(String(init.body)).files.map((f: { path: string }) => f.path)
      return Response.json({ uploadId: 'u1', send: [], remove: [], unchanged: paths.length })
    }
    return Response.json({ removed: 0, failed: 0 })
  })
  await syncFolderToTomes(folder)
  return paths.sort()
}

const PATHS = [
  '.tusks-not-lore', // the chosen folder's own marker never empties it
  'NPCs/Ser Alric.md',
  'Tomes/Session 1.md',
  'Tomes/Transcripts/.tusks-not-lore',
  'Tomes/Transcripts/Campaign/Session-01.md',
]
const LORE = ['NPCs/Ser Alric.md', 'Tomes/Session 1.md']

/** A File System Access folder handle over PATHS. */
function handle(name: string, paths: string[]): unknown {
  return {
    kind: 'directory',
    name,
    async *values() {
      const seen = new Set<string>()
      for (const p of paths) {
        const [head, ...rest] = p.split('/')
        if (!rest.length) yield { kind: 'file', name: head, getFile: async () => new File(['x'], head) }
        else if (!seen.has(head)) {
          seen.add(head)
          yield handle(head, paths.filter(q => q.startsWith(`${head}/`)).map(q => q.slice(head.length + 1)))
        }
      }
    },
  }
}

describe('syncFolderToTomes', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** A server whose copy holds a note this folder lacks. */
  function lacking(notes: NotesListing | null = null, copy = 'V') {
    const sent: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/last-read')) return Response.json({ notes, copy })
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      sent.push(body)
      if (String(url).endsWith('/plan')) return Response.json({ uploadId: 'u1', send: [], remove: ['Gone.md'], unchanged: 1 })
      if (!body.dropMissing && !body.cancel) {
        return Response.json({ ok: false, error: 'x', lost: { count: 7, held: 8, examples: ['Gone.md'] } }, { status: 409 })
      }
      return Response.json({ removed: 7, failed: 0 })
    })
    return sent
  }
  const folder = { name: 'V', handle: handle('V', ['A.md']) } as ChosenFolder

  it('asks before notes are dropped, and changes nothing on a no', async () => {
    const sent = lacking()
    const ask = vi.fn((_question: string) => false)
    vi.stubGlobal('confirm', ask)
    expect(await syncFolderToTomes(folder)).toBeNull()
    expect(ask.mock.calls[0][0]).toContain('7 of the 8 files Tomes holds are missing or empty in the folder "V":\n\n• Gone.md\n…and 6 more')
    expect(sent.at(-1)).toEqual({ uploadId: 'u1', cancel: true })
  })

  it('goes ahead on a yes', async () => {
    const sent = lacking()
    vi.stubGlobal('confirm', () => true)
    expect(await syncFolderToTomes(folder)).toMatchObject({ changes: null, skipped: 0 })
    expect(sent.at(-1)).toEqual({ uploadId: 'u1', dropMissing: true })
  })

  const held = (count: number, name: (i: number) => string): NotesListing =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i), { size: 1, modifiedMs: 1 }]))

  it('sends nothing from a folder that looks like a different one until told to, then asks once', async () => {
    const sent = lacking(held(8, (i) => `Session ${i}.md`))
    const browserAsks = vi.fn(() => true)
    vi.stubGlobal('confirm', browserAsks)
    const ask = vi.fn(() => false)
    expect(await syncFolderToTomes(folder, undefined, ask)).toBeNull()
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ kept: 0, before: 8, now: 1, sameFolder: false }))
    expect(sent).toEqual([])
    expect(await syncFolderToTomes(folder, undefined, () => true)).toMatchObject({ changes: { removed: 8, added: 1 } })
    expect(sent.at(-1)).toEqual({ uploadId: 'u1', dropMissing: true })
    expect(browserAsks).not.toHaveBeenCalled()
  })

  it('names what would go even once told the folder is the right one, if some of it stays', async () => {
    const sent = lacking({ 'A.md': { size: 1, modifiedMs: 1 }, ...held(7, (i) => `Old ${i}.md`) })
    const browserAsks = vi.fn((_question: string) => false)
    vi.stubGlobal('confirm', browserAsks)
    expect(await syncFolderToTomes(folder, undefined, () => true)).toBeNull()
    expect(browserAsks.mock.calls[0][0]).toContain('• Gone.md')
    expect(sent.at(-1)).toEqual({ uploadId: 'u1', cancel: true })
  })

  it('counts what a vault leaves out as kept only by the copy of that same folder', async () => {
    const pdfs = { 'A.md': { size: 1, modifiedMs: 1 }, ...held(6, (i) => `Map ${i}.pdf`) }
    const vault = { name: 'V', handle: handle('V', ['.obsidian/app.json', ...Object.keys(pdfs)]) } as ChosenFolder
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', () => true)
    lacking(pdfs, 'Other')
    expect(await syncFolderToTomes(vault, undefined, ask)).toBeNull()
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ kept: 1, before: 7 }))
    lacking(pdfs)
    expect(await syncFolderToTomes(vault, undefined, ask)).toMatchObject({ changes: { removed: 0 } })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('names the campaign it was chosen for, and says when there was none', async () => {
    const sent = lacking()
    vi.stubGlobal('confirm', () => true)
    await syncFolderToTomes(folder, undefined, undefined, 'campaign-a')
    await syncFolderToTomes(folder)
    expect(sent.filter((body) => 'files' in body).map((body) => body.campaign)).toEqual(['campaign-a', ''])
  })

  it('leaves alone a note that went while the folder was being listed', async () => {
    const gone = Object.assign(new Error('gone'), { name: 'NotFoundError' })
    const root = { kind: 'directory', name: 'V', async *values() {
      yield { kind: 'file', name: 'A.md', getFile: async () => new File(['x'], 'A.md') }
      yield { kind: 'file', name: 'B.md', getFile: async () => { throw gone } }
    } }
    const sent = lacking()
    vi.stubGlobal('confirm', () => true)
    await syncFolderToTomes({ name: 'V', handle: root } as unknown as ChosenFolder)
    expect(sent[0]).toMatchObject({ files: [{ path: 'A.md' }], leftOut: ['B.md'] })
  })

  it('never reads a remembered folder with nothing left in it as notes that were deleted', async () => {
    const sent = lacking(held(3, (i) => `Session ${i}.md`))
    const empty = { name: 'V', handle: handle('V', []), remembered: true } as ChosenFolder
    await expect(syncFolderToTomes(empty)).rejects.toSatisfy(isFolderGone)
    expect(sent).toEqual([])
  })

  it('names the documents a vault leaves out, so the copy keeps them', async () => {
    const sent = lacking()
    vi.stubGlobal('confirm', () => true)
    const vault = { name: 'V', handle: handle('V', ['.obsidian/app.json', 'A.md', 'Map.pdf']) } as ChosenFolder
    expect(await syncFolderToTomes(vault)).toMatchObject({ skipped: 0 })
    expect(sent[0]).toMatchObject({ files: [{ path: 'A.md' }], leftOut: ['Map.pdf'] })
  })

  it('leaves out a subfolder marked as not lore (Chrome, Edge)', async () => {
    expect(await offered({ name: 'V', handle: handle('V', PATHS) } as ChosenFolder)).toEqual(LORE)
  })

  it('leaves out a subfolder marked as not lore (other browsers)', async () => {
    const files = PATHS.map(p =>
      Object.defineProperty(new File(['x'], p.split('/').pop()!), 'webkitRelativePath', { value: `V/${p}` }),
    )
    expect(await offered({ name: 'V', files })).toEqual(LORE)
  })
})
