// Listing, making and opening campaigns.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  addMissing,
  campaignIn,
  changeCampaigns,
  newCampaign,
  readCampaignList,
  type Campaigns,
} from '../../../platform/campaigns.js'
import {
  campaignOfFolder,
  foldersIn,
  makeOwnFolder,
  markCampaignFolder,
  ownFolderOf,
  readCampaignFolder,
} from '../../../platform/campaignFolders.js'
import { configDir, dataDir } from '../../../platform/appData.js'
import { sanitizeSegment } from '../../../platform/validators.js'
import { repoRoot } from '../../../platform/repoRoot.js'
import { readAllChronicles } from '../../library/index.js'
import {
  canOpenFolderWindow,
  carryChoices,
  caseInsensitiveFolders,
  forgetInputStatusCache,
  inputFolderProblem,
  notesOfEverySession,
  notesReadable,
  placeOf,
  readCampaignNotes,
  readSharedInputFolder,
  realFolderPath,
  sameOrInside,
} from '../../lore/index.js'
import {
  CAMPAIGN_NAME_MAX_CHARS,
  type Campaign,
  type CampaignHome,
  type CampaignRef,
  type CampaignsReply,
  type CampaignView,
  type OpenCampaign,
} from '../../../../shared/contracts/campaigns.js'
import { CAMPAIGN_FOLDER_FILENAME } from '../../../../shared/contracts/campaignFolder.js'

/** Something the user can put right; the message is for them. */
export class CampaignRefused extends Error {}

export async function openCampaign(): Promise<OpenCampaign> {
  const { campaigns, currentId } = await readCampaignList()
  const open = campaigns.find((c) => c.id === currentId)
  return open ? { id: open.id, name: open.name } : null
}

/** Whether a campaign's folder may have this name: Tomes finds it by the same
 *  one it would have given. */
const ownFolder = (name: string) => sanitizeSegment(name) === name

/** Add the campaigns whose own folder is in the Output folder and that the
 *  list doesn't know: it came from another computer, or the list was lost. */
