// Which saved chronicle an evening's dice belong to, and which transcript to
// read them against.
//
// Session numbers are not used: people renumber and skip them. The numbers
// read aloud are the evidence, because only the right evening has them in the
// same order as the dice; the date is the fallback, and is shown as a guess.
//
// A recording's captions keep their times. The transcript saved with a
// chronicle does not, whatever it was made from, so it is matched by order.

import { parseSbv } from '@/features/caption-repair'
import type { ChronicleSummary } from '@/features/library'
import { matchClocks, timesFromOrder, type Cue } from '@shared/rolls/clock'
import type { RollFile } from '@shared/rolls/rollFile'
import { transcriptLines } from '@shared/rolls/transcriptLines'
import { sameCampaign, type CampaignRef } from '@shared/contracts/campaigns'
import { campaignKey } from '@shared/contracts/savedLedgers'
import type { RollTimes, SessionRollsSummary } from '@shared/contracts/sessionRolls'

const DAY = 24 * 60 * 60 * 1000
/** Opened together; the next ones only when none of these fits. */
const TRIED_TOGETHER = 12

export type FoundChronicle = { id: string; how: 'numbers' | 'date' }

export type FoundTranscript = {
  times: RollTimes
  cues: Cue[]
  offset: number
  /** Rolls whose number is said aloud where it should be. */
  heard: number
  /** False: too little was read aloud to say where the dice belong, so only
   *  Foundry's own hit points can count them. */
  sure: boolean
}

/** Saved on or after the evening, the likeliest first: soonest after it, or
 *  the newest when the file no longer says when it was. */
function savedAfter<T>(items: readonly T[], startedAt: string | null, dateOf: (item: T) => string): T[] {
  const start = startedAt ? Date.parse(startedAt) : 0
  return items
    .filter((i) => Date.parse(dateOf(i)) >= start)
    .sort((a, b) => dateOf(a).localeCompare(dateOf(b)) * (startedAt ? 1 : -1))
}

/** The one heard best among the first group in which any fits; of equals the
 *  newest, because a reforge keeps the transcript of the chronicle it redoes. */
async function bestHeard<T, R extends { sure: boolean; heard: number }>(
  items: readonly T[],
  dateOf: (item: T) => string,
  hear: (item: T) => Promise<R | null>,
): Promise<{ item: T; found: R } | null> {
  for (let i = 0; i < items.length; i += TRIED_TOGETHER) {
    const heard = await Promise.all(items.slice(i, i + TRIED_TOGETHER).map(async (item) => ({ item, found: await hear(item) })))
    const fitting = heard.flatMap(({ item, found }) => (found?.sure ? [{ item, found }] : []))
    fitting.sort((a, b) => b.found.heard - a.found.heard || dateOf(b.item).localeCompare(dateOf(a.item)))
    if (fitting.length) return fitting[0]
  }
  return null
}

/** The Tomes campaigns a session's Foundry campaign stands for: the ones the
 *  user gave its earlier sessions to, else one of the same name. Null when
 *  that isn't known, or the file names no campaign. */
export function campaignsOf(file: RollFile, saved: readonly SessionRollsSummary[], chronicles: readonly ChronicleSummary[]): readonly CampaignRef[] | null {
  if (!file.campaign) return null
  const { id, name } = file.campaign
  const before = saved.filter((e) => e.foundryCampaign === id)
  if (before.length) return before
  const named = chronicles.filter((c) => campaignKey(c.campaign) === campaignKey(name))
  return named.length ? named : null
}

/** Only among the chronicles of its campaign, where that is known. In a library
 *  of several campaigns, a date alone never says which one a new one is. */
export async function findInCampaign(
  file: RollFile,
  chronicles: readonly ChronicleSummary[],
  saved: readonly SessionRollsSummary[],
  transcriptOf: (id: string) => Promise<string>,
): Promise<FoundChronicle | null> {
  const known = campaignsOf(file, saved, chronicles)
  const found = await findChronicle(file, known ? chronicles.filter((c) => known.some((k) => sameCampaign(k, c))) : chronicles, transcriptOf)
  const several = new Set(chronicles.map((c) => campaignKey(c.campaign))).size > 1
  return found?.how === 'date' && file.campaign && !known && several ? null : found
}

export async function findChronicle(
  file: RollFile,
  chronicles: readonly ChronicleSummary[],
  transcriptOf: (id: string) => Promise<string>,
): Promise<FoundChronicle | null> {
  const candidates = savedAfter(chronicles, file.startedAt, (c) => c.createdAt)
  const best = await bestHeard(
    candidates.filter((c) => c.hasGroundedTranscript),
    (c) => c.createdAt,
    async (c) => timesFromOrder(file.rolls, transcriptLines(await transcriptOf(c.id))),
  )
  if (best) return { id: best.item.id, how: 'numbers' }
  if (!file.startedAt) return null
  const soon = candidates.filter((c) => Date.parse(c.createdAt) - Date.parse(file.startedAt!) < 7 * DAY)
  const evenings = new Set(soon.map((c) => `${c.campaign}\n${c.sessionNumber}`))
  return evenings.size === 1 ? { id: soon.at(-1)!.id, how: 'date' } : null
}

export function readCaptions(sbv: string): Cue[] {
  return parseSbv(sbv).flatMap((c) => transcriptLines(c.text).map((l) => ({ ...l, at: c.startMs / 1000 })))
}

export function againstCaptions(file: RollFile, cues: Cue[], times: 'recording' | 'file'): FoundTranscript {
  const clock = matchClocks(file.rolls, cues)
  return { times, cues, offset: clock?.offset ?? 0, heard: clock?.heard ?? 0, sure: clock?.sure ?? false }
}

export function againstText(file: RollFile, transcript: string): FoundTranscript {
  const lines = transcriptLines(transcript)
  const order = timesFromOrder(file.rolls, lines)
  return { times: 'order', cues: order?.cues ?? lines.map((l) => ({ ...l, at: 0 })), offset: 0, heard: order?.heard ?? 0, sure: order?.sure ?? false }
}

/** A recording of this evening if there is one, else the chronicle's text. */
export async function findTranscript(
  file: RollFile,
  chronicleTranscript: string,
  recordings: readonly { sessionId: string; startedAt: string }[],
  captionsOf: (id: string) => Promise<Cue[]>,
): Promise<FoundTranscript> {
  const dateOf = (r: { startedAt: string }) => r.startedAt
  const best = await bestHeard(savedAfter(recordings, file.startedAt, dateOf), dateOf, async (r) =>
    againstCaptions(file, await captionsOf(r.sessionId), 'recording'),
  )
  return best?.found ?? againstText(file, chronicleTranscript)
}
