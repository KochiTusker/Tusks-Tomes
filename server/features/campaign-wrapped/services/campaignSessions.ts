// What a tally is made of, read from disk: the campaign's saved sessions, its
// dice, its list, what the user corrected and what an AI found.
//
// Files live in {dataDir}/session-facts/: a session's corrections by its
// chronicle's id, what an AI found in it by the same id under moments/, a
// campaign's list under lists/ by its own id, or by a hash of its name where
// it had none yet. Nothing about a session is ever in the campaign's file, so
// moving a chronicle to another campaign takes it along.

import type { Request } from 'express'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readSpeakers } from '../../corrections/index.js'
import { readLibrary, type SavedChronicle } from '../../library/index.js'
import { savedDice } from '../../session-rolls/index.js'
import { ensureDir, sessionFactsDir, writeJsonBackedUp } from '../../../platform/appData.js'
import { readCampaignDocument } from '../../../platform/campaignDocument.js'
import { campaignIn, findCampaign, readCampaignList } from '../../../platform/campaigns.js'
import { oneAtATime } from '../../../platform/oneAtATime.js'
import { keepDamagedCopy, parseJsonObject, readSavedFile, type SavedFile } from '../../../platform/savedFile.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { FIRST_LIST, type SessionFacts, type TallyCampaign, type TallyList, type TallyRange, type TallySources, type WordCounter } from '../../../../shared/contracts/campaignTally.js'
import type { Campaign } from '../../../../shared/contracts/campaigns.js'
import type { FoundMoments } from '../../../../shared/contracts/foundMoments.js'
import { readPlayed } from '../../../../shared/contracts/playedSession.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import { playedSessions, type PlayedSession } from '../../../../shared/wrapped/sessions.js'
import { campaignTally, type TallyInput, type WholeTally } from '../../../../shared/wrapped/tally.js'
import { readAhead } from '../../../../shared/wrapped/words.js'

export const MAX_COUNTERS = 100
export const MAX_WORDINGS = 200
const MAX_TEXT = 200

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= MAX_TEXT
export const isTexts = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(isText)
/** A chronicle can be saved without a campaign name. */
export const isCampaign = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT

export const isSources = (v: unknown): v is TallySources => v === 'both' || v === 'transcripts' || v === 'dice'

export const isCounter = (v: unknown, maxWordings = MAX_WORDINGS): v is WordCounter =>
  isObject(v) && isText(v.id) && isText(v.name) && isTexts(v.wordings, maxWordings) && v.wordings.length > 0 && (v.hero === null || isText(v.hero)) && (v.happens === undefined || typeof v.happens === 'boolean')

/** Of any length: two campaigns' lists joined into one can pass the limits. */
function asList(v: unknown): TallyList | null {
  if (!isObject(v)) return null
  const { sources, off, counters, heroes } = v
  const ok = isSources(sources) && isTexts(off, Infinity) && Array.isArray(counters) && counters.every((c) => isCounter(c, Infinity)) && isObject(heroes) && Object.values(heroes).every(isText)
  return ok
    ? {
        version: 1, sources, off, counters, heroes: heroes as Record<string, string>,
        ...(isTexts(v.notHeroes, Infinity) && { notHeroes: v.notHeroes }),
        ...(isTexts(v.notJokes, Infinity) && { notJokes: v.notJokes }),
        ...(isTexts(v.never, Infinity) && { never: v.never }),
        ...(isTexts(v.joined, Infinity) && { joined: v.joined }),
      }
    : null
}

function asFacts(v: unknown): SessionFacts | null {
  return isObject(v) && typeof v.savedAt === 'string' && Array.isArray(v.removed) && isObject(v.attendance) && isObject(v.downs) ? (v as SessionFacts) : null
}

function asFound(v: unknown): FoundMoments | null {
  return isObject(v) && typeof v.savedAt === 'string' && typeof v.words === 'string' && isObject(v.looked) && Array.isArray(v.moments) && Array.isArray(v.phrases) ? (v as FoundMoments) : null
}

// ---- The library -----------------------------------------------------------

export type Library = Awaited<ReturnType<typeof readLibrary>> & { campaigns: readonly Campaign[]; openId: string | null }
export async function wholeLibrary(): Promise<Library> {
  const [library, { campaigns, currentId }] = await Promise.all([readLibrary(), readCampaignList()])
  return { ...library, campaigns, openId: currentId }
}