async function addFoundFolders(list: Campaigns): Promise<void> {
  if (!list.outputFolder) return
  for (const entry of await fs.readdir(list.outputFolder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue
    const found = await readCampaignFolder(path.join(list.outputFolder, entry.name))
    if (!found) continue
    const known = list.campaigns.find((c) => c.id === found.id)
    if (known) {
      // The user renamed its folder: the id in it says it is the same one.
      if (known.home === 'own' && ownFolder(entry.name) && !(await foldersIn(list, known)).reachable) known.folder = entry.name
      continue
    }
    if (!ownFolder(entry.name)) continue
    // Two campaigns can't share a name: sessions are found by it.
    const name = campaignIn(list.campaigns, { campaign: found.name }) ? `${found.name} (${found.id.slice(-4)})` : found.name
    list.campaigns.push({ ...newCampaign(name, 'own'), id: found.id, folder: entry.name })
  }
}

/** Every campaign, with the ones only saved sessions knew of so far added. */
export async function listCampaigns(): Promise<CampaignsReply> {
  await changeCampaigns(addFoundFolders)
  const sessions = await readAllChronicles()
  await changeCampaigns((list) => addMissing(list, sessions))
  const list = await readCampaignList()
  const of = new Map(sessions.map((s) => [s.id, campaignIn(list.campaigns, s)?.id]))
  const campaigns = await Promise.all(
    list.campaigns.map(async (campaign): Promise<CampaignView> => {
      const its = sessions.filter((s) => of.get(s.id) === campaign.id)
      const notes = readCampaignNotes(list, campaign.id)
      return {
        ...campaign,
        saveFolder: ownFolderOf(list, campaign),
        reachable: (await foldersIn(list, campaign)).reachable,
        notes: notes.path ? { name: notes.name, path: notes.path, reachable: await notesReadable(notes) } : null,
        sessions: its.length,
        lastNumber: Math.max(0, ...its.map((s) => s.sessionNumber || 0)),
        lastSavedAt: its.map((s) => s.createdAt).sort().at(-1) ?? null,
      }
    }),
  )
  return {
    campaigns,
    currentId: list.currentId,
    outputFolder: list.outputFolder,
    unsorted: sessions.filter((s) => !of.get(s.id)).length,
    canChooseFolder: canOpenFolderWindow(),
    inputFolderStays: isFirstOpening(list),
  }
}

/** Whether opening a campaign now is the first time on this computer. Only then
 *  is it known whose the Input folder is that every session used. */
const isFirstOpening = (list: Campaigns) =>
  list.currentId === null && list.placesKnown && !Object.values(list.places).some(({ notes }) => notes)

/** Check a folder outside the Output folder that a campaign is to be kept in.
 *  It may not touch the Output folder, another campaign's, any notes folder
 *  (Tomes never writes into those) or Tomes' own. */
async function checkElsewhere(list: Campaigns, folder: string): Promise<string> {
  if (!path.isAbsolute(folder)) throw new CampaignRefused('Choose a folder on this computer.')
  const isFolder = await fs.stat(folder).then((s) => s.isDirectory(), () => false)
  if (!isFolder) throw new CampaignRefused("Tomes can't open that folder.")
  const chosen = await realFolderPath(folder)
  const taken: Array<[string | null | undefined, string]> = [
    [list.outputFolder, 'is in, or holds, your Output folder. Choose "Inside my Output folder", or another folder'],
    ...list.campaigns.map((c): [string | null, string] => [ownFolderOf(list, c), `is in, or holds, the folder of ${c.name}`]),
    ...[await readSharedInputFolder(), ...Object.values(list.places).map((p) => p.notes)].map(
      (notes): [string | undefined, string] => [notes?.path, 'is in, or holds, a folder of notes. Tomes only ever reads those'],
    ),
    ...[repoRoot(), configDir(), dataDir()].map((dir): [string, string] => [dir, 'is one Tomes itself uses']),
  ]
  const ignoreCase = caseInsensitiveFolders()
  for (const [other, why] of taken) {
    if (!other) continue
    const real = await realFolderPath(other)
    if (sameOrInside(chosen, real, ignoreCase) || sameOrInside(real, chosen, ignoreCase)) {
      throw new CampaignRefused(`That folder ${why}.`)
    }
  }
  return chosen
}

export type NewCampaignRequest = { name: string; home: CampaignHome; folder?: string }

export async function createCampaign({ name, home, folder }: NewCampaignRequest): Promise<Campaign> {
  // Its name must be free among the campaigns only saved sessions know, too.
  const sessions = await readAllChronicles()
  return changeCampaigns(async (list) => {
    addMissing(list, sessions)
    const campaign = newCampaign(name, home)
    if (!campaign.name || campaign.name.length > CAMPAIGN_NAME_MAX_CHARS) {
      throw new CampaignRefused(`Give the campaign a name of up to ${CAMPAIGN_NAME_MAX_CHARS} characters.`)
    }
    const same = campaignIn(list.campaigns, { campaign: campaign.name })
    if (same) throw new CampaignRefused(`There is already a campaign called ${same.name}.`)
    if (home === 'own') {
      if (!list.outputFolder) throw new CampaignRefused('Choose an Output folder first.')
      campaign.folder = await makeOwnFolder(list.outputFolder, campaign)
    }
    if (home === 'elsewhere') {
      const chosen = await checkElsewhere(list, folder ?? '')
      if (await fs.access(path.join(chosen, CAMPAIGN_FOLDER_FILENAME)).then(() => true, () => false)) {
        throw new CampaignRefused('That folder is already the folder of a campaign.')
      }
      await markCampaignFolder(chosen, campaign)
      list.places[campaign.id] = { saveFolder: chosen }
    }
    list.campaigns.push(campaign)
    return campaign
  })
}

/** Say where the folder of a campaign kept elsewhere is on this computer: its
 *  drive has another letter now, or it was made on another computer. */
export async function findCampaignFolder(id: string, folder: string): Promise<void> {
  await changeCampaigns(async (list) => {
    const campaign = list.campaigns.find((c) => c.id === id)
    if (campaign?.home !== 'elsewhere') throw new CampaignRefused('That campaign has no folder elsewhere.')
    if (path.isAbsolute(folder) && (await campaignOfFolder(folder)) === id) {
      list.places[id] = { ...list.places[id], saveFolder: await realFolderPath(folder) }
      return
    }
    // On a new computer its folder is only in the backup: an empty one is where
    // that is brought back to. A folder known here may still hold newer work, so
    // an empty one never takes its place.
    const isKnown = Boolean(list.places[id]?.saveFolder)
    const isEmpty = (await fs.readdir(folder).catch(() => ['?'])).length === 0
    if (!path.isAbsolute(folder) || isKnown || !isEmpty) {
      throw new CampaignRefused(`That isn't this campaign's folder. Choose the one Tomes made it in${isKnown ? '. If that is lost, copy its folder out of your backup (in Campaigns) and choose the copy.' : ', or an empty one to bring it back into from a backup.'}`)
    }
    const chosen = await checkElsewhere({ ...list, campaigns: list.campaigns.filter((c) => c !== campaign) }, folder)
    await markCampaignFolder(chosen, campaign)
    list.places[id] = { ...list.places[id], saveFolder: chosen }
  })
}

/** Open a campaign: what is read and where it is saved both follow it. Null
 *  stops keeping campaigns apart, and every session shares one Input folder
 *  again. Each campaign's notes and folder are remembered either way.
 *
 *  `playedNow` is the campaign played while they were not kept apart. */
export async function switchCampaign(id: string | null, playedNow?: CampaignRef): Promise<OpenCampaign> {
  const shared = await notesOfEverySession()
  const problem = await inputFolderProblem()
  await changeCampaigns(async (list) => {
    if (list.currentId === id) return
    if (id !== null) {
      if (list.currentId === null && playedNow) addMissing(list, [playedNow])
      const campaign = list.campaigns.find((c) => c.id === id)
      if (!campaign) throw new CampaignRefused('That campaign is not in the list any more.')
      // The Input folder every session used stays with the campaign played until
      // now. Not with one that has its own folder: that was made after the first
      // opening, so with nothing noted here (a lost record, another computer) the
      // Input folder may be another's.
      const keeper = (playedNow && campaignIn(list.campaigns, playedNow)) ?? campaign
      if (isFirstOpening(list) && keeper.home === 'shared') {
        if (problem) {
          throw new CampaignRefused("Tomes can't read which Input folder is chosen. Choose the Input folder again first.")
        }
        await carryChoices(placeOf(null, shared), placeOf(keeper.id, shared))
        list.places[keeper.id] = { ...list.places[keeper.id], notes: shared }
      }
    }
    list.currentId = id
  })
  forgetInputStatusCache()
  return openCampaign()
}
