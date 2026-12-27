// campaign-folder.json: which folder this is. Every folder that holds finished
// work or a backup carries one, so a missing drive (which Docker and Windows
// show as an empty folder) is never taken for the real thing.
//
// Written once and never rewritten, so fields a later version adds survive.
// Tusk's Vault reads and writes the same file.

export const CAMPAIGN_FOLDER_FILENAME = 'campaign-folder.json'
export const FOLDER_LAYOUT_VERSION = 1

export interface CampaignFolderFile {
  /** A campaign's folder carries the campaign's id. The main folder holds
   *  several campaigns, so its id is the folder's own. */
  id: string
  name: string
  kind: 'main' | 'campaign'
  layoutVersion: number
}

/** The file's contents. `damaged` and `newer` (written by a later version) both
 *  mean: write nothing in this folder. */
export function parseCampaignFolder(text: string): CampaignFolderFile | 'damaged' | 'newer' {
  let raw: Partial<Record<keyof CampaignFolderFile, unknown>> | null
  try {
    raw = JSON.parse(text) as typeof raw
  } catch {
    return 'damaged'
  }
  if (!raw || typeof raw.id !== 'string' || !raw.id || typeof raw.layoutVersion !== 'number') return 'damaged'
  if (raw.layoutVersion > FOLDER_LAYOUT_VERSION) return 'newer'
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    kind: raw.kind === 'campaign' ? 'campaign' : 'main',
    layoutVersion: raw.layoutVersion,
  }
}

export const campaignFolderText = (folder: CampaignFolderFile): string => JSON.stringify(folder, null, 2) + '\n'
