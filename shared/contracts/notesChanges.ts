// What changed in a notes folder since Tomes last read it, and whether another
// folder is the same notes moved or something else. Only names, sizes and dates
// are compared, never the text. The server compares a folder it reads in
// place; the browser compares one it reads for Tomes, before it sends anything.

/** Every note in a folder, by its path inside it, with `/` between folders. A
 *  size of -1 is one Tomes holds without knowing how the folder listed it. */
export type NotesListing = Record<string, { size: number; modifiedMs: number }>

export type NotesChanges = {
  /** Compared with the same folder read again, rather than another one. */
  sameFolder: boolean
  added: number
  changed: number
  removed: number
  /** Notes held before, and how many of them this folder has. */
  before: number
  kept: number
  now: number
  /** The folder looks like another one, or like most of it went: ask before
   *  it replaces what Tomes has. */
  different: boolean
}

/** Fewer notes than this say too little about which folder they came from. */
const ENOUGH_TO_TELL = 5

/** A Mac may write an accented name another way than Windows does. */
const spelledAlike = (notes: NotesListing): NotesListing =>
  Object.fromEntries(Object.entries(notes).map(([path, note]) => [path.normalize('NFC'), note]))

/** The notes of `before` that `now` has nowhere, by name and size, past the
 *  ones `known` already vouches for. A note filed in another subfolder is
 *  found. */
function unmatched(before: NotesListing, now: NotesListing, known: (path: string) => boolean): string[] {
  const key = (path: string, size: number) => `${path.slice(path.lastIndexOf('/') + 1)}\n${size}`
  const there = new Map<string, number>()
  for (const [path, { size }] of Object.entries(now)) there.set(key(path, size), (there.get(key(path, size)) ?? 0) + 1)
  return Object.entries(before)
    .filter(([path, { size }]) => {
      const left = there.get(key(path, size)) ?? 0
      if (left > 0) there.set(key(path, size), left - 1)
      return left === 0 && !known(path)
    })
    .map(([path]) => path)
}

/** Compare a folder with what Tomes last read.
 *
 *  `sameFolder`: read again where it was, so a note at the same path is that
 *  note, edited or not. Another folder has to hold the same notes, by name and
 *  size: two campaigns often use the same names ("Session 01.md"), and copying
 *  a folder can give every note a new date. */
export function compareNotes(was: NotesListing, is: NotesListing, sameFolder: boolean): NotesChanges {
  const [before, now] = [spelledAlike(was), spelledAlike(is)]
  let changed = 0
  let present = 0
  for (const [path, note] of Object.entries(now)) {
    if (!Object.hasOwn(before, path)) continue
    present++
    const old = before[path]
    if (old.size !== note.size || (sameFolder && Math.floor(old.modifiedMs) !== Math.floor(note.modifiedMs))) changed++
  }
  const had = Object.keys(before).length
  const has = Object.keys(now).length
  const kept = had - unmatched(before, now, (path) => Object.hasOwn(now, path) && (sameFolder || before[path].size < 0)).length
  return {
    sameFolder,
    added: has - present,
    changed,
    removed: had - present,
    before: had,
    kept,
    now: has,
    different: had >= ENOUGH_TO_TELL && kept * 2 < had,
  }
}

/** "2 added, 1 changed", or null when nothing did. */
export function changesText({ added, changed, removed }: NotesChanges): string | null {
  const parts = [
    [added, 'added'],
    [changed, 'changed'],
    [removed, 'removed'],
  ] as const
  const said = parts.filter(([n]) => n > 0).map(([n, what]) => `${n.toLocaleString()} ${what}`)
  return said.length ? said.join(', ') : null
}

/** What to say before a folder that looks different replaces what Tomes has.
 *  `campaign` is the open one's name, when campaigns are kept apart. */
export function differentFolderText({ before, kept, sameFolder }: NotesChanges, campaign?: string): string {
  const some = `only ${kept.toLocaleString()} of ${before.toLocaleString()} notes`
  if (kept === 0) return sameFolder
    ? `None of the ${before.toLocaleString()} notes Tomes last read here are still in this folder.`
    : `This folder looks very different from the notes you had${campaign ? ` for ${campaign}` : ''}: none of the ${before.toLocaleString()} are in it. Is it the right one?`
  return sameFolder
    ? `Most of your notes are gone from this folder: ${some} Tomes last read are still here.`
    : `This folder looks very different from the notes you had${campaign ? ` for ${campaign}` : ''}: ${some} are the same. Is it the right one?`
}
