// What the Folders card says about the Input folder: its kind, how much is in
// it, whether a vault map exists, and what changed since it was last read.
// Read-only: counting walks the folder, nothing is written.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { InputFolderStatus } from '../../../../../shared/contracts/inputFolder.js'
import { compareNotes, type NotesChanges, type NotesListing } from '../../../../../shared/contracts/notesChanges.js'
import { isWithin } from '../../../../../shared/contracts/folderChoices.js'
import { readCampaignList } from '../../../../platform/campaigns.js'
import { browserCopyName } from '../browserCopy.js'
import { SUPPORTED_DOC_EXTS, walkFiles } from '../documents.js'
import { walkVaultNotes } from '../obsidian/vaultAdapter.js'
import { readStoredVaultMap } from '../obsidian/vaultMapStore.js'
import { resolveLoreRoot } from '../../../../platform/loreRoot.js'
import { outputInsideInput, outputLabelInsideInput } from './outputOverlap.js'
import { LoreAwayError, mountNotInUse, readInputFolder, resolveInputSource, sourceForOpenCampaign, type ActiveInputSource } from './inputFolder.js'
import { keepLastRead, readLastRead, type LastRead } from './lastRead.js'

/** Where the Output folder is on the owner's computer, when the launcher that
 *  started Tomes said so (TUSKS_LORE_DIR_LABEL; see docker/compose.yaml). A
 *  label for the card only: it is never used as a path. */
export function outputHostLabel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.TUSKS_LORE_DIR_LABEL ?? '').trim().slice(0, 1024)
}

/** Where the mounted Input folder is on the owner's computer (TUSKS_INPUT_DIR_LABEL;
 *  see docker/compose.yaml), for the card only. It labels the mounted folder and
 *  no other, so a folder read from somewhere else never shows another place. */
export function inputHostLabel(folderPath: string, env: NodeJS.ProcessEnv = process.env): string {
  const mounted = (env.TUSKS_INPUT_DIR ?? '').trim()
  if (!folderPath || !mounted || folderPath !== mounted) return ''
  return (env.TUSKS_INPUT_DIR_LABEL ?? '').trim().slice(0, 1024)
}

/** Every note Tomes reads in a folder, listed without opening any. */
async function walk(source: ActiveInputSource): Promise<NotesListing> {
  const notes: NotesListing = {}
  const files =
    source.kind === 'obsidian-vault' ? walkVaultNotes(source.path, source.excludeDirs) : walkFiles(source.path, source.path, source.excludeDirs)
  for await (const { absPath, relPath } of files) {
    if (source.kind === 'folder' && !SUPPORTED_DOC_EXTS.has(path.extname(absPath).toLowerCase())) continue
    try {
      const { size, mtimeMs } = await fs.stat(absPath)
      notes[relPath] = { size, modifiedMs: Math.floor(mtimeMs) }
    } catch {
      // It went while the folder was being listed.
    }
  }
  return notes
}

/** The last listing, kept for the folder it was made of. `notes` is set once
 *  the walk finishes; until then `pending` is the walk in progress. */
let listed: { key: string; pending: Promise<NotesListing>; notes?: NotesListing; doneAt?: number; before?: NotesListing } | null = null

/** How long a listing stands before the folder is looked at again. */
const LISTING_STANDS_MS = 10_000

/** How long a status answer waits for the listing. A big folder read through a
 *  slow mount (a container reading a folder on the computer) can take a minute
 *  to walk; the card must not wait that long to show which folder is chosen.
 *  Past this the answer says `counting` and the walk carries on. */
const COUNT_WAIT_MS = 1500

/** Forget the last listing, for the callers that must see the folder as it is
 *  now. */
export function forgetInputStatusCache(): void {
  listed = null
}

/** The folder's notes: the walk already running, or a listing young enough. */
function listNotes(source: ActiveInputSource, standsMs: number): NonNullable<typeof listed> {
  const key = JSON.stringify([source.kind, source.path, source.excludeDirs])
  const last = listed?.key === key ? listed : null
  if (last && (last.doneAt === undefined || Date.now() - last.doneAt < standsMs)) return last
  const entry: NonNullable<typeof listed> = { key, pending: walk(source), before: last?.notes }
  entry.pending.then(
    (notes) => {
      entry.notes = notes
      entry.doneAt = Date.now()
    },
    () => { if (listed === entry) listed = null },
  )
  listed = entry
  return entry
}

/** Read a folder's names afresh, for the open campaign. */
export async function listFolderNow(folder: string): Promise<{ source: ActiveInputSource; notes: NotesListing }> {
  const source = await sourceForOpenCampaign(folder)
  forgetInputStatusCache()
  return { source, notes: await listNotes(source, 0).pending }
}

/** Whether a note is in one of these folders. */
export const isLeftOut = (dirs: readonly string[], rel: string) => dirs.some((dir) => isWithin(rel, dir))

