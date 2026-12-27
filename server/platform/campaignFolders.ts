// Where a campaign's files go. The one place that answers it: everything that
// saves or reads a chronicle, a cleaned transcript or a saved session asks
// `foldersOf`, and joins no such path itself.
//
//   shared      today's places: <Output>/Sessions/<name>/, <Output>/Transcripts/<name>/,
//               <Output>/Obsidian notes/<name>/ and <Output>/.tomes/chronicle-library/. With no Output folder,
//               the library in the app's data directory and nothing else.
//   own         the same names inside <Output>/<campaign's folder>/, with no
//               <name> level: the folder is the campaign's.
//   elsewhere   the same inside a folder chosen on this computer.
//
// A campaign's own folder is used only while it holds campaign-folder.json
// with that campaign's id. When a drive is away, a folder of the same name can
// still be there, empty; saving into it would lose the session from view.

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { chronicleLibraryDir } from './appData.js'
import { LORE_NOTES_SUBDIR, LORE_SESSIONS_SUBDIR, LORE_TRANSCRIPTS_SUBDIR, loreLibraryDir, loreTranscriptsDir } from './loreRoot.js'
import { campaignOnDisk, sanitizeSegment } from './validators.js'
import { readCampaignList, type Campaigns } from './campaigns.js'
import { campaignKey } from '../../shared/contracts/savedLedgers.js'
import type { Campaign } from '../../shared/contracts/campaigns.js'
import {
  CAMPAIGN_FOLDER_FILENAME,
  FOLDER_LAYOUT_VERSION,
  campaignFolderText,
  parseCampaignFolder,
} from '../../shared/contracts/campaignFolder.js'

export type CampaignFolders = {
  /** The top of the folder these are in; null when no Output folder is set. */
  saveRoot: string | null
  /** Word chronicles; null with nowhere to put them. */
  sessionsDir: string | null
  /** Cleaned transcripts, and the folder above them that carries the not-lore marker. */
  transcriptsDir: string | null
  transcriptsRoot: string | null
  /** Sessions as Obsidian notes, and the folder above them with the same marker. */
  notesDir: string | null
  notesRoot: string | null
  /** Saved sessions, one JSON file each. */
  libraryDir: string
  /** False while the campaign's own folder can't be reached. Nothing may be
   *  saved into it then. */
  reachable: boolean
}

/** The campaign `dir` is the folder of. Null when it is no campaign's, or its
 *  file is damaged or from a later version: nothing may be written there then. */
export async function readCampaignFolder(dir: string): Promise<{ id: string; name: string } | null> {
  const text = await fs.readFile(path.join(dir, CAMPAIGN_FOLDER_FILENAME), 'utf8').catch(() => null)
  const file = text === null ? null : parseCampaignFolder(text)
  return file !== null && typeof file === 'object' && file.kind === 'campaign' ? { id: file.id, name: file.name } : null
}

export async function campaignOfFolder(dir: string): Promise<string | null> {
  return (await readCampaignFolder(dir))?.id ?? null
}

/** Whether `dir` is, or was, some campaign's own folder: it holds the file that
 *  says so, even one Tomes can't make sense of. What is in it is that
 *  campaign's alone, so nobody else reads it. */
export async function isCampaignFolder(dir: string): Promise<boolean> {
  const text = await fs.readFile(path.join(dir, CAMPAIGN_FOLDER_FILENAME), 'utf8').catch((err: NodeJS.ErrnoException) => err.code !== 'ENOENT' && '')
  if (text === false) return false
  const file = parseCampaignFolder(text)
  return typeof file !== 'object' || file.kind === 'campaign'
}

/** Mark `dir` as this campaign's. Fails when it has such a file already. */
export async function markCampaignFolder(dir: string, { id, name }: Campaign): Promise<void> {
  const text = campaignFolderText({ id, name, kind: 'campaign', layoutVersion: FOLDER_LAYOUT_VERSION })
  await fs.writeFile(path.join(dir, CAMPAIGN_FOLDER_FILENAME), text, { flag: 'wx' })
}

/** The top of a campaign's own folder; null for one that shares the Output
 *  folder, or whose folder isn't known on this computer. */
