// A lore file that cannot be read is named, with the reason, and never stops
// the others being read. Nothing in the folder is changed.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { clearDocCache, listLoreDocuments, readLoreFolder } from './documents'
import { LOCKED_DOCX, LOCKED_PDF, SCANNED_PDF } from './unreadableLore.fixtures'

let ROOT: string
const put = (name: string, data: string | Buffer) => fs.writeFile(path.join(ROOT, name), data)

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ROOT = await fs.mkdtemp(path.join(tmpdir(), 'lore-unreadable-'))
  await put('World.txt', 'The realm of PC-Alpha.')
  await put('broken.pdf', '%PDF-1.7\nnot really a pdf')
  await put('broken.docx', 'not a zip')
  await put('empty.md', '')
  await put('blank.txt', '  \n\n ')
  await put('locked.pdf', Buffer.from(LOCKED_PDF, 'base64'))
  await put('locked.docx', Buffer.from(LOCKED_DOCX, 'base64'))
  await put('scan.pdf', Buffer.from(SCANNED_PDF, 'base64'))
  await put('~$broken.docx', "Word's own lock file")
  clearDocCache()
})

afterAll(async () => {
  clearDocCache()
  vi.restoreAllMocks()
  await fs.rm(ROOT, { recursive: true, force: true })
})

describe('lore files that cannot be read', () => {
  it('says which and why, and still reads the good ones', async () => {
    const { documents, problems } = await readLoreFolder(ROOT)
    expect(documents.map((d) => d.relPath)).toEqual(['World.txt'])
    expect(Object.fromEntries(problems.map((p) => [p.relPath, p.problem]))).toEqual({
      'blank.txt': 'empty',
      'broken.docx': 'damaged',
      'broken.pdf': 'damaged',
      'empty.md': 'empty',
      'locked.docx': 'locked',
      'locked.pdf': 'locked',
      'scan.pdf': 'no-text',
    })
    // The documents grounding gets are the same list as ever.
    expect(await listLoreDocuments(ROOT)).toEqual(documents)
  })

  it('notices a replaced file that kept its date, and a note that is only a picture', async () => {
    const stamp = new Date('2026-01-01T00:00:00Z')
    await put('swap.txt', ' ')
    await fs.utimes(path.join(ROOT, 'swap.txt'), stamp, stamp)
    await put('picture.md', '![](data:image/png;base64,AAAA)')
    expect((await readLoreFolder(ROOT)).problems.map((p) => p.relPath)).toEqual(
      expect.arrayContaining(['swap.txt', 'picture.md']),
    )
    await put('swap.txt', 'PC-Gamma')
    await fs.utimes(path.join(ROOT, 'swap.txt'), stamp, stamp)
    expect((await readLoreFolder(ROOT)).documents.map((d) => d.relPath)).toContain('swap.txt')
    await fs.rm(path.join(ROOT, 'swap.txt'))
    await fs.rm(path.join(ROOT, 'picture.md'))
  })

  it('changes nothing in the folder, and notices a fixed file', async () => {
    const snapshot = async () =>
      Promise.all((await fs.readdir(ROOT)).map(async (n) => [n, (await fs.stat(path.join(ROOT, n))).mtimeMs]))
    const was = await snapshot()
    await readLoreFolder(ROOT)
    expect(await snapshot()).toEqual(was)

    await put('empty.md', '# PC-Beta')
    const after = await readLoreFolder(ROOT)
    expect(after.documents.map((d) => d.relPath)).toContain('empty.md')
    expect(after.problems.map((p) => p.relPath)).not.toContain('empty.md')
  })
})