/** A session's campaign: by its lasting id, else as its name was typed. */
export const nameOf = (c: SavedChronicle, { campaigns }: Library) =>
  campaignIn(campaigns, c)?.name ?? (typeof c.campaign === 'string' ? c.campaign.trim() : '')
/** A saved record as a tally reads it: an old or hand-edited one may lack a field. */
const asSession = (c: SavedChronicle) => ({ ...c, ...readPlayed(c), createdAt: String(c.createdAt ?? ''), sessionNumber: Number(c.sessionNumber) || 0 })

const grouped = new WeakMap<Library, Map<string, PlayedSession[]>>()
/** A campaign's chronicles by the evening they are of, worked out once for each
 *  reading of the library. */
export function sessionsOf(library: Library, campaign: string): PlayedSession[] {
  const known = grouped.get(library) ?? new Map<string, PlayedSession[]>()
  grouped.set(library, known)
  const key = campaignKey(campaign)
  const sessions = known.get(key) ?? playedSessions(library.chronicles.filter((c) => isValidChronicleId(c.id) && campaignKey(nameOf(c, library)) === key).map(asSession))
  known.set(key, sessions)
  return sessions
}

/** The one that is open first, then the newest, each spelt as it was last. */
function campaignsIn(library: Library): TallyCampaign[] {
  const open = library.campaigns.find((c) => c.id === library.openId)?.name
  const names = new Map(open === undefined ? [] : [[campaignKey(open), open]])
  for (const c of [...library.chronicles].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))) {
    const name = nameOf(c, library)
    if (!names.has(campaignKey(name))) names.set(campaignKey(name), name)
  }
  return [...names.values()].map((name) => ({ name, sessions: sessionsOf(library, name).length }))
}

// ---- Lists, corrections and what was found ---------------------------------

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32)
const listFile = (name: string) => path.join(sessionFactsDir(), 'lists', `${name}.json`)
export const factsFile = (chronicleId: string) => path.join(sessionFactsDir(), `${chronicleId}.json`)
export const foundFile = (chronicleId: string) => path.join(sessionFactsDir(), 'moments', `${chronicleId}.json`)

const parsed = <T>(as: (v: unknown) => T | null) => (text: string) => as(parseJsonObject(text))
export const readFactsFile = (id: string) => readSavedFile(factsFile(id), parsed(asFacts))
export const readFoundFile = (id: string) => readSavedFile(foundFile(id), parsed(asFound))
/** What both hold of a list that is only there once something is in it. */
const both = (ours: string[] = [], earlier: string[] = []) => [...new Set([...ours, ...earlier])]

/** Both lists in one: what each tracks, and the words of both on a line that is
 *  in both. A topic either of them keeps off the cards stays off. */
function joinLists(ours: TallyList, earlier: TallyList): TallyList {
  const theirs = new Map(earlier.counters.map((c) => [c.id, c]))
  const added = earlier.counters.filter((c) => !ours.counters.some((o) => o.id === c.id))
  const notJokes = both(ours.notJokes, earlier.notJokes)
  const never = both(ours.never, earlier.never)
  const heroes = { ...earlier.heroes, ...ours.heroes }
  const notHeroes = both(ours.notHeroes, earlier.notHeroes).filter((name) => !Object.values(heroes).includes(name))
  return {
    ...ours,
    off: [...ours.off, ...earlier.off.filter((id) => added.some((c) => c.id === id))],
    counters: [...ours.counters.map((c) => ({ ...c, wordings: both(c.wordings, theirs.get(c.id)?.wordings) })), ...added],
    heroes,
    ...(notHeroes.length > 0 && { notHeroes }),
    ...(notJokes.length > 0 && { notJokes }),
    ...(never.length > 0 && { never }),
  }
}

/** A campaign's list, and the file its next change goes in: its own id's as
 *  soon as it has one, or the one that can't be read. */
export async function readList(name: string): Promise<{ file: string; saved: SavedFile<TallyList> }> {
  const { from, file, saved } = await readCampaignDocument({
    campaign: await findCampaign({ campaign: name }),
    byId: listFile,
    byName: listFile(hash(campaignKey(name))),
    read: (file) => readSavedFile(file, parsed(asList)),
    join: joinLists,
  })
  return { file: saved.state === 'ok' ? file : from, saved }
}

