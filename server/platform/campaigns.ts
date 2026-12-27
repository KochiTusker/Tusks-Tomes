// The list of campaigns: who they are, not where their files go
// (./campaignFolders.ts).
//
// Two documents:
//   <Output folder>/.tomes/campaigns.json   the campaigns. It travels with the
//     folder, so another computer that opens it knows them too.
//   {configDir}/campaigns.json              this computer's part: the campaign
//     that is open (none while campaigns are not kept apart), the notes folder
//     of each, where a campaign kept elsewhere is, and a copy of the list for when the Output folder is
//     away, so a session saved meanwhile still gets the right id.
//
// A name is unique (spacing and case aside), so a session saved before ids
// existed belongs to the campaign with its typed name. Nothing here rewrites a
// saved session.
//
// Lives in platform, like loreRoot.ts, because both the library and the lore
// feature work by campaign and the lore feature depends on the library.

import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { configDir, writeJson } from './appData.js'
import { beforeReplacing, parseJsonObject, readSavedFile, watchSavedFile } from './savedFile.js'
import { LORE_APP_SUBDIR, resolveLoreRoot } from './loreRoot.js'
import { isValidId } from './validators.js'
import { slog } from './slog.js'
import type { SavedFileProblem } from '../../shared/contracts/savedFileProblem.js'
import {
  CAMPAIGN_NAME_MAX_CHARS,
  type Campaign,
  type CampaignHome,
  type CampaignRef,
} from '../../shared/contracts/campaigns.js'
import { campaignKey } from '../../shared/contracts/savedLedgers.js'

const FILENAME = 'campaigns.json'
const HOMES: readonly CampaignHome[] = ['shared', 'own', 'elsewhere']

/** A notes folder as the Input folder setting keeps it
 *  (server/features/lore/services/source/inputFolder.ts). */
export type CampaignNotes = { path: string; name: string; readAt: string; mountSeen?: string }

/** What this computer keeps for one campaign. */
export type CampaignPlace = {
  /** Its notes folder. While it is open, this is what the Input folder card
   *  shows and changes. Absent until it was first opened. */
  notes?: CampaignNotes
  /** Where a campaign kept elsewhere is on this computer. */
  saveFolder?: string
}

export type Campaigns = {
  campaigns: Campaign[]
  currentId: string | null
  places: Record<string, CampaignPlace>
  /** Whether this computer's part was read, or was never written. While it is
   *  damaged or won't open, whose notes are whose is not known. */
  placesKnown: boolean
  /** It is there and won't open now; it may later. */
  placesUnreadable: boolean
  /** The Output folder the list was read from; null when there is none now. */
  outputFolder: string | null
}

type LocalPart = Pick<Campaigns, 'campaigns' | 'currentId' | 'places'> & { copyOf: string | null }

const localFile = () => path.join(configDir(), FILENAME)
const sharedFile = (outputFolder: string) => path.join(outputFolder, LORE_APP_SUBDIR, FILENAME)

/** The campaigns in a document. One this version cannot use is left out; a
 *  field it does not know is kept, so a newer version's survives a save here. */
export function readCampaigns(raw: unknown): Campaign[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((c): c is Campaign => {
    if (!c || typeof c !== 'object') return false
    const { id, name, createdAt, home, folder } = c as Partial<Campaign>
    return (
      isValidId(id) && typeof name === 'string' && name.trim() !== '' && typeof createdAt === 'string' &&
      HOMES.includes(home as CampaignHome) && (home !== 'own' || (typeof folder === 'string' && folder !== ''))
    )
  })
}

function readNotes(raw: unknown): CampaignNotes | null {
  const notes = (raw ?? {}) as Partial<CampaignNotes>
  if (typeof notes.path !== 'string') return null
  return {
    path: notes.path,
    name: String(notes.name ?? ''),
    readAt: String(notes.readAt ?? ''),
    ...(typeof notes.mountSeen === 'string' ? { mountSeen: notes.mountSeen } : {}),
  }
}

