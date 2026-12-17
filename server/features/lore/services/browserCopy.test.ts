import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  BROWSER_COPY_DIRNAME,
  addBrowserCopyFiles,
  beginBrowserCopy,
  browserCopyName,
  clearBrowserCopies,
  derivedDirFor,
  finishBrowserCopy,
  forgetBrowserCopy,
} from './browserCopy.js'
import { cacheDir } from '../../../platform/appData.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tomes-browser-copy-test-'))
vi.spyOn(os, 'tmpdir').mockReturnValue(tmp)

afterEach(() => clearBrowserCopies())
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

function send(
  name: string,
  files: Array<{ path: string; text: string; modifiedMs?: number }>,
  obsidian = true,
  inUse = '',
) {
  const begun = beginBrowserCopy(name)
  if (!begun.ok) throw new Error(JSON.stringify(begun))
  const added = addBrowserCopyFiles(begun.uploadId, files.map((f) => ({ modifiedMs: 0, ...f })))
  const done = finishBrowserCopy(begun.uploadId, obsidian, inUse)
  if (!done.ok) throw new Error(JSON.stringify(done))
  return { added, done }
}

const notesIn = (dir: string): string[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((p) => p.split(path.sep).join('/'))
    .filter((p) => p.endsWith('.md'))
    .sort()

describe('browser copy', () => {
  it('lives where the Docker gate lets the vault setting point', () => {
    const gate = fs.readFileSync(path.join(here, '../../../../docker/gate/gate.mjs'), 'utf8')
    expect(gate).toContain(`export const BROWSER_COPY_DIR = '/tmp/${BROWSER_COPY_DIRNAME}'`)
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

  it('skips what the rules refuse, and never writes outside the copy', () => {
    const { added, done } = send('Vault-Beta', [
      { path: '../escape.md', text: 'x' },
      { path: '.obsidian/app.md', text: 'x' },
      { path: 'image.png', text: 'x' },
      { path: 'Kept.md', text: 'x' },
    ])
    expect(added).toEqual({ ok: true, received: 1, skipped: 3 })
    expect(fs.existsSync(path.join(path.dirname(done.path), 'escape.md'))).toBe(false)
    expect(notesIn(done.path)).toEqual(['Kept.md'])
  })

  it('refuses an upload it did not start, and one a newer upload replaced', () => {
    expect(addBrowserCopyFiles('nope', [])).toMatchObject({ ok: false })
    const first = beginBrowserCopy('Vault-Gamma')
    const second = beginBrowserCopy('Vault-Gamma')
    if (!first.ok || !second.ok) throw new Error('begin failed')
    expect(addBrowserCopyFiles(first.uploadId, [])).toMatchObject({ ok: false })
    expect(finishBrowserCopy(second.uploadId, false)).toMatchObject({ ok: true })
  })

  it('a second copy of the same folder replaces the first', () => {
    send('Vault-Delta', [{ path: 'Old.md', text: 'x' }])
    const { done } = send('Vault-Delta', [{ path: 'New.md', text: 'y' }])
    expect(notesIn(done.path)).toEqual(['New.md'])
  })

  it('is gone after a restart', () => {
    const { done } = send('Vault-Epsilon', [{ path: 'Note.md', text: 'x' }])
    clearBrowserCopies()
    expect(fs.existsSync(done.path)).toBe(false)
    expect(browserCopyName(done.path)).toBe('Vault-Epsilon')
  })

  it('keeps what Tomes derives from a copy beside the copy, and forgets both', () => {
    const { done } = send('Vault-Zeta', [{ path: 'Note.md', text: 'x' }])
    const derived = derivedDirFor(done.path)
    expect(derived.startsWith(path.join(tmp, BROWSER_COPY_DIRNAME))).toBe(true)
    fs.mkdirSync(derived, { recursive: true })
    fs.writeFileSync(path.join(derived, 'x.map.json'), '{}')
    expect(forgetBrowserCopy(done.path)).toBe(true)
    expect(fs.existsSync(done.path)).toBe(false)
    expect(fs.existsSync(derived)).toBe(false)
  })

  it('a vault read from disk keeps its derived data in the cache directory', () => {
    expect(browserCopyName('/notes/Vault')).toBeNull()
    expect(derivedDirFor('/notes/Vault')).toBe(path.join(cacheDir(), 'obsidian-vault'))
    expect(forgetBrowserCopy('/notes/Vault')).toBe(false)
  })

  it('keeps only the copy just read and the one the vault setting names', () => {
    const a = send('Vault-Alpha', [{ path: 'a.md', text: 'a' }]).done
    const b = send('Vault-Beta', [{ path: 'b.md', text: 'b' }], true, a.path)
    fs.mkdirSync(derivedDirFor(a.path), { recursive: true })
    fs.mkdirSync(derivedDirFor(b.done.path), { recursive: true })
    // Vault-Alpha is in use: a third folder replaces Vault-Beta only.
    const begun = beginBrowserCopy('Vault-Gamma')
    if (!begun.ok) throw new Error('begin')
    addBrowserCopyFiles(begun.uploadId, [{ path: 'c.md', text: 'c' }])
    const c = finishBrowserCopy(begun.uploadId, true, a.path)
    if (!c.ok) throw new Error('finish')
    expect(fs.existsSync(a.path)).toBe(true)
    expect(fs.existsSync(derivedDirFor(a.path))).toBe(true)
    expect(fs.existsSync(b.done.path)).toBe(false)
    expect(fs.existsSync(derivedDirFor(b.done.path))).toBe(false)
    expect(fs.existsSync(c.path)).toBe(true)
  })

  it('reading the same folder again drops what was derived from the old copy', () => {
    const first = send('Vault-Alpha', [{ path: 'a.md', text: 'a' }]).done
    fs.mkdirSync(derivedDirFor(first.path), { recursive: true })
    const again = send('Vault-Alpha', [{ path: 'b.md', text: 'b' }]).done
    expect(again.path).toBe(first.path)
    expect(notesIn(again.path)).toEqual(['b.md'])
    expect(fs.existsSync(derivedDirFor(again.path))).toBe(false)
  })

  it('skips a note whose name the copy cannot hold, and keeps the rest', () => {
    const { added } = send('Vault-Alpha', [
      { path: 'a.md', text: 'a' },
      { path: 'a.md/b.md', text: 'b' },
      { path: 'c.md', text: 'c', modifiedMs: 1e300 },
    ])
    expect(added).toEqual({ ok: true, received: 2, skipped: 1 })
  })

  it.skipIf(typeof process.getuid !== 'function')('keeps the area private, and refuses one it does not own', () => {
    send('Vault-Alpha', [{ path: 'a.md', text: 'a' }])
    const area = path.join(tmp, BROWSER_COPY_DIRNAME)
    expect(fs.statSync(area).mode & 0o777).toBe(0o700)
    clearBrowserCopies()
    const elsewhere = fs.mkdtempSync(path.join(tmp, 'elsewhere-'))
    fs.symlinkSync(elsewhere, area)
    const begun = beginBrowserCopy('Vault-Alpha')
    expect(begun.ok).toBe(false)
    expect(fs.readdirSync(elsewhere)).toEqual([])
    fs.unlinkSync(area)
  })
})
