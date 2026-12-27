// Which saved chronicles are one session, in what order, and which of them a
// range takes in. What has no number or day is listed, never guessed.

import type { TallyRange } from '../contracts/campaignTally.js'
import type { Played } from '../contracts/playedSession.js'
import { decisionsIn, withoutRemoved, type Decision } from '../engine/pipeline/removedEntries.js'
import type { ExtrasOutput } from '../engine/pipeline/types.js'

/** What a tally reads of a saved chronicle. */
export type SavedSession = Played & {
  id: string
  createdAt: string
  sessionNumber: number
  groundedTranscript?: string
  originalTranscript?: string
  /** As the AI returned them, so read with care. */
  extras?: unknown
}

/** A session that was played: the first chronicle written of it and its
 *  reforges, newest first. */
export type PlayedSession = Played & {
  copies: string[]
  sessionNumber: number
  /** With the marks a run leaves in it: read it through turnsOf (voices.ts). */
  transcript: string
  words: 'original' | 'corrected' | 'none'
  /** Of the newest chronicle that has them, without what the user removed. */
  extras: unknown
  /** What the user removed from those, or later from the lists of another copy. */
  decided: readonly Decision[]
}

/** Two transcripts of one evening share most runs of this many words, even
 *  with every name corrected; two evenings share next to none. */
const RUN = 6
const SAME_EVENING = 0.1
/** Runs kept of each text: always those with the lowest hash, so the same runs
 *  are kept of the same words, and an evening is a few hundred numbers. */
const KEPT = 500

type Sketch = { runs: Set<number>; upTo: number }

const mixed = (hash: number, n: number) => Math.imul(hash ^ n, 0x9e3779b1) ^ (hash >>> 15)

function sketchOf(text: string): Sketch {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).map((w) => {
    let hash = 7
    for (let i = 0; i < w.length; i++) hash = mixed(hash, w.charCodeAt(i))
    return hash
  })
  const runs = new Set<number>()
  for (let i = 0; i + RUN <= words.length; i++) {
    let hash = 7
    for (let k = i; k < i + RUN; k++) hash = mixed(hash, words[k])
    runs.add(hash >>> 0)
  }
  const lowest = [...runs].sort((a, b) => a - b).slice(0, KEPT)
  return { runs: new Set(lowest), upTo: runs.size > KEPT ? lowest.at(-1)! : Infinity }
}

function sameWords(a: Sketch, b: Sketch): boolean {
  const upTo = Math.min(a.upTo, b.upTo)
  const [few, many] = [a, b].map((s) => [...s.runs].filter((r) => r <= upTo)).sort((x, y) => x.length - y.length)
  const other = new Set(many)
  return few.length > 0 && few.filter((r) => other.has(r)).length / few.length >= SAME_EVENING
}

const textsOf = (s: SavedSession) => [s.originalTranscript, s.groundedTranscript].flatMap((t) => t?.trim() || [])

/** The saved chronicles of each session. The words decide: a reforge keeps
 *  them, whatever number or day was corrected since on one of the two. */
function bySession(saved: readonly SavedSession[]): SavedSession[][] {
  const sketches = new Map<string, Sketch>()
  const sketch = (s: SavedSession) => {
    const known = sketches.get(s.id) ?? sketchOf(textsOf(s)[0])
    sketches.set(s.id, known)
    return known
  }
  const sameText = (a: SavedSession, b: SavedSession) => textsOf(a).some((t) => textsOf(b).includes(t))
  const groups: SavedSession[][] = []
  const withWords = saved.filter((s) => textsOf(s).length > 0)
  for (const s of withWords) {
    const own =
      groups.find((g) => g.some((x) => sameText(x, s))) ??
      groups.find((g) => g[0].sessionNumber === s.sessionNumber && sameWords(sketch(g[0]), sketch(s)))
    if (own) own.push(s)
    else groups.push([s])
  }
  // Without words there is only the number and the day, so only when just one
  // session fits.
  for (const s of saved.filter((x) => !withWords.includes(x))) {
    const fits = groups.filter((g) => s.sessionNumber > 0 && g.some((x) => x.sessionNumber === s.sessionNumber) && !g.some((x) => x.playedOn && s.playedOn && x.playedOn !== s.playedOn))
    if (fits.length === 1) fits[0].push(s)
    else groups.push([s])
  }
  return groups.map((g) => g.sort(newestFirst))
}

