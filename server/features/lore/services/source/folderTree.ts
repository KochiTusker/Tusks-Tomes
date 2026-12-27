// The folders of the Input folder, to tick or untick on the Folders card, and
// what follows from a new choice. Read-only: names are listed, no file opened.

import path from 'node:path'
import { EVERY, isWithin, leftOutTops, names, spelled, type CardShown, type FolderChoices, type FolderRow, type FoldersToChoose } from '../../../../../shared/contracts/folderChoices.js'
import type { NotesListing } from '../../../../../shared/contracts/notesChanges.js'
import { readCampaignList } from '../../../../platform/campaigns.js'
import { browserCopyName } from '../browserCopy.js'
import { SUPPORTED_DOC_EXTS, walkFiles } from '../documents.js'
import { walkVaultNotes } from '../obsidian/vaultAdapter.js'
import { CampaignChangedError, choosableFolders, placeOf, readInputFolder } from './inputFolder.js'
import { choicesFor, keepChoices } from './folderRecord.js'
import { forgetInputStatusCache, isLeftOut, listFolderNow } from './inputStatus.js'
import { keepLastRead, readLastRead } from './lastRead.js'

/** Null when there is no Input folder to read now. */
export async function foldersToChoose(): Promise<FoldersToChoose | null> {
  const source = await choosableFolders()
  if (!source) return null
  const { choices, byDefault, never } = source
  const inFolder = new Map<string, number>()
  const files = source.vault ? walkVaultNotes(source.path, never) : walkFiles(source.path, source.path, never)
  for await (const { relPath } of files) {
    if (!source.vault && !SUPPORTED_DOC_EXTS.has(path.extname(relPath).toLowerCase())) continue
    let folder = path.posix.dirname(relPath)
    inFolder.set(folder, (inFolder.get(folder) ?? 0) + 1)
    // The folders above it are shown too, notes of their own or not.
    while ((folder = path.posix.dirname(folder)) !== '.') if (!inFolder.has(folder)) inFolder.set(folder, 0)
  }
  const loose = inFolder.get('.') ?? 0
  inFolder.delete('.')
  const rows = [...inFolder].map(([dir, notes]): FolderRow => {
    const [name, usual] = [spelled(dir), !byDefault.some((d) => spelled(d) === spelled(dir))]
    return { path: dir, notes, byDefault: usual, read: !names(choices.skip, name) && (usual || choices.read.includes(name)) }
  })
  // Parents first, each followed by its own.
  const order = (dir: string) => dir.split('/').join('\0')
  const folders = rows.sort((a, b) => order(a.path).localeCompare(order(b.path)))
  const { unsure } = choices
  // Left out by a choice made for other notes, or for these in another campaign.
  const held = unsure === 'left-out-elsewhere' ? leftOutTops(rows.filter((row) => row.byDefault && !names(choices.own ?? [], row.path))).map((row) => row.path) : []
  return { loose, folders, ...(unsure && (unsure !== 'left-out-elsewhere' || held.length > 0) ? { unsure: { because: unsure, folders: held } } : {}) }
}

/** Keep a new choice for the Input folder in use. A folder left out or taken
 *  back is not a change to the notes, so what was last read moves with it.
 *  `campaign` is the one that was open as the request came, and `card` what the
 *  user saw: a folder that wasn't on it keeps the choice made before. */
export async function chooseFolders(folders: FolderChoices, card: CardShown, campaign: string | null): Promise<void> {
  const cfg = await readInputFolder()
  const last = await readLastRead()
  const place = placeOf(campaign, cfg)
  const was = await choicesFor(place)
  // A folder that wasn't there may come back, and is still left out then.
  const withAway = (list: string[], before: readonly string[]) =>
    [...new Set([...list, ...before.filter((dir) => dir !== EVERY && !card.shown.some((there) => isWithin(there, dir)))])]
  if ((await readCampaignList()).currentId !== campaign) throw new CampaignChangedError()
  await keepChoices(place, { skip: withAway(folders.skip, was.skip), read: withAway(folders.read, was.read) }, card.keptOut)
  forgetInputStatusCache()
  if (browserCopyName(cfg.path) !== null || !last) return
  const { source, notes } = await listFolderNow(cfg.path)
  const known = Object.entries(last.notes).filter(([rel]) => !isLeftOut(source.excludeDirs, rel))
  const back = Object.entries(notes).filter(([rel]) => isLeftOut(last.excludeDirs, rel))
  await keepLastRead(campaign, cfg.path, source.excludeDirs, Object.fromEntries([...known, ...back]) as NotesListing)
}