function readPlaces(raw: unknown): Record<string, CampaignPlace> {
  const places: Record<string, CampaignPlace> = {}
  for (const [id, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    if (!isValidId(id) || !value || typeof value !== 'object') continue
    const { saveFolder, notes: rawNotes } = value as { notes?: unknown; saveFolder?: unknown }
    const notes = readNotes(rawNotes)
    places[id] = {
      ...(notes ? { notes } : {}),
      ...(typeof saveFolder === 'string' && path.isAbsolute(saveFolder) ? { saveFolder } : {}),
    }
  }
  return places
}

const readDocument = (file: string) => readSavedFile(file, parseJsonObject)

async function load(): Promise<Campaigns> {
  const { root } = await resolveLoreRoot()
  const [local, shared] = await Promise.all([readDocument(localFile()), root ? readDocument(sharedFile(root)) : null])
  const mine = local.state === 'ok' ? local.value : {}
  const copy = readCampaigns(mine.campaigns)
  const listed = shared?.state === 'ok' ? readCampaigns(shared.value.campaigns) : []
  // The copy may hold a campaign made while this folder was away. A copy of
  // another folder's list says nothing about this one.
  const copyCounts = !root || mine.copyOf === root || !mine.copyOf
  const known = new Set(listed.map((c) => c.id))
  const campaigns = copyCounts ? [...listed, ...copy.filter((c) => !known.has(c.id))] : listed
  const currentId = campaigns.some((c) => c.id === mine.currentId) ? (mine.currentId as string) : null
  return {
    campaigns,
    currentId,
    places: readPlaces(mine.places),
    placesKnown: local.state === 'ok' || local.state === 'missing',
    placesUnreadable: local.state === 'unreadable',
    outputFolder: root,
  }
}

/** What is wrong with either document, for the notice at the top of the screen. */
async function problem(): Promise<SavedFileProblem | undefined> {
  const { root } = await resolveLoreRoot()
  for (const file of [...(root ? [sharedFile(root)] : []), localFile()]) {
    const { state } = await readDocument(file)
    if (state === 'damaged' || state === 'unreadable') return state
  }
  return undefined
}
watchSavedFile('campaigns', { file: localFile, check: problem })

/** Write a document back. One that will not open is refused and one that is
 *  damaged is kept beside it, so a save destroys neither. */
async function write(file: string, doc: object): Promise<void> {
  const now = await readDocument(file)
  await beforeReplacing('campaigns', file, now.state === 'damaged' || now.state === 'unreadable' ? now.state : undefined)
  await writeJson(file, { ...(now.state === 'ok' ? now.value : {}), ...doc })
}

// One change at a time, each from what the last one left on disk.
let lastChange: Promise<unknown> = Promise.resolve()

/** Every campaign, as it is now. */
export async function readCampaignList(): Promise<Campaigns> {
  await lastChange
  return load()
}

/** Change the list, or this computer's part of it. Nothing is written when
 *  `change` leaves everything as it was. */
export function changeCampaigns<T>(change: (list: Campaigns) => T | Promise<T>): Promise<T> {
  const done = lastChange.then(async () => {
    const list = await load()
    const before = JSON.stringify(list)
    const listBefore = JSON.stringify(list.campaigns)
    const answer = await change(list)
    if (JSON.stringify(list) === before) return answer
    const { campaigns, currentId, places, outputFolder } = list
    if (outputFolder && JSON.stringify(campaigns) !== listBefore) {
      await write(sharedFile(outputFolder), { version: 1, campaigns })
    }
    // With the folder away, what the copy is of stays as it was noted.
    const copy: Partial<LocalPart> = { campaigns, currentId, places, ...(outputFolder ? { copyOf: outputFolder } : {}) }
    await write(localFile(), { version: 1, ...copy })
    return answer
  })
  lastChange = done.catch(() => {})
  return done
}

const hasId = (c: Campaign, id: string): boolean => c.id === id || (Array.isArray(c.earlierIds) && c.earlierIds.includes(id))

/** The same with the id its campaign goes by here. What was saved under an
 *  earlier one is not rewritten for it. */
export function withIdHere<T extends CampaignRef>(campaigns: readonly Campaign[], ref: T): T {
  const { campaignId } = ref
  if (!campaignId || campaigns.some((c) => c.id === campaignId)) return ref
  const now = campaigns.find((c) => hasId(c, campaignId))
  return now ? { ...ref, campaignId: now.id } : ref
}

/** The campaign a session belongs to: by its id, else by its typed name. */
export function campaignIn(campaigns: readonly Campaign[], ref: CampaignRef): Campaign | null {
  const { campaignId } = withIdHere(campaigns, ref)
  const byId = campaignId && campaigns.find((c) => c.id === campaignId)
  if (byId) return byId
  const key = campaignKey(ref.campaign ?? '')
  return (key && campaigns.find((c) => campaignKey(c.name) === key)) || null
}

export async function findCampaign(ref: CampaignRef): Promise<Campaign | null> {
  return campaignIn((await readCampaignList()).campaigns, ref)
}

/** The lasting id of a session's campaign, or null for a session with no
 *  campaign name. */
export async function campaignIdOf(ref: CampaignRef): Promise<string | null> {
  return (await findCampaign(ref))?.id ?? (isValidId(ref.campaignId) ? ref.campaignId : null)
}

export function newCampaign(name: string, home: CampaignHome = 'shared'): Campaign {
  return { id: `campaign-${randomBytes(8).toString('hex')}`, name: name.trim(), createdAt: new Date().toISOString(), home }
}

/** Add the campaigns these sessions belong to that are not in the list yet. A
 *  session that carries an id the list has lost gives it back. */
export function addMissing(list: Campaigns, sessions: readonly CampaignRef[]): void {
  for (const ref of sessions) {
    const name = ref.campaign?.trim().slice(0, CAMPAIGN_NAME_MAX_CHARS)
    if (!name || campaignIn(list.campaigns, { ...ref, campaign: name })) continue
    list.campaigns.push({ ...newCampaign(name), ...(isValidId(ref.campaignId) ? { id: ref.campaignId } : {}) })
  }
}

/** The campaign a session about to be saved belongs to, added to the list the
 *  first time its name is used. Null with no name, and when the list cannot be
 *  written: that must never stop a chronicle from being saved. */
export async function campaignForSave(ref: CampaignRef): Promise<Campaign | null> {
  const named = { campaign: typeof ref.campaign === 'string' ? ref.campaign : '', campaignId: ref.campaignId }
  try {
    const known = await findCampaign(named)
    if (known || !named.campaign.trim()) return known
    return await changeCampaigns((list) => {
      // A client's own id is only ever used to look a campaign up.
      addMissing(list, [{ campaign: named.campaign }])
      return campaignIn(list.campaigns, named)
    })
  } catch (err) {
    slog('campaigns', { event: 'campaign-not-listed', error: (err as Error).message })
    return null
  }
}
