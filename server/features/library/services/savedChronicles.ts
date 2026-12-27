// The saved chronicles on disk: one {id}.json each, in the library of the
// campaign they belong to (server/platform/campaignFolders.ts). Campaigns with
// no folder of their own share one library (./libraryLocation.ts).
//
// Only these functions open a record. Which library holds it is settled here,
// so a caller works by id and never by path.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { ensureDir, writeJson } from '../../../platform/appData.js'
import { campaignForSave, readCampaignList, withIdHere } from '../../../platform/campaigns.js'
import { allCampaignFolders, foldersOf } from '../../../platform/campaignFolders.js'
import { resolveLoreRoot } from '../../../platform/loreRoot.js'
import { exportTranscript, resolveLibraryDir } from './libraryLocation.js'
import { oneAtATime } from '../../../platform/oneAtATime.js'
import { slog } from '../../../platform/slog.js'
import type { Campaign } from '../../../../shared/contracts/campaigns.js'
import { hasCondensedVersion, type CondenseOutput } from '../../../../shared/engine/pipeline/types.js'
import { readPlayed, type Played } from '../../../../shared/contracts/playedSession.js'
import type { ChronicleSummary, SessionLength } from '../../../../shared/contracts/chronicleLibrary.js'
import { countWords, isTypicalLength, SESSIONS_TO_LEARN_FROM, spokenWords } from '../../../../shared/engine/platform/wordCount.js'
import { splitTitle } from '../../../../shared/lib/chronicleTitle.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'

/** Persisted record. extras/condensed are opaque (the server doesn't need
 *  their shape — see src/types for ExtrasOutput / CondenseOutput). */
export type SavedChronicle = {
  id: string
  createdAt: string
  campaign: string
  /** The campaign's lasting id. Absent on a record saved before campaigns had
   *  one, and on one with no campaign name. */
  campaignId?: string
  sessionNumber: number
  provider?: string
  chronicle: string
  extras?: unknown
  condensed?: unknown
  groundedTranscript?: string
  /** The transcript as it was before any name was corrected. */
  originalTranscript?: string
  /** Its readable copy could not be written yet: the next save tries again. */
  transcriptOwed?: boolean
  /** Unrepaired Claude Code refusals (opaque to the server — shape in
   *  src/lib/refusalDetection RefusalRecord). Carried so the Review & Repair
   *  panel works from the library. */
  refusals?: unknown
  /** DM audit questions + answers snapshots (opaque) so a library-launched
   *  Phase 2/3 repair has the per-chunk prompt context. */
  dmQuestions?: unknown
  dmAnswers?: unknown
  /** The Markdown file the chronicle was last saved to and the mark of what
   *  was written (routes/chronicle.ts `/save`), so a page that opens it later
   *  goes on with the same file. */
  savedFile?: string
  savedFileMark?: string
  /** Its Obsidian note, from the top of the campaign's folder, and the mark of
   *  what was written (./sessionNotes.ts). */
  noteFile?: string
  noteMark?: string
  /** When the record came to the library it is in from another campaign's. */
  movedAt?: string
  /** On the copy left behind then: the id of the campaign it went to. Such a
   *  copy is kept and never shown. */
  movedTo?: string
  /** The campaigns and numbers it was filed under before it was moved. */
  movedFrom?: Array<{ campaign: string; sessionNumber: number }>
} & Played

export function makeId(): string {
  // ISO date (colon-free) + random suffix. Sorts roughly chronologically and
  // is collision-resistant. Date/randomBytes are fine here (not a workflow).
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `${stamp}-${randomBytes(3).toString('hex')}`
}

// One change to a saved session at a time, each from what the last one left on
// disk: an edit saved while the session moves must not be lost.
export const inTurn = oneAtATime()

type Library = { dir: string; own: boolean }
/** `whole`: no library is out of reach now. */
type Libraries = { found: Library[]; whole: boolean }

/** Every library there is: the shared one, and each campaign's own that can be
 *  reached now. One of its own that fails is passed over and logged: it must
 *  not keep every other campaign from being listed and saved. */
async function libraries(): Promise<Libraries> {
  const kept = (await allCampaignFolders()).filter(({ campaign }) => campaign.home !== 'shared')
  const own = kept.filter(({ folders }) => folders.reachable).map(({ folders }) => folders.libraryDir)
  const shared = await resolveLibraryDir()
  return {
    found: [{ dir: shared, own: false }, ...[...new Set(own)].filter((dir) => dir !== shared).map((dir) => ({ dir, own: true }))],
    whole: kept.every(({ folders }) => folders.reachable) && !(await resolveLoreRoot()).away,
  }
}

const passedOver = (err: unknown) => slog('library', { event: 'campaign-library-unreadable', error: (err as Error).message })

const fileIn = (dir: string, id: string) => path.join(dir, `${id}.json`)

type Stored = { file: string; record: SavedChronicle }

/** The copy of a session that counts: never one left behind by a move, and the
 *  one that arrived last if a move was cut short with both in place. */
