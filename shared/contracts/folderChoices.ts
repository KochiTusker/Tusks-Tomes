// Leaving folders out of what is read: what the card shows, and what it saves.
// The words and the rules are the same in Tusk's Vault (its
// shared/folder-choices.ts): change both together.

/** One folder of the notes, wherever it is. */
export type FolderRow = {
  /** From the notes folder down, with `/` between: `Places/Old Town`. */
  path: string
  /** Notes in the folder itself, not in the folders inside it. */
  notes: number
  /** Whether it is ticked. A folder inside one that isn't is left out too. */
  read: boolean
  /** Whether it is ticked until somebody says otherwise. */
  byDefault: boolean
}

/** What the user saved: folders left out, and folders read that would
 *  otherwise not be. Everything inside a folder goes with it. */
export type FolderChoices = {
  skip: string[]
  read: string[]
}

/** One spelling for a path: a Mac may write an accented name another way than
 *  Windows does. Paths are saved and looked up like this. */
export const spelled = (path: string): string => path.normalize('NFC')

/** Two ways to leave out what can't be named by its path: a folder of this name
 *  wherever it is, and every folder. Only Tomes writes them, for notes it can't
 *  tell the choice for (EVERY is never saved). */
export const EVERY = '*'
const ANYWHERE = '**/'
const named = (path: string) => spelled(path.slice(path.lastIndexOf('/') + 1)).toLowerCase()
export const anywhere = (path: string): string => ANYWHERE + named(path)

/** Whether a list names this folder itself, not one it is in. */
export const names = (list: readonly string[], path: string): boolean =>
  list.some((entry) => entry === spelled(path) || (entry.endsWith(anywhere(path)) && isWithin(path, entry)))

export function isWithin(path: string, folder: string): boolean {
  if (folder === EVERY) return true
  const [p, f] = [spelled(path), spelled(folder)]
  // `Campaign/**/secrets`: of that name, anywhere inside Campaign.
  const at = f.indexOf(ANYWHERE)
  if (at >= 0) return p.startsWith(f.slice(0, at)) && `/${p.slice(at).toLowerCase()}/`.includes(`/${f.slice(at + ANYWHERE.length)}/`)
  return p === f || p.startsWith(`${f}/`)
}

/** The choices these ticks come to. A folder seen unticked stays out, even if
 *  what is unticked by itself changes later. */
export const choicesOf = (rows: readonly FolderRow[]): FolderChoices => ({
  skip: rows.filter(r => !r.read).map(r => r.path),
  read: rows.filter(r => r.read && !r.byDefault).map(r => r.path),
})

/** The folders left out on their own account, not because of one above. */
export function leftOutTops(rows: readonly FolderRow[]): FolderRow[] {
  const out: FolderRow[] = []
  for (const row of [...rows].sort((a, b) => a.path.length - b.path.length)) {
    if (!row.read && !out.some(top => isWithin(row.path, top.path))) out.push(row)
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** Notes in the folder and everything inside it. */
export const notesWithin = (rows: readonly FolderRow[], folder: string): number =>
  rows.reduce((n, r) => (isWithin(r.path, folder) ? n + r.notes : n), 0)

/** GET and POST /api/input-folder/folders: the folders, parents first, and how
 *  many notes are in none of them. */
export type FoldersToChoose = {
  folders: FolderRow[]
  loose: number
  /** Something may have been left out before that the choice here doesn't answer
   *  for. `left-out-elsewhere`: `folders` were left out by another choice, and are
   *  kept out. `left-out-itself`: this whole folder was, so nothing in it is read.
   *  `record-lost`: what was chosen can't be read any more, so nothing is either.
   *  Until a choice is saved. */
  unsure?: { because: 'left-out-elsewhere' | 'left-out-itself' | 'record-lost'; folders: string[] }
}

/** What the page tells of the card it showed, saved with the ticks: every folder
 *  on it, and the ones it showed as kept out (EVERY for the whole). */
export type CardShown = { shown: string[]; keptOut: string[] }

export const cardShown = (tree: FoldersToChoose): CardShown => ({
  shown: tree.folders.map((row) => row.path),
  keptOut: [...tree.folders.filter((row) => !row.read).map((row) => row.path), ...(tree.unsure?.because === 'left-out-itself' ? [EVERY] : [])],
})

const MAX_FOLDERS = 5_000
const MAX_PATH = 1_000

/** A folder inside the notes folder, named the way the walk names it. */
const isInside = (p: unknown): p is string =>
  typeof p === 'string' && p.length <= MAX_PATH && !/[\\\0]/.test(p) && p.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

const isList = (list: unknown): list is string[] => Array.isArray(list) && list.length <= MAX_FOLDERS && list.every(isInside)

/** Null when the request doesn't say what the card showed. */
export function parseCardShown(raw: unknown): CardShown | null {
  const { shown, keptOut } = (raw ?? {}) as Partial<CardShown>
  return isList(shown) && isList(keptOut) ? { shown: shown.map(spelled), keptOut: keptOut.map(spelled) } : null
}

/** The choices in a request or a file, or null when they can't be used. */
export function parseFolderChoices(raw: unknown): FolderChoices | null {
  const { skip, read } = (raw ?? {}) as Partial<FolderChoices>
  return isList(skip) && isList(read) ? { skip: skip.map(spelled), read: read.map(spelled) } : null
}

/** What was chosen for one notes folder in one campaign ('' while campaigns are
 *  not kept apart). `mount` is set for the folder the computer mounts into
 *  Tomes: which folder is at that path is only told by the mount it was. */
export type KeptChoices = FolderChoices & {
  campaign: string
  path: string
  mount?: string
  /** Folders another choice for these notes leaves out, that the card showed as
   *  kept out when this one was saved: its ticks are the answer for them. */
  answered?: string[]
}

/** `lost`: the record was damaged once, so what it lacks may have been chosen. */
export type FolderRecord = { version: 1; choices: KeptChoices[]; lost?: true }

/** Whose notes, and where they are. */
export type NotesPlace = Pick<KeptChoices, 'campaign' | 'path' | 'mount'>

export const sameNotesFolder = (a: NotesPlace, b: NotesPlace): boolean =>
  a.campaign === b.campaign && a.path === b.path && a.mount === b.mount

/** The record in a file, or null when it can't be trusted to be whole. */
export function parseFolderRecord(raw: unknown): FolderRecord | null {
  const { choices, lost } = (raw ?? {}) as Partial<FolderRecord>
  if (!Array.isArray(choices)) return null
  const kept: KeptChoices[] = []
  for (const entry of choices) {
    const folders = parseFolderChoices(entry)
    if (!folders || typeof entry.campaign !== 'string' || typeof entry.path !== 'string' || !entry.path) return null
    kept.push({
      campaign: entry.campaign,
      path: entry.path,
      ...(typeof entry.mount === 'string' ? { mount: entry.mount } : {}),
      ...folders,
      ...(isList(entry.answered) ? { answered: entry.answered.map(spelled) } : {}),
    })
  }
  return { version: 1, choices: kept, ...(lost ? { lost: true } : {}) }
}