async function readEach<T>(ids: readonly string[], one: (id: string) => Promise<SavedFile<T>>): Promise<{ found: Map<string, T>; unread: number }> {
  const read = await Promise.all(ids.map(async (id) => [id, await one(id)] as const))
  return {
    found: new Map(read.flatMap(([id, f]) => (f.state === 'ok' ? [[id, f.value] as const] : []))),
    unread: read.filter(([, f]) => f.state === 'damaged' || f.state === 'unreadable').length,
  }
}
export const readFacts = async (ids: readonly string[]) => (await readEach(ids, readFactsFile)).found
export const readFound = async (ids: readonly string[]) => (await readEach(ids, readFoundFile)).found

/** Writes one, and first keeps a copy of what it could not read. */
export async function replace(file: string, was: SavedFile<unknown>['state'], value: unknown): Promise<void> {
  if (was === 'unreadable') throw new Error("Tomes can't open the saved file right now. Close any program using it, then try again.")
  if (was === 'damaged') await keepDamagedCopy(file)
  await ensureDir(path.dirname(file))
  await writeJsonBackedUp(file, value)
}

/** With the copies that were kept of it. */
export async function removeWithCopies(file: string): Promise<void> {
  await fs.rm(file, { force: true })
  const copies = path.join(path.dirname(file), '.backups')
  for (const name of await fs.readdir(copies).catch(() => [])) if (name.startsWith(`${path.basename(file)}.`)) await fs.rm(path.join(copies, name), { force: true })
}

/** Reading a saved answer and writing it back is one step. */
export const inTurn = oneAtATime()

// ---- The tally -------------------------------------------------------------

const whole = (v: unknown): number => (typeof v === 'string' && /^\d{1,5}$/.test(v) ? Number(v) : NaN)
const isDay = (v: unknown): v is string => readPlayed({ playedOn: v }).playedOn !== undefined

export function readRange({ range = 'all', count, from, to }: Request['query']): TallyRange | null {
  if (range === 'all') return { kind: 'all' }
  if (range === 'last') return whole(count) > 0 ? { kind: 'last', count: whole(count) } : null
  if (range === 'numbers') return whole(from) <= whole(to) ? { kind: 'numbers', from: whole(from), to: whole(to) } : null
  if (range === 'dates') return isDay(from) && isDay(to) && from <= to ? { kind: 'dates', from, to } : null
  return null
}

/** Other requests get their turn. */
export const breathe = () => new Promise<void>((next) => setImmediate(next))

/** Everything Tomes has about a campaign's sessions, and how many files of it
 *  could not be read. Dice are only ever read. */
export async function readCampaign(library: Library, campaign: string): Promise<Omit<TallyInput, 'range' | 'outOfReach'>> {
  const sessions = sessionsOf(library, campaign)
  const ids = sessions.flatMap((s) => s.copies)
  const [dice, speakers, { saved: list }, facts, found] = await Promise.all([
    savedDice(campaign), readSpeakers(), readList(campaign), readEach(ids, readFactsFile), readEach(ids, readFoundFile),
  ])
  // Reading the words is most of the work, and takes seconds for years of them.
  for (const s of sessions) {
    readAhead(s)
    await breathe()
  }
  return {
    campaign, sessions, speakers,
    facts: facts.found,
    found: found.found,
    evenings: dice.evenings,
    names: dice.names,
    list: list.state === 'ok' ? list.value : FIRST_LIST,
    unread: dice.unread + facts.unread + found.unread + (list.state === 'damaged' || list.state === 'unreadable' ? 1 : 0),
  }
}

/** A campaign added up; the first there is when none is named or it has gone,
 *  null when there is none at all. */
export async function tallyOf(library: Library, asked: string | undefined, range: TallyRange): Promise<{ campaigns: TallyCampaign[]; whole: WholeTally | null }> {
  const campaigns = campaignsIn(library)
  const campaign = (campaigns.find((c) => asked !== undefined && campaignKey(c.name) === campaignKey(asked)) ?? campaigns[0])?.name
  if (campaign === undefined) return { campaigns, whole: null }
  const read = await readCampaign(library, campaign)
  return { campaigns, whole: campaignTally({ ...read, range, unread: library.unread + read.unread, outOfReach: !library.reachable }) }
}
