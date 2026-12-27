// Saving a chronicle without losing a file already there. Used for the
// Markdown export (routes/chronicle.ts) and the Word one in the Output folder
// (lore's /save-chronicle), and for the cleaned transcript (libraryLocation.ts),
// so all follow one rule.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { writeFileAtomic } from '../../../platform/appData.js'

/** `<name>.<ext>`, then `<name> (2).<ext>`, `<name> (3).<ext>`… */
function numbered(absPath: string, n: number): string {
  const ext = path.extname(absPath)
  return n === 1 ? absPath : `${absPath.slice(0, absPath.length - ext.length)} (${n})${ext}`
}

/** The text of a Word file, or null when it is not one. */
function docxText(file: Buffer): Buffer | null {
  try {
    return new AdmZip(file).getEntry('word/document.xml')?.getData() ?? null
  } catch {
    return null
  }
}

/** Whether a file holds this very chronicle. A Word file is made afresh each
 *  time, with the time in it, so there it is the text that is compared. */
export function holdsSame(existing: Buffer, content: string | Buffer): boolean {
  if (typeof content === 'string') return existing.toString('utf8') === content
  const text = docxText(content)
  return text !== null && docxText(existing)?.equals(text) === true
}

/** What a save wrote, short enough to hand to the page and back. */
const markOf = (content: string | Buffer) => createHash('sha256').update(content).digest('hex')

type Own = { number: number; mark?: string }

/** The file among a chronicle's possible names that holds exactly this text,
 *  for a caller that keeps the text of its last save and not the file. */
export async function fileHolding(absPath: string, content: string): Promise<{ path: string; mark: string } | null> {
  for (let n = 1; ; n += 1) {
    const candidate = numbered(absPath, n)
    try {
      if (holdsSame(await fs.readFile(candidate), content)) return { path: candidate, mark: markOf(content) }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }
}

/** Whether the file this run wrote before may be written over: it still holds
 *  what this run put there, or it is gone. The user may have opened it in
 *  another program since and put a name right. */
async function untouched(absPath: string, mark: string | undefined): Promise<boolean> {
  try {
    return markOf(await fs.readFile(absPath)) === mark
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw err
  }
}

/** Where a chronicle may be written without losing one already there: the file
 *  this run wrote before, a file with this very text, or else the first free
 *  name. */
async function fileToWrite(
  absPath: string,
  content: string | Buffer,
  own: Own | null,
  ownOnly: boolean,
): Promise<{ absPath: string; keptOther: boolean }> {
  if (own && (await untouched(numbered(absPath, own.number), own.mark))) {
    return { absPath: numbered(absPath, own.number), keptOther: false }
  }
  for (let n = 1; ; n += 1) {
    const candidate = numbered(absPath, n)
    let existing: Buffer
    try {
      existing = await fs.readFile(candidate)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { absPath: candidate, keptOther: n > 1 }
      throw err
    }
    if (!ownOnly && holdsSame(existing, content)) return { absPath: candidate, keptOther: false }
  }
}

type OwnSave = { path: string; mark?: string; relative: (absPath: string) => string }

/** Which of the names a chronicle could have is the one it was saved under. */
function ownNumber(absPath: string, own: OwnSave): number | null {
  const number = Number(/ \((\d+)\)\.[^.]+$/.exec(own.path)?.[1] ?? 1)
  return own.relative(numbered(absPath, number)) === own.path ? number : null
}

// Choosing a name and writing the file is one step per save: two saves at the
// same moment must not both find the same name free.
let lastSave: Promise<unknown> = Promise.resolve()

/** Write a chronicle where `fileToWrite` says, once any earlier save is done.
 *  `own` is what this run's last save answered. Its path is only compared with
 *  the names this chronicle could have, never opened. With nothing new since
 *  that save, nothing is written: the file is the user's to edit or remove. `ownOnly` never takes up a file somebody else
 *  wrote, though it says the same. */
export function writeBeside(
  absPath: string,
  content: string | Buffer,
  own?: OwnSave,
  { ownOnly = false }: { ownOnly?: boolean } = {},
): Promise<{ absPath: string; keptOther: boolean; mark: string; unchanged: boolean }> {
  const save = lastSave.then(async () => {
    const mark = markOf(content)
    const number = own ? ownNumber(absPath, own) : null
    if (own && number !== null && own.mark === mark) {
      return { absPath: numbered(absPath, number), keptOther: false, mark, unchanged: true }
    }
    const target = await fileToWrite(absPath, content, own && number !== null ? { number, mark: own.mark } : null, ownOnly)
    // Atomic write: a crash mid-flush leaves the previous file intact
    // rather than truncating it, and a failed write leaves no .tmp behind.
    await writeFileAtomic(target.absPath, content)
    return { ...target, mark, unchanged: false }
  })
  lastSave = save.catch(() => {})
  return save
}

/** Take away the file saved as `own` under a name that is no longer the
 *  chronicle's. One the user has changed stays. */
export function removeOwn(absPath: string, own: OwnSave): Promise<void> {
  const removal = lastSave.then(async () => {
    const number = ownNumber(absPath, own)
    if (number === null) return
    const file = numbered(absPath, number)
    const text = await fs.readFile(file).catch(() => null)
    if (text && markOf(text) === own.mark) await fs.unlink(file)
  })
  lastSave = removal.catch(() => {})
  return removal
}
