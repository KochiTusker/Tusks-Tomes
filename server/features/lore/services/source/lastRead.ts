// What was in the notes folder when Tomes last read it: each note's name, size
// and date, never its text. It lets the Folders card say what changed since,
// know a folder that moved, and ask before a different one takes its place.
//
// A folder read in the browser has this already, in the record of the copy
// Tomes keeps (../browserCopy.ts). For one read in place it is kept here, a
// file for each campaign and one for when campaigns are not kept apart. Losing
// one loses nothing but the comparison.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dataDir, readJson, writeJson } from '../../../../platform/appData.js'
import { readCampaignList } from '../../../../platform/campaigns.js'
import type { NotesListing } from '../../../../../shared/contracts/notesChanges.js'
import { browserCopyListing, browserCopyName } from '../browserCopy.js'
import { currentMountLabel, readInputFolder } from './inputFolder.js'

export type LastRead = {
  notes: NotesListing
  /** The folder in use is still the one these were read from. */
  sameFolder: boolean
  /** Folders that were left out of it, so leaving out others later is not
   *  taken for notes that went. */
  excludeDirs: readonly string[]
}

type Stored = { path: string; mount: string; excludeDirs: string[]; notes: NotesListing }

const fileFor = (campaignId: string | null) => path.join(dataDir(), 'last-read', `${campaignId ?? 'every-session'}.json`)

/** What Tomes last read for the open campaign; null when it is not known. */
export async function readLastRead(): Promise<LastRead | null> {
  const [{ currentId }, cfg] = await Promise.all([readCampaignList(), readInputFolder()])
  if (!cfg.path) return null
  const copy = browserCopyName(cfg.path)
  if (copy !== null) return { notes: browserCopyListing(copy), sameFolder: true, excludeDirs: [] }
  const stored = await readJson<Partial<Stored> | null>(fileFor(currentId), null).catch(() => null)
  if (!stored?.notes || typeof stored.notes !== 'object') return null
  return {
    notes: stored.notes,
    sameFolder: stored.path === cfg.path && stored.mount === currentMountLabel(),
    excludeDirs: Array.isArray(stored.excludeDirs) ? stored.excludeDirs : [],
  }
}

export async function keepLastRead(campaignId: string | null, folder: string, excludeDirs: readonly string[], notes: NotesListing): Promise<void> {
  const stored: Stored = { path: folder, mount: currentMountLabel(), excludeDirs: [...excludeDirs], notes }
  await writeJson(fileFor(campaignId), stored)
}

export async function forgetLastRead(campaignId: string | null): Promise<void> {
  await fs.rm(fileFor(campaignId), { force: true })
}
