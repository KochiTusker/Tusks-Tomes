// What a campaign is: a lasting id, a name for people, and a place its files go.
//
// The id is what a saved session, a run and a folder carry. It is opaque and
// never changes. `campaignId` is optional wherever it appears: a session saved
// before campaigns had ids is found by its typed name instead (campaignKey in
// ./savedLedgers.ts), and is never rewritten to add one.

import { campaignKey } from './savedLedgers.js'

/** Where a campaign's files are saved.
 *  - 'shared': the places every campaign used before it could have a folder of
 *    its own, side by side in the Output folder (Sessions/<name>/ and so on).
 *  - 'own': a folder of its own inside the Output folder.
 *  - 'elsewhere': a folder anywhere else, chosen on each computer. */
export type CampaignHome = 'shared' | 'own' | 'elsewhere'

export type Campaign = {
  /** 1 to 64 letters, digits, dashes or underscores. */
  id: string
  name: string
  createdAt: string
  home: CampaignHome
  /** The folder's name inside the Output folder. Only for 'own'. */
  folder?: string
  /** Ids it had on other computers, where a backup brought back held a campaign
   *  of the same name. Sessions and choices saved under one are this campaign's. */
  earlierIds?: string[]
}

export const CAMPAIGN_NAME_MAX_CHARS = 200

/** What names a session's campaign: its id, or only the typed name. */
export type CampaignRef = { campaignId?: string; campaign?: string }

/** By the lasting ids where both have one, so a new name parts nobody; else by
 *  the typed names. */
export const sameCampaign = (a: CampaignRef, b: CampaignRef): boolean =>
  a.campaignId && b.campaignId ? a.campaignId === b.campaignId : campaignKey(a.campaign ?? '') === campaignKey(b.campaign ?? '')

export type CampaignView = Campaign & {
  /** Its own folder, or null while it shares the Output folder. */
  saveFolder: string | null
  /** Whether its files can be read and saved now. */
  reachable: boolean
  /** The notes read for it; null when it has none of its own. */
  notes: { name: string; path: string; reachable: boolean } | null
  sessions: number
  /** The highest number among them; 0 with none. */
  lastNumber: number
  /** When the newest was made; null with none. */
  lastSavedAt: string | null
}

/** GET and PUT /api/campaigns/open. Null while campaigns are not kept apart:
 *  every session then reads the one Input folder, and a typed name files it. */
export type OpenCampaign = { id: string; name: string } | null

/** GET /api/campaigns. */
export type CampaignsReply = {
  campaigns: CampaignView[]
  /** The open one; null while campaigns are not kept apart. */
  currentId: string | null
  /** The Output folder, or null when none is chosen or it cannot be reached. */
  outputFolder: string | null
  /** Saved sessions with no campaign name. */
  unsorted: number
  /** Whether Tomes can open a folder window, to choose a campaign's folder in. */
  canChooseFolder: boolean
  /** No campaign has been opened yet: the Input folder in use stays with the one
   *  played until then. */
  inputFolderStays: boolean
}

/** In place of a campaign's id: the sessions with no campaign name. */
export const UNSORTED = 'unsorted'

/** POST /api/campaigns/:id/sessions. */
export type MoveSessionReply =
  | {
      ok: true
      /** Where the copies are, for the user. */
      copied: string[]
      /** The files that could not be copied. The session itself has moved. */
      notCopied: string[]
    }
  | {
      ok: false
      /** The campaign already has a session of that number. */
      reason: 'number-taken'
      sessionNumber: number
    }