function theLiveOne(copies: readonly Stored[]): Stored | null {
  const live = copies.filter(({ record }) => !record.movedTo)
  return live.reduce<Stored | null>((a, b) => (a && (a.record.movedAt ?? '') >= (b.record.movedAt ?? '') ? a : b), null)
}

/** Where a chronicle is filed, not what it says. */
const FILING = new Set(['campaign', 'campaignId', 'sessionNumber', 'movedAt', 'movedTo', 'movedFrom', 'savedFile', 'savedFileMark', 'noteFile', 'noteMark', 'transcriptOwed'])

/** Whether `record` still says everything `other` does. Moving a chronicle,
 *  adding extras or finding its transcript takes nothing out of it. */
export const saysAllOf = (record: object, other: object): boolean =>
  Object.entries(other).every(([key, value]) => FILING.has(key) || value === null || isDeepStrictEqual((record as Record<string, unknown>)[key], value))

/** Every copy of a session, and whether each library could be asked. */
async function copiesOf(id: string): Promise<{ copies: Stored[]; all: boolean }> {
  const copies: Stored[] = []
  let all = true
  for (const { dir, own } of (await libraries()).found) {
    const file = fileIn(dir, id)
    try {
      copies.push({ file, record: JSON.parse(await fs.readFile(file, 'utf8')) as SavedChronicle })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
      if (!own) throw err
      all = false
      passedOver(err)
    }
  }
  return { copies, all }
}

export async function readChronicle(id: string): Promise<SavedChronicle | null> {
  const record = theLiveOne((await copiesOf(id)).copies)?.record
  return record ? withIdHere((await readCampaignList()).campaigns, record) : null
}

/** Save a record in its campaign's library. One that was in another library is
 *  copied there and read back first; the copy it leaves behind stays on disk,
 *  marked, and is not shown again. While a campaign's own folder can't be
 *  reached or written its sessions go to the shared library, where they are
 *  still listed as that campaign's. */
export async function writeChronicle(given: SavedChronicle): Promise<SavedChronicle> {
  const campaign = await campaignForSave(given)
  const folders = await foldersOf(campaign, given.campaign)
  const shared = await resolveLibraryDir()
  if (campaign === null || campaign.home === 'shared') return writeIn(shared, given, campaign, false)
  if (folders.reachable) {
    try {
      return await writeIn(folders.libraryDir, given, campaign, false)
    } catch (err) {
      passedOver(err)
    }
  }
  return writeIn(shared, given, campaign, true)
}

/** `standsIn`: the shared library, for a campaign whose own can't be used. */
async function writeIn(dir: string, given: SavedChronicle, campaign: Campaign | null, standsIn: boolean): Promise<SavedChronicle> {
  const file = fileIn(dir, given.id)
  const { copies, all } = await copiesOf(given.id)
  const left = copies.filter((c) => c.file !== file && !c.record.movedTo)
  const { campaignId, movedTo: _left, ...rest } = given
  const record: SavedChronicle = {
    ...rest,
    // The id decides; a name from before a move or from another tab follows it.
    ...(campaign && campaignKey(rest.campaign) !== campaignKey(campaign.name) ? { campaign: campaign.name } : {}),
    ...(campaign?.id ?? campaignId ? { campaignId: campaign?.id ?? campaignId } : {}),
    // The newest copy counts, also over one in a folder that is away now.
    ...(left.length || standsIn || !all ? { movedAt: new Date().toISOString() } : {}),
  }
  await ensureDir(dir)
  await writeJson(file, record)
  if (left.length && JSON.stringify(JSON.parse(await fs.readFile(file, 'utf8'))) !== JSON.stringify(record)) {
    throw new Error('The session could not be copied whole. It is still where it was.')
  }
  for (const copy of left) {
    // Without the mark it is still the older copy, and not the one shown.
    await writeJson(copy.file, { ...copy.record, movedTo: campaign?.id ?? 'shared' }).catch(passedOver)
  }
  return record
}

/** Adds what an older chronicle was saved without. What it already has stays. */
export async function fillInChronicle(id: string, missing: Pick<SavedChronicle, 'originalTranscript' | 'recordedMinutes'>): Promise<void> {
  await inTurn(async () => {
    const saved = await readChronicle(id)
    if (saved) await writeChronicle({ ...missing, ...saved })
  })
}

/** Write the readable copy of a saved session's transcript, and note on the
 *  session when that failed. `before` is the session as it was last saved.
 *  Answers the path written, or null. */
export async function saveTranscriptFile(rec: SavedChronicle, before?: SavedChronicle): Promise<string | null> {
  const others = async () => (await readAllChronicles()).filter((c) => c.id !== rec.id)
  const written = await exportTranscript(rec, before?.transcriptOwed ? undefined : before, others)
  const owed = written === 'owed'
  if (owed !== (rec.transcriptOwed === true)) {
    // The session itself is saved: without the note there is only no second try.
    await inTurn(async () => {
      const now = await readChronicle(rec.id)
      if (now) await writeChronicle({ ...now, transcriptOwed: owed || undefined })
    }).catch(passedOver)
  }
  return owed ? null : written
}