/** Compare a listing with what was last read, past the folders either left out. */
export function changesSince(last: LastRead, now: NotesListing, excludeDirs: readonly string[], sameFolder = last.sameFolder): NotesChanges {
  const dirs = [...last.excludeDirs, ...excludeDirs]
  const read = (notes: NotesListing) => (dirs.length ? Object.fromEntries(Object.entries(notes).filter(([rel]) => !isLeftOut(dirs, rel))) : notes)
  return compareNotes(read(last.notes), read(now), sameFolder)
}

/** The same for a folder read before Tomes kept what it had read: only the
 *  notes dated since are known. */
function changesByDate(now: NotesListing, readAt: string | null): NotesChanges {
  const since = readAt ? Date.parse(readAt) : NaN
  const count = Object.keys(now).length
  const changed = Number.isFinite(since) ? Object.values(now).filter((note) => note.modifiedMs > since).length : 0
  return { sameFolder: true, added: 0, changed, removed: 0, before: count, kept: count, now: count, different: false }
}

/** The Input folder's own source: null when what is read is something else. */
async function inputSource(): Promise<ActiveInputSource | null> {
  try {
    const source = await resolveInputSource()
    return source?.isOutput ? null : source
  } catch (err) {
    if (err instanceof LoreAwayError) return null
    throw err
  }
}

/** `anyListing` is for asking again while the folder is being listed: a listing
 *  that has finished stands, however long ago. `justRead`: the user has just
 *  chosen or refreshed the folder, so what is in it is what was read. */
export async function describeInputFolder(opts: { countWaitMs?: number; anyListing?: boolean; justRead?: boolean } = {}): Promise<InputFolderStatus> {
  const { currentId } = await readCampaignList()
  const cfg = await readInputFolder()
  const copy = browserCopyName(cfg.path) !== null
  const label = outputHostLabel()
  const spare = await mountNotInUse(cfg)
  const notInUse = spare ? { path: spare, label: inputHostLabel(spare) } : null
  if (!cfg.path) {
    return { set: false, path: '', name: '', missing: false, kind: null, browserCopy: false, count: null, counting: false, mapBuiltAt: null, readAt: null, changes: null, outputInsideInput: false, outputHostLabel: label, inputHostLabel: '', mountNotInUse: notInUse }
  }
  const inLabel = inputHostLabel(cfg.path)
  const output = await resolveLoreRoot()
  const overlap =
    label && inLabel
      ? outputLabelInsideInput(label, inLabel)
      : await outputInsideInput(output.root, cfg.path)
  const source = await inputSource()
  const readAt = cfg.readAt || null
  const missing: InputFolderStatus = { set: true, path: cfg.path, name: cfg.name, missing: true, kind: null, browserCopy: copy, count: null, counting: false, mapBuiltAt: null, readAt, changes: null, outputInsideInput: overlap, outputHostLabel: label, inputHostLabel: inLabel, mountNotInUse: notInUse }
  if (!source) return missing
  const listing = listNotes(source, opts.anyListing ? Infinity : LISTING_STANDS_MS)
  const done =
    listing.notes ??
    (await Promise.race([
      listing.pending,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), opts.countWaitMs ?? COUNT_WAIT_MS)),
    ]).catch(() => null))
  // Until then an earlier listing stands in, but not one of an empty place: the
  // drive may be back.
  const earlier = listing.before && Object.keys(listing.before).length > 0 ? listing.before : null
  const notes = done ?? earlier
  // Another campaign may have been opened while the folder was being listed.
  const comparable = !copy && notes !== null && (await readCampaignList()).currentId === currentId
  let last = comparable ? await readLastRead() : null
  const { path: folder } = cfg
  /** From here on it is known what was read. An empty folder says nothing: it
   *  may be the place of a drive that is not connected. */
  const keep = async (listing: NotesListing): Promise<LastRead | null> => {
    if (Object.keys(listing).length === 0) return null
    await keepLastRead(currentId, folder, source.excludeDirs, listing)
    return readLastRead()
  }
  if (comparable && done && !last && (opts.justRead || changesByDate(done, readAt).changed === 0)) last = await keep(done)
  if (!copy && !done && opts.justRead) {
    // A slow folder: once it is listed, unless another was chosen meanwhile.
    void listing.pending
      .then(async (all) => {
        const same = (await readCampaignList()).currentId === currentId && (await readInputFolder()).path === folder
        if (same && !(await readLastRead())) await keep(all)
      })
      .catch((err: Error) => console.warn('[input-folder] what was read could not be kept:', err.message))
  }
  const changes = !comparable ? null : last ? changesSince(last, notes, source.excludeDirs) : changesByDate(notes, readAt)
  // Nothing left where there were notes: a folder that went (a container still
  // shows its empty place), not one whose notes were all deleted.
  if (changes && changes.now === 0 && changes.before > 0) return missing
  const map = source.kind === 'obsidian-vault' ? await readStoredVaultMap(source.path) : null
  return {
    set: true,
    path: cfg.path,
    name: cfg.name,
    missing: false,
    kind: source.kind,
    browserCopy: copy,
    count: notes && Object.keys(notes).length,
    counting: done === null,
    mapBuiltAt: map?.builtAt ?? null,
    readAt,
    changes,
    outputInsideInput: overlap,
    outputHostLabel: label,
    inputHostLabel: inLabel,
    mountNotInUse: notInUse,
  }
}
