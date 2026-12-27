import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tomes-browser-copy-test-'))
const DATA = path.join(tmp, 'data')

// The copies live in the app's data directory, which the test points at its
// own folder; the system's temporary directory is only where versions up to
// 2.9.2 kept them.
vi.mock('../../../platform/appData.js', async () => {
  const actual = await vi.importActual<typeof import('../../../platform/appData.js')>('../../../platform/appData.js')
  return { ...actual, dataDir: () => path.join(tmp, 'data'), cacheDir: () => path.join(tmp, 'cache') }
})
vi.spyOn(os, 'tmpdir').mockReturnValue(tmp)

const {
  BROWSER_COPY_DIRNAME,
  addBrowserCopyFiles,
  browserCopyName,
  cancelBrowserCopy,
  derivedDirFor,
  finishBrowserCopy,
  planBrowserCopy,
  pruneBrowserCopies,
  tidyBrowserCopies,
} = await import('./browserCopy.js')
const { cacheDir } = await import('../../../platform/appData.js')

afterEach(() => {
  tidyBrowserCopies()
  fs.rmSync(DATA, { recursive: true, force: true })
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

type Note = { path: string; text: string; modifiedMs?: number }

/** What the browser lists for a note: size and date, never text. */
const listed = (files: Note[]) =>
  files.map((f) => ({ path: f.path, size: Buffer.byteLength(f.text, 'utf8'), modifiedMs: f.modifiedMs ?? 0 }))

function send(name: string, files: Note[], obsidian = true, dropMissing = false) {
  const plan = planBrowserCopy(name, obsidian, listed(files))
  if (!plan.ok) throw new Error(JSON.stringify(plan))
  const wanted = files.filter((f) => plan.send.includes(f.path))
  const added = addBrowserCopyFiles(plan.uploadId, wanted.map((f) => ({ modifiedMs: 0, ...f })))
  const done = finishBrowserCopy(plan.uploadId, dropMissing)
  if (!done.ok) throw new Error(JSON.stringify(done))
  return { plan, added, done }
}

const notesIn = (dir: string): string[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((p) => p.split(path.sep).join('/'))
    .filter((p) => p.endsWith('.md'))
    .sort()

describe('browser copy', () => {
  it('lives where the Docker gate lets the Input folder setting point', () => {
    const gate = fs.readFileSync(path.join(here, '../../../../docker/gate/gate.mjs'), 'utf8')
    expect(gate).toContain(`'tusks-tomes', '${BROWSER_COPY_DIRNAME}', 'folders')`)
  })

  it('names what the copy of another folder holds that would go with it, whatever kept it from arriving', () => {
    const old = [
      { path: 'Same.md', text: 'same' }, { path: 'Edited.md', text: 'before' }, { path: 'Moved.md', text: 'moved' },
      { path: 'Big.md', text: 'big' }, { path: 'Emptied.md', text: 'emptied' }, { path: 'Unsynced.md', text: 'unsynced' },
    ]
    const { done: before } = send('Folder-Alpha', old, false)
    const now = [
      { path: 'Same.md', text: 'same' }, { path: 'Edited.md', text: 'after' }, { path: 'People/Moved.md', text: 'moved' },
      { path: 'Emptied.md', text: '' }, { path: 'Unsynced.md', text: 'unsynced' },
    ]
    const plan = planBrowserCopy('Folder-Beta', false, listed(now), ['Big.md'])
    if (!plan.ok) throw new Error(plan.error)
    addBrowserCopyFiles(plan.uploadId, now.slice(0, 4))
    expect(finishBrowserCopy(plan.uploadId, false, 'Folder-Alpha')).toMatchObject({
      ok: false, lost: { count: 3, held: 6, examples: ['Big.md', 'Emptied.md', 'Unsynced.md'], otherFolder: true },
    })
    expect(notesIn(before.path)).toHaveLength(6)
    expect(finishBrowserCopy(plan.uploadId, true, 'Folder-Alpha')).toMatchObject({ ok: true, name: 'Folder-Beta' })
  })

  it('writes the notes sent and keeps their dates', () => {
    const when = Date.UTC(2026, 0, 2)
    const { added, done } = send('Vault-Alpha', [
      { path: 'NPCs/PC-Alpha.md', text: '# PC-Alpha', modifiedMs: when },
      { path: 'Places/Place-Delta.md', text: '# Place-Delta' },
    ])
    expect(added).toEqual({ ok: true, received: 2, skipped: 0 })
    expect(done.name).toBe('Vault-Alpha')
    expect(browserCopyName(done.path)).toBe('Vault-Alpha')
    expect(fs.existsSync(path.join(done.path, '.obsidian'))).toBe(true)
    expect(notesIn(done.path)).toEqual(['NPCs/PC-Alpha.md', 'Places/Place-Delta.md'])
    expect(Math.round(fs.statSync(path.join(done.path, 'NPCs', 'PC-Alpha.md')).mtimeMs)).toBe(when)
  })

  it('is not an Obsidian vault unless the folder was one', () => {
    const { done } = send('Folder-Alpha', [{ path: 'a.md', text: 'a' }], false)
    expect(fs.existsSync(path.join(done.path, '.obsidian'))).toBe(false)
  })

  it('skips what the rules refuse, and never writes outside the copy', () => {
    const files = [
      { path: '../escape.md', text: 'x' },
      { path: '.obsidian/app.md', text: 'x' },
      { path: 'image.png', text: 'x' },
      { path: 'Kept.md', text: 'x' },
    ]
    const plan = planBrowserCopy('Vault-Beta', true, listed(files))
    if (!plan.ok) throw new Error('plan')
    // Only the one note the rules take is asked for; a refused one sent anyway is skipped.
    expect(plan.send).toEqual(['Kept.md'])
    const added = addBrowserCopyFiles(plan.uploadId, files)
    expect(added).toEqual({ ok: true, received: 1, skipped: 3 })
    const done = finishBrowserCopy(plan.uploadId)
    if (!done.ok) throw new Error('finish')
    expect(fs.existsSync(path.join(path.dirname(done.path), 'escape.md'))).toBe(false)
    expect(notesIn(done.path)).toEqual(['Kept.md'])
  })

  it('keeps a text file as text and a pdf or docx byte for byte, within the same limits', () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe, 0x80])
    const files = [
      { path: 'Notes.txt', text: 'Place-Delta is a city.' },
      { path: 'Sessions/Session 01.docx', text: bytes.toString('base64'), encoding: 'base64' as const },
      { path: 'Handout.pdf', text: bytes.toString('base64'), encoding: 'base64' as const },
      // Bytes sent as text, and text sent as bytes, are not what the reader expects.
      { path: 'Wrong.docx', text: 'plain text' },
      { path: 'Wrong.txt', text: 'AAAA', encoding: 'base64' as const },
    ]
    const plan = planBrowserCopy('Folder-Alpha', false, files.map((f) => ({ path: f.path, size: 8, modifiedMs: 0 })))
    if (!plan.ok) throw new Error('plan')
    expect(addBrowserCopyFiles(plan.uploadId, files.map((f) => ({ modifiedMs: 0, ...f })))).toEqual({ ok: true, received: 3, skipped: 2 })
    const done = finishBrowserCopy(plan.uploadId)
    if (!done.ok) throw new Error('finish')
    expect(fs.readFileSync(path.join(done.path, 'Notes.txt'), 'utf8')).toBe('Place-Delta is a city.')
    expect(fs.readFileSync(path.join(done.path, 'Sessions', 'Session 01.docx')).equals(bytes)).toBe(true)
    expect(fs.readFileSync(path.join(done.path, 'Handout.pdf')).equals(bytes)).toBe(true)
    expect(fs.existsSync(path.join(done.path, 'Wrong.docx'))).toBe(false)
  })

  it('refuses a document past the size limit, whatever the browser listed', () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 1)
    const plan = planBrowserCopy('Folder-Beta', false, [{ path: 'Big.pdf', size: 10, modifiedMs: 0 }])
    if (!plan.ok) throw new Error('plan')
    expect(addBrowserCopyFiles(plan.uploadId, [{ path: 'Big.pdf', text: big.toString('base64'), encoding: 'base64', modifiedMs: 0 }]))
      .toEqual({ ok: true, received: 0, skipped: 1 })
  })

  it('refuses an upload it did not plan, and one a newer plan replaced', () => {
    expect(addBrowserCopyFiles('nope', [])).toMatchObject({ ok: false })
    const first = planBrowserCopy('Vault-Gamma', true, [])
    const second = planBrowserCopy('Vault-Gamma', true, [])
    if (!first.ok || !second.ok) throw new Error('plan failed')
    expect(addBrowserCopyFiles(first.uploadId, [])).toMatchObject({ ok: false })
    expect(finishBrowserCopy(second.uploadId)).toMatchObject({ ok: true })
  })

  it('refuses a folder that is too big, or a list that is not one', () => {
    expect(planBrowserCopy('', true, [])).toMatchObject({ ok: false })
    expect(planBrowserCopy('X', true, 'nope')).toMatchObject({ ok: false })
    expect(planBrowserCopy('X', true, [{ path: 'a.md', size: 2 * 1024 * 1024, modifiedMs: 0 }, ...Array.from({ length: 40 }, (_, i) => ({ path: `n${i}.md`, size: 2 * 1024 * 1024, modifiedMs: 0 }))]))
      .toMatchObject({ ok: false })
  })

  describe('refreshing a copy sends only what changed', () => {
    const base: Note[] = [
      { path: 'a.md', text: 'a', modifiedMs: 1000 },
      { path: 'Sub/b.md', text: 'b', modifiedMs: 1000 },
      { path: 'c.md', text: 'c', modifiedMs: 1000 },
    ]

    it('asks for every note the first time, and for nothing when nothing changed', () => {
      expect(send('Vault-Alpha', base).plan.send).toEqual(['a.md', 'Sub/b.md', 'c.md'])
      const again = send('Vault-Alpha', base)
      expect(again.plan.send).toEqual([])
      expect(again.plan.unchanged).toBe(3)
      expect(again.plan.remove).toEqual([])
    })

    it('asks for a note that is new or whose size or date moved', () => {
      send('Vault-Alpha', base)
      const next: Note[] = [
        { path: 'a.md', text: 'a changed', modifiedMs: 1000 },
        { path: 'Sub/b.md', text: 'b', modifiedMs: 2000 },
        { path: 'c.md', text: 'c', modifiedMs: 1000 },
        { path: 'd.md', text: 'd', modifiedMs: 1000 },
      ]
      const { plan, done } = send('Vault-Alpha', next)
      expect(plan.send).toEqual(['a.md', 'Sub/b.md', 'd.md'])
      expect(plan.unchanged).toBe(1)
      expect(fs.readFileSync(path.join(done.path, 'a.md'), 'utf8')).toBe('a changed')
    })

    it('drops, once told to and from its own copy only, a note the folder no longer has, and the folder it leaves empty', () => {
      const { done } = send('Vault-Alpha', base)
      const { plan, done: after } = send('Vault-Alpha', [base[0], base[2]], true, true)
      expect(plan.remove).toEqual(['Sub/b.md'])
      expect(after.removed).toBe(1)
      expect(notesIn(after.path)).toEqual(['a.md', 'c.md'])
      expect(fs.existsSync(path.join(done.path, 'Sub'))).toBe(false)
      expect(fs.existsSync(path.join(done.path, '.obsidian'))).toBe(true)
    })

    it('asks again for a note the copy lost', () => {
      const { done } = send('Vault-Alpha', base)
      fs.rmSync(path.join(done.path, 'c.md'))
      expect(send('Vault-Alpha', base).plan.send).toEqual(['c.md'])
    })

    it('only takes the notes it asked for', () => {
      send('Vault-Alpha', base)
      const plan = planBrowserCopy('Vault-Alpha', true, listed(base))
      if (!plan.ok) throw new Error('plan')
      expect(addBrowserCopyFiles(plan.uploadId, [{ path: 'a.md', text: 'sneaked in', modifiedMs: 0 }])).toEqual({ ok: true, received: 0, skipped: 1 })
    })
  })

  describe('a refresh never loses a note without a yes', () => {
    const T = 1_700_000_000_000
    const NOTES: Note[] = ['A.md', 'NPCs/B.md', 'NPCs/C.md'].map((p) => ({ path: p, text: `text of ${p}`, modifiedMs: T }))
    const PATHS = NOTES.map((n) => n.path)
    const hold = () => send('Half', NOTES).done.path
    const plan = (files: Note[], leftOut?: unknown) => {
      const p = planBrowserCopy('Half', true, listed(files), leftOut)
      if (!p.ok) throw new Error(JSON.stringify(p))
      return p
    }
    const staging = path.join(DATA, BROWSER_COPY_DIRNAME, 'staging')

    it('an empty folder: says all of them are missing, and changes nothing', () => {
      const dir = hold()
      const { uploadId } = plan([])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ ok: false, lost: { count: 3, held: 3, examples: PATHS } })
      expect(cancelBrowserCopy('other')).toBe(false)
      expect(cancelBrowserCopy(uploadId)).toBe(true)
      expect(fs.existsSync(staging)).toBe(false)
      expect(notesIn(dir)).toEqual(PATHS)
      expect(send('Half', NOTES).plan.unchanged).toBe(3)
    })

    it('another folder of the same name: its notes wait outside the copy until the yes', () => {
      const dir = hold()
      const other = { path: 'A.md', text: 'another campaign', modifiedMs: T + 1 }
      const { uploadId } = plan([other])
      addBrowserCopyFiles(uploadId, [other])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ lost: { count: 2, held: 3 } })
      expect(fs.readFileSync(path.join(dir, 'A.md'), 'utf8')).toBe('text of A.md')
      expect(finishBrowserCopy(uploadId, true)).toMatchObject({ ok: true, removed: 2, failed: 0 })
      expect(notesIn(dir)).toEqual(['A.md'])
      expect(fs.readFileSync(path.join(dir, 'A.md'), 'utf8')).toBe('another campaign')
      expect(fs.existsSync(staging)).toBe(false)
    })

    it('a note that arrives empty counts as missing; one that never arrives keeps its text', () => {
      const dir = hold()
      const empty = { path: 'A.md', text: '', modifiedMs: T + 1 }
      const { uploadId } = plan([empty, { ...NOTES[1], text: 'changed' }, NOTES[2]])
      addBrowserCopyFiles(uploadId, [empty])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ lost: { count: 1, examples: ['A.md'] } })
      expect(finishBrowserCopy(uploadId, true)).toMatchObject({ ok: true, failed: 1 })
      expect(fs.readFileSync(path.join(dir, 'NPCs/B.md'), 'utf8')).toBe('text of NPCs/B.md')
    })

    it('does not ask about a moved note, and is not fooled by another of the same length', () => {
      const dir = hold()
      const moved = { ...NOTES[0], path: 'Places/A2.md' }
      const { uploadId } = plan([moved, NOTES[1], NOTES[2]])
      addBrowserCopyFiles(uploadId, [moved])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ ok: true })
      expect(notesIn(dir)).toEqual(['NPCs/B.md', 'NPCs/C.md', 'Places/A2.md'])
      const same = { path: 'X.md', text: 'text of Z.md', modifiedMs: T }
      const next = plan([same, NOTES[1], NOTES[2]])
      addBrowserCopyFiles(next.uploadId, [same])
      expect(finishBrowserCopy(next.uploadId)).toMatchObject({ lost: { examples: ['Places/A2.md'] } })
    })

    it('a note that becomes a folder of its own name is placed after the old one goes', () => {
      const dir = hold()
      const inside = { path: 'A.md/New.md', text: 'new', modifiedMs: T }
      const { uploadId } = plan([inside, NOTES[1], NOTES[2]])
      addBrowserCopyFiles(uploadId, [inside])
      expect(finishBrowserCopy(uploadId, true)).toMatchObject({ ok: true, removed: 1, failed: 0 })
      expect(fs.readFileSync(path.join(dir, 'A.md/New.md'), 'utf8')).toBe('new')
    })

    it('keeps what it holds of a note the browser may not send any more', () => {
      const dir = hold()
      const { uploadId, remove } = plan(NOTES.slice(1), ['A.md', 7, '../x.md'])
      expect(remove).toEqual([])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ ok: true })
      expect(notesIn(dir)).toEqual(PATHS)
    })

    it('a full disk ends the upload, frees what it took and leaves the copy alone', () => {
      const dir = hold()
      const fresh = { path: 'New.md', text: 'new', modifiedMs: T }
      const { uploadId } = plan([fresh])
      const write = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
        throw Object.assign(new Error('full'), { code: 'ENOSPC' })
      })
      try {
        expect(addBrowserCopyFiles(uploadId, [fresh])).toMatchObject({ ok: false, error: expect.stringContaining('disk may be full') })
      } finally {
        write.mockRestore()
      }
      expect(fs.existsSync(staging)).toBe(false)
      expect(finishBrowserCopy(uploadId, true)).toMatchObject({ ok: false })
      expect(notesIn(dir)).toEqual(PATHS)
    })

    it('a note read as nothing though it has text is asked for again, and keeps what the copy had', () => {
      const dir = hold()
      const syncing = [{ ...NOTES[0], text: 'newer text' }, NOTES[1], NOTES[2], { path: 'New.md', text: 'new', modifiedMs: T }]
      const { uploadId } = plan(syncing)
      expect(addBrowserCopyFiles(uploadId, [{ path: 'A.md', text: '' }, { path: 'New.md', text: '' }])).toMatchObject({ received: 0, skipped: 2 })
      expect(finishBrowserCopy(uploadId)).toMatchObject({ ok: true, added: 0, failed: 2 })
      expect(fs.readFileSync(path.join(dir, 'A.md'), 'utf8')).toBe('text of A.md')
      expect(plan(syncing).send).toEqual(['A.md', 'New.md'])
    })

    it('a copy whose record was lost still asks before its notes go', () => {
      const dir = hold()
      fs.rmSync(path.join(DATA, BROWSER_COPY_DIRNAME, 'manifests', 'Half.json'))
      const { uploadId, send: wanted } = plan([NOTES[0]])
      expect(wanted).toEqual(['A.md'])
      addBrowserCopyFiles(uploadId, [NOTES[0]])
      expect(finishBrowserCopy(uploadId)).toMatchObject({ lost: { count: 2, held: 3 } })
      expect(notesIn(dir)).toEqual(PATHS)
    })

    it('an upload into a copy that was let go meanwhile ends, rather than leave a part of it', () => {
      hold()
      const { uploadId } = plan([{ ...NOTES[0], text: 'changed' }, NOTES[1], NOTES[2]])
      pruneBrowserCopies()
      expect(finishBrowserCopy(uploadId)).toEqual({ ok: false, error: 'That upload has ended. Choose the folder again.' })
    })

    it('a restart in the middle drops only what was waiting', () => {
      const dir = hold()
      const fresh = { path: 'New.md', text: 'new', modifiedMs: T }
      addBrowserCopyFiles(plan([fresh]).uploadId, [fresh])
      tidyBrowserCopies()
      expect(fs.existsSync(staging)).toBe(false)
      expect(notesIn(dir)).toEqual(PATHS)
    })
  })

  it('survives a restart: the copy, and what it holds, are still there', () => {
    const { done } = send('Vault-Epsilon', [{ path: 'Note.md', text: 'x', modifiedMs: 5 }])
    tidyBrowserCopies()
    expect(fs.existsSync(done.path)).toBe(true)
    expect(notesIn(done.path)).toEqual(['Note.md'])
    expect(browserCopyName(done.path)).toBe('Vault-Epsilon')
    // And the next refresh still knows what it holds.
    expect(send('Vault-Epsilon', [{ path: 'Note.md', text: 'x', modifiedMs: 5 }]).plan.send).toEqual([])
  })

  it('clears the copies earlier versions left in the temporary directory, and still names them as copies', () => {
    const legacy = path.join(tmp, 'tusks-tomes-browser-copy', 'vaults', 'Vault-Old')
    fs.mkdirSync(legacy, { recursive: true })
    fs.writeFileSync(path.join(legacy, 'a.md'), 'a')
    expect(browserCopyName(legacy)).toBe('Vault-Old')
    tidyBrowserCopies()
    expect(fs.existsSync(path.join(tmp, 'tusks-tomes-browser-copy'))).toBe(false)
    expect(browserCopyName(legacy)).toBe('Vault-Old')
  })

  it('keeps what Tomes derives from a copy beside the copy, and forgets both with it', () => {
    const { done } = send('Vault-Zeta', [{ path: 'Note.md', text: 'x' }])
    const derived = derivedDirFor(done.path)
    expect(derived.startsWith(path.join(DATA, BROWSER_COPY_DIRNAME))).toBe(true)
    fs.mkdirSync(derived, { recursive: true })
    fs.writeFileSync(path.join(derived, 'x.map.json'), '{}')
    pruneBrowserCopies()
    expect(fs.existsSync(done.path)).toBe(false)
    expect(fs.existsSync(derived)).toBe(false)
  })

  it('a folder read from disk keeps its derived data in the cache directory', () => {
    expect(browserCopyName('/notes/Vault')).toBeNull()
    expect(derivedDirFor('/notes/Vault')).toBe(path.join(cacheDir(), 'obsidian-vault'))
  })

  it('forgets every copy but the ones named', () => {
    const a = send('Vault-Alpha', [{ path: 'a.md', text: 'a' }]).done
    const b = send('Vault-Beta', [{ path: 'b.md', text: 'b' }])
    fs.mkdirSync(derivedDirFor(a.path), { recursive: true })
    fs.mkdirSync(derivedDirFor(b.done.path), { recursive: true })
    const c = send('Vault-Gamma', [{ path: 'c.md', text: 'c' }]).done
    pruneBrowserCopies('Vault-Alpha', 'Vault-Gamma')
    expect(fs.existsSync(a.path)).toBe(true)
    expect(fs.existsSync(derivedDirFor(a.path))).toBe(true)
    expect(fs.existsSync(b.done.path)).toBe(false)
    expect(fs.existsSync(derivedDirFor(b.done.path))).toBe(false)
    expect(fs.existsSync(c.path)).toBe(true)
  })

  it('skips a note whose name the copy cannot hold, and keeps the rest', () => {
    const files = [
      { path: 'a.md', text: 'a' },
      { path: 'a.md/b.md', text: 'b' },
      { path: 'c.md', text: 'c', modifiedMs: 1e300 },
    ]
    const { added } = send('Vault-Alpha', files)
    expect(added).toEqual({ ok: true, received: 2, skipped: 1 })
  })

  it.skipIf(typeof process.getuid !== 'function')('keeps the area private to this user', () => {
    send('Vault-Alpha', [{ path: 'a.md', text: 'a' }])
    expect(fs.statSync(path.join(DATA, BROWSER_COPY_DIRNAME)).mode & 0o777).toBe(0o700)
  })
})