/** Told before a saved session is deleted; what it answers with is run once
 *  that is done. For files another feature keeps about a session. */
type Leaving = (id: string) => Promise<() => Promise<void>>
const leaving = new Set<Leaving>()
export const whenDeleting = (tell: Leaving): void => void leaving.add(tell)

/** Delete a saved session, with any copy a move left behind. */
export async function deleteChronicle(id: string): Promise<void> {
  // None of them may keep the user from deleting it.
  const after = await Promise.all([...leaving].map((tell) => tell(id).catch(passedOver)))
  // A copy that would not go, or is out of reach, is still a saved session.
  if (!(await inTurn(() => removeEveryCopy(id)))) return
  for (const tidy of after) await tidy?.().catch(passedOver)
}

/** Whether none can be left. */
async function removeEveryCopy(id: string): Promise<boolean> {
  const { found, whole } = await libraries()
  let gone = whole
  for (const { dir, own } of found) {
    await fs.rm(fileIn(dir, id), { force: true }).catch((err) => {
      if (!own) throw err
      gone = false
      passedOver(err)
    })
  }
  return gone
}

/** What the newest finished sessions say about how long a chronicle gets. One
 *  with a part an AI refused is shorter than it should be, so it is left out. A session
 *  written again by Reforge has the same transcript, to the word: only its
 *  newest version counts, so one evening never passes for several. */
export async function sessionLengths(): Promise<SessionLength[]> {
  const lengths: SessionLength[] = []
  const newestFirst = (await readAllChronicles()).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  for (const { groundedTranscript, chronicle, refusals } of newestFirst) {
    if (typeof groundedTranscript !== 'string' || typeof chronicle !== 'string' || (Array.isArray(refusals) && refusals.length > 0)) continue
    const length = { spoken: spokenWords(groundedTranscript), chronicle: countWords(chronicle) }
    if (isTypicalLength(length) && !lengths.some(({ spoken }) => spoken === length.spoken)) lengths.push(length)
    if (lengths.length === SESSIONS_TO_LEARN_FROM) break
  }
  return lengths
}

export function summarize(c: SavedChronicle): ChronicleSummary {
  return {
    id: c.id,
    createdAt: c.createdAt,
    campaign: c.campaign,
    ...(c.campaignId ? { campaignId: c.campaignId } : {}),
    sessionNumber: c.sessionNumber,
    provider: c.provider,
    title: splitTitle(c.chronicle || '').title,
    wordCount: countWords(c.chronicle || ''),
    hasExtras: c.extras != null,
    hasCondensed: hasCondensedVersion(c.condensed as CondenseOutput | null | undefined),
    hasGroundedTranscript: !!c.groundedTranscript?.trim(),
    hasChronicle: !!c.chronicle?.trim(),
    ...readPlayed(c),
  }
}

/** Every saved chronicle; a corrupt or partial file is skipped rather than
 *  failing the whole read. */
export const readAllChronicles = async (): Promise<SavedChronicle[]> => (await readLibrary()).chronicles

/** The same, and whether that is really all of them. While it is not, one that
 *  is missing may only be out of reach, and must not be called deleted.
 *  `reachable`: every library could be asked. `unread`: files in them that
 *  could not be read. */
export async function readLibrary(): Promise<{ chronicles: SavedChronicle[]; whole: boolean; reachable: boolean; unread: number }> {
  const byId = new Map<string, Stored[]>()
  const { found, whole: allReachable } = await libraries()
  const { campaigns } = await readCampaignList()
  let reachable = allReachable
  let unread = 0
  for (const { dir, own } of found) {
    let names: string[]
    try {
      names = await fs.readdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
      if (!own) throw err
      reachable = false
      passedOver(err)
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = path.join(dir, name)
      try {
        const record = JSON.parse(await fs.readFile(file, 'utf8')) as SavedChronicle | null
        if (!record || typeof record !== 'object') throw new Error('not a record')
        byId.set(name, [...(byId.get(name) ?? []), { file, record }])
      } catch {
        // Skipped, as above.
        unread += 1
      }
    }
  }
  return { chronicles: [...byId.values()].flatMap((copies) => {
    const live = theLiveOne(copies)
    return live ? withIdHere(campaigns, live.record) : []
  }), whole: reachable && unread === 0, reachable, unread }
}

/** The chronicles saved for one campaign (any spacing or case), newest
 *  first, with their condensed version where they have one: the "previously" a
 *  saved session ledger starts from when the session before has none (shared/contracts/savedLedgers.ts). Read only. */
export async function condensedForCampaign(
  campaign: string,
): Promise<Array<{ sessionNumber: number; condensed: SavedChronicle['condensed'] }>> {
  const key = campaignKey(campaign)
  return (await readAllChronicles())
    .filter((c) => typeof c.campaign === 'string' && campaignKey(c.campaign) === key)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((c) => ({ sessionNumber: c.sessionNumber, condensed: c.condensed }))
}