const newestFirst = (a: SavedSession, b: SavedSession) => b.createdAt.localeCompare(a.createdAt)

export function playedSessions(saved: readonly SavedSession[]): PlayedSession[] {
  const groups = bySession([...saved].sort(newestFirst))
  const sessions = groups.map((g): PlayedSession => {
    const original = g.find((s) => s.originalTranscript?.trim())
    const corrected = g.find((s) => s.groundedTranscript?.trim())
    const newest = g.find((s) => s.extras)
    const extras = newest?.extras
    // Lists made again may have it again: an older copy counts from then on.
    const decided = g.flatMap((s) => decisionsIn(s.extras, s === newest ? '' : newest?.createdAt))
    const first = <K extends keyof Played>(key: K) => g.find((s) => s[key] !== undefined)?.[key]
    return {
      copies: g.map((s) => s.id),
      sessionNumber: g.find((s) => s.sessionNumber > 0)?.sessionNumber ?? 0,
      transcript: original?.originalTranscript ?? corrected?.groundedTranscript ?? '',
      words: original ? 'original' : corrected ? 'corrected' : 'none',
      extras: extras && withoutRemoved(extras as ExtrasOutput, decided),
      decided,
      playedOn: first('playedOn'),
      playedFrom: first('playedFrom'),
      playedMinutes: first('playedMinutes'),
      recordedMinutes: first('recordedMinutes'),
    }
  })
  // Days only when every session has one: a mix can't be put in one order.
  const byDay = sessions.every((s) => s.playedOn)
  const place = (s: PlayedSession) => s.sessionNumber || Infinity
  return sessions.sort((a, b) =>
    byDay
      ? `${a.playedOn} ${a.playedFrom ?? ''}`.localeCompare(`${b.playedOn} ${b.playedFrom ?? ''}`) || place(a) - place(b)
      : place(a) === place(b) ? 0 : place(a) - place(b),
  )
}

/** Days from the session before to each one, where nothing is missing between:
 *  a day nobody filled in, or a session number that was skipped. */
export function daysBetween(sessions: readonly PlayedSession[]): { session: string; days: number }[] {
  return sessions.flatMap((s, i) => {
    const before = sessions[i - 1]
    if (!before?.playedOn || !s.playedOn) return []
    const skipped = before.sessionNumber > 0 && s.sessionNumber > 0 && s.sessionNumber - before.sessionNumber !== 1
    const days = Math.round((Date.parse(s.playedOn) - Date.parse(before.playedOn)) / 86_400_000)
    return skipped || days < 0 ? [] : [{ session: s.copies[0], days }]
  })
}

export function inRange(sessions: readonly PlayedSession[], range: TallyRange): { taken: PlayedSession[]; leftOut: PlayedSession[] } {
  const pick = (known: (s: PlayedSession) => boolean, within: (s: PlayedSession) => boolean) => ({
    taken: sessions.filter((s) => known(s) && within(s)),
    leftOut: sessions.filter((s) => !known(s)),
  })
  if (range.kind === 'numbers') return pick((s) => s.sessionNumber > 0, (s) => s.sessionNumber >= range.from && s.sessionNumber <= range.to)
  if (range.kind === 'dates') return pick((s) => !!s.playedOn, (s) => s.playedOn! >= range.from && s.playedOn! <= range.to)
  if (range.kind === 'all') return { taken: [...sessions], leftOut: [] }
  // The last ones, of those that have a place in the order at all.
  const byDay = sessions.every((s) => s.playedOn)
  const placed = sessions.filter((s) => byDay || s.sessionNumber > 0)
  return { taken: placed.slice(-range.count), leftOut: sessions.filter((s) => !placed.includes(s)) }
}
