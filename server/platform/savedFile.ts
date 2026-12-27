// Reading a file the user would hate to lose, so that a later save can never
// destroy it. "Not there" is a first start. The other two answers mean there is
// something on disk this process could not use, and the caller must not write
// over it: it refuses the save (`unreadable`, which may pass by itself), or
// keeps a copy first with `keepDamagedCopy` (`damaged`, which will not).
// Tusk's Vault has the same module, synchronous.

import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { SAVED_FILES, type SavedFileId, type SavedFileNotice, type SavedFileProblem } from '../../shared/contracts/savedFileProblem.js'

export type SavedFile<T> =
  | { state: 'missing' }
  | { state: 'ok'; value: T }
  | { state: SavedFileProblem; reason: string }

/** `parse` answers null for contents that are not this document. */
export async function readSavedFile<T>(file: string, parse: (text: string) => T | null): Promise<SavedFile<T>> {
  let text: string
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT') return { state: 'missing' }
    return { state: 'unreadable', reason: code ?? 'unknown error' }
  }
  const value = parse(text)
  return value === null ? { state: 'damaged', reason: 'its contents are not valid' } : { state: 'ok', value }
}

/** A JSON object, or null for anything else. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Copy a damaged file beside itself and answer the copy's name. A copy, not a
 *  move: if the save that follows fails, the original is still in place. */
export async function keepDamagedCopy(file: string): Promise<string> {
  const kept = `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`
  await fs.copyFile(file, kept, constants.COPYFILE_EXCL)
  return path.basename(kept)
}

/** A save refused because it would replace a file that cannot be read. */
export class SavedFileUnavailableError extends Error {
  constructor(id: SavedFileId, problem: SavedFileProblem) {
    const { what, file } = SAVED_FILES[id]
    super(
      problem === 'damaged'
        ? `Tomes can't read your saved ${what} (${file}) because the file is damaged. It has not been changed: ` +
            'the notice at the top of the screen says how to put it right.'
        : `Nothing was changed: Tomes can't open your saved ${what} (${file}) right now. ` +
            'Close any program using the file, check Tomes may read it, then try again.',
    )
  }
}

/** Call before writing `file`: refuses one that will not open, and keeps a copy
 *  of a damaged one, so no save destroys what was there. */
export async function beforeReplacing(id: SavedFileId, file: string, problem: SavedFileProblem | undefined): Promise<void> {
  if (problem === 'unreadable') throw new SavedFileUnavailableError(id, problem)
  if (problem !== 'damaged') return
  const kept = await keepDamagedCopy(file)
  console.warn(`[saved-files] kept the damaged ${SAVED_FILES[id].file} as ${kept}`)
}

type Watched = { file: () => string; check: () => Promise<SavedFileProblem | undefined> }

const watched = new Map<SavedFileId, Watched>()

/** Name a saved file in the screen's notice while `check` reports on it. */
export function watchSavedFile(id: SavedFileId, entry: Watched): void {
  watched.set(id, entry)
}

/** Every saved file that exists and cannot be used. */
export async function savedFileProblems(): Promise<SavedFileNotice[]> {
  const found = await Promise.all(
    [...watched].map(async ([id, { check }]) => {
      const problem = await check()
      return problem ? [{ id, problem }] : []
    }),
  )
  return found.flat()
}

/** Keep a damaged file aside and remove it, so the next read is a first start.
 *  False when there is nothing damaged to put aside. */
export async function startFresh(id: SavedFileId): Promise<boolean> {
  const entry = watched.get(id)
  if (!entry || !SAVED_FILES[id].resettable || (await entry.check()) !== 'damaged') return false
  const file = entry.file()
  await beforeReplacing(id, file, 'damaged')
  await fs.unlink(file)
  return true
}