export function ownFolderOf(list: Campaigns, campaign: Campaign): string | null {
  if (campaign.home === 'elsewhere') return list.places[campaign.id]?.saveFolder ?? null
  if (campaign.home === 'own' && list.outputFolder) return path.join(list.outputFolder, sanitizeSegment(campaign.folder ?? ''))
  return null
}

function sharedFolders(outputFolder: string | null, name: string): CampaignFolders {
  const folder = campaignOnDisk(name)
  return {
    saveRoot: outputFolder,
    sessionsDir: outputFolder && folder ? path.join(outputFolder, LORE_SESSIONS_SUBDIR, folder) : null,
    transcriptsDir: outputFolder && path.join(loreTranscriptsDir(outputFolder), folder || 'Unsorted'),
    transcriptsRoot: outputFolder && loreTranscriptsDir(outputFolder),
    notesDir: outputFolder && path.join(outputFolder, LORE_NOTES_SUBDIR, folder || 'Unsorted'),
    notesRoot: outputFolder && path.join(outputFolder, LORE_NOTES_SUBDIR),
    libraryDir: outputFolder ? loreLibraryDir(outputFolder) : chronicleLibraryDir(),
    reachable: true,
  }
}

/** `typedName` is the session's own spelling of the name. A shared campaign's
 *  folders keep to it, so "salt crown" goes where it always went. */
export async function foldersIn(list: Campaigns, campaign: Campaign | null, typedName = ''): Promise<CampaignFolders> {
  if (!campaign) return sharedFolders(list.outputFolder, typedName)
  if (campaign.home === 'shared') {
    const spelledSame = campaignKey(typedName) === campaignKey(campaign.name)
    return sharedFolders(list.outputFolder, spelledSame ? typedName : campaign.name)
  }
  const saveRoot = ownFolderOf(list, campaign)
  if (!saveRoot || (await campaignOfFolder(saveRoot)) !== campaign.id) {
    return { ...sharedFolders(list.outputFolder, ''), saveRoot, sessionsDir: null, transcriptsDir: null, transcriptsRoot: null, notesDir: null, notesRoot: null, reachable: false }
  }
  return {
    saveRoot,
    sessionsDir: path.join(saveRoot, LORE_SESSIONS_SUBDIR),
    transcriptsDir: path.join(saveRoot, LORE_TRANSCRIPTS_SUBDIR),
    transcriptsRoot: path.join(saveRoot, LORE_TRANSCRIPTS_SUBDIR),
    notesDir: path.join(saveRoot, LORE_NOTES_SUBDIR),
    notesRoot: path.join(saveRoot, LORE_NOTES_SUBDIR),
    libraryDir: loreLibraryDir(saveRoot),
    reachable: true,
  }
}

export async function foldersOf(campaign: Campaign | null, typedName = ''): Promise<CampaignFolders> {
  return foldersIn(await readCampaignList(), campaign, typedName)
}

export type CampaignWithFolders = { campaign: Campaign; folders: CampaignFolders }

/** Every campaign with its folders. */
export async function allCampaignFolders(): Promise<CampaignWithFolders[]> {
  const list = await readCampaignList()
  return Promise.all(list.campaigns.map(async (campaign) => ({ campaign, folders: await foldersIn(list, campaign) })))
}

/** Folder names the Output folder uses itself, or keeps for later. */
const RESERVED = new Set(['sessions', 'transcripts', 'obsidian notes', 'recordings', 'full chronicles', 'records', 'earlier versions', 'notes copy', 'word documents', 'campaigns', 'lore', 'vault'])
export const isOutputFolderName = (name: string): boolean => RESERVED.has(name.toLowerCase())

/** Make a new folder in the Output folder for a campaign and answer its name.
 *  A name the Output folder uses, or one that is taken, gets a number: a
 *  folder that is already there is never taken over. */
export async function makeOwnFolder(outputFolder: string, campaign: Campaign): Promise<string> {
  // Cleaned again once cut: the cut can leave an ending no folder may have.
  const base = sanitizeSegment(sanitizeSegment(campaign.name).replace(/^\.+/, '').slice(0, 80)) || 'Campaign'
  for (let n = isOutputFolderName(base) ? 2 : 1; ; n += 1) {
    const folder = n === 1 ? base : `${base} (${n})`
    const dir = path.join(outputFolder, folder)
    try {
      await fs.mkdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw err
    }
    await markCampaignFolder(dir, campaign)
    return folder
  }
}
