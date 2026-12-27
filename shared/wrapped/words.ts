// Counting something the table says, by plain word search. No AI: it is free,
// it can look back at every old session, and the same words always give the
// same number.

import type { Moment, WordCounter } from '../contracts/campaignTally.js'
import type { PlayedSession } from './sessions.js'
import { turnsOf, type Table, type Turn } from './voices.js'

/** Said again this soon by the same voice is the same time. */
const SAME_BREATH_WORDS = 12
/** Turns shown before and after, because the exchange is what was funny. */
const TURNS_BEFORE = 2
const TURNS_AFTER = 2
/** A laugh is told as a joke, which needs all of its beginning. */
const TURNS_BEFORE_A_LAUGH = 3
const MAX_LINE = 400

const wordsIn = (text: string): string[] => text.normalize('NFKC').toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []

/** Every word of a session, and the turns it is in: one entry for each time it
 *  was said. A hundred sessions are read once, however many counters there are. */
const read = new WeakMap<readonly Turn[], Map<string, number[]>>()
function indexOf(turns: readonly Turn[]): Map<string, number[]> {
  const known = read.get(turns)
  if (known) return known
  const index = new Map<string, number[]>()
  turns.forEach((t, at) => {
    for (const w of wordsIn(t.text)) {
      const places = index.get(w)
      if (places) places.push(at)
      else index.set(w, [at])
    }
  })
  read.set(turns, index)
  return index
}

/** Does the slow part for one session, for a caller that wants to pause between
 *  two of them. */
export const readAhead = (session: PlayedSession): void => void indexOf(turnsOf(session))

/** The turns any of these words is in, in order. */
export function turnsWith(turns: readonly Turn[], words: readonly string[]): number[] {
  const index = indexOf(turns)
  return [...new Set(words.flatMap((w) => index.get(w) ?? []))].sort((a, b) => a - b)
}

/** Whether a phrase is said in a session. */
export function saysPhrase(turns: readonly Turn[], phrase: string): boolean {
  const wording = wordsIn(phrase)
  return wording.length > 0 && turnsWith(turns, [wording[0]]).some((at) => placesOf(wordsIn(turns[at].text), [wording]).length > 0)
}

/** A short, steady name for a text (cyrb53). Not a secret. */
export function textId(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/** A long turn, cut around the words it is shown for. */
export function cut(text: string, share = 0): string {
  if (text.length <= MAX_LINE) return text
  const from = Math.max(0, Math.min(text.length - MAX_LINE, Math.round(text.length * share) - MAX_LINE / 2))
  return `${from ? '…' : ''}${text.slice(from, from + MAX_LINE).trim()}${from + MAX_LINE < text.length ? '…' : ''}`
}

/** The exchange around one turn. */
export function exchange(turns: readonly Turn[], at: number, table: Table, share?: number, before = TURNS_BEFORE): Moment['lines'] {
  return turns.slice(Math.max(0, at - before), at + TURNS_AFTER + 1).map((t) => ({
    voice: table.voiceOf(t.speaker),
    text: cut(t.text, t === turns[at] ? share : 0),
    counted: t === turns[at],
  }))
}

/** Where any of the wordings starts, the longest that fits first. */
function placesOf(words: readonly string[], wordings: readonly string[][]): number[] {
  const places: number[] = []
  for (let i = 0; i < words.length; i++) {
    const said = wordings.find((w) => w.every((x, k) => words[i + k] === x))
    if (!said) continue
    if (!places.length || i - places.at(-1)! > SAME_BREATH_WORDS) places.push(i)
    i += said.length - 1
  }
  return places
}

/** Every time a counter's words were said in one session, in order. */
export function saidIn(counter: WordCounter, turns: readonly Turn[], table: Table, session: string): Moment[] {
  const wordings = counter.wordings.map(wordsIn).filter((w) => w.length).sort((a, b) => b.length - a.length)
  const seen = new Map<string, number>()
  return turnsWith(turns, wordings.map((w) => w[0])).flatMap((at) => {
    const turn = turns[at]
    const words = wordsIn(turn.text)
    const places = placesOf(words, wordings)
    if (!places.length) return []
    const voice = table.voiceOf(turn.speaker)
    if (counter.hero !== null && (voice.kind !== 'hero' || voice.name !== counter.hero)) return []
    // The line is known by its words, so that a moment taken off stays off
    // however often the session is counted again.
    const line = textId(`${turn.speaker}\n${words.join(' ')}`)
    const nth = seen.get(line) ?? 0
    seen.set(line, nth + 1)
    return places.map((p) => ({
      id: `${counter.id}:${line}:${nth}:${p}`,
      session,
      voice,
      lines: exchange(turns, at, table, p / words.length),
    }))
  })
}

/** Also when a wording added since makes the same breath start a word sooner. */
export function takenOff(id: string, removed: readonly string[]): boolean {
  const split = (x: string) => [x.slice(0, x.lastIndexOf(':')), Number(x.slice(x.lastIndexOf(':') + 1))] as const
  const [line, place] = split(id)
  return removed.some((r) => split(r)[0] === line && Math.abs(split(r)[1] - place) <= SAME_BREATH_WORDS)
}

/** Other endings of the counter's own words, for the user to add. */
export function otherEndings(counter: WordCounter, sessions: readonly (readonly Turn[])[]): { wording: string; count: number }[] {
  const wordings = counter.wordings.map((w) => wordsIn(w).join(' '))
  const stems = wordings.filter((w) => w.length >= 4 && !w.includes(' '))
  if (!stems.length) return []
  const counts = new Map<string, number>()
  for (const turns of sessions) for (const [w, places] of indexOf(turns)) {
    if (stems.some((s) => w.startsWith(s) && w.length - s.length <= 4) && !wordings.includes(w)) counts.set(w, (counts.get(w) ?? 0) + places.length)
  }
  return [...counts].map(([wording, count]) => ({ wording, count })).sort((a, b) => b.count - a.count).slice(0, 5)
}

/** Each time the whole table laughed, with the line it laughed at. */
export function laughsIn(turns: readonly Turn[], table: Table, session: string): Moment[] {
  const seen = new Map<string, number>()
  return turns.flatMap((turn, at) => {
    if (!turn.laughs) return []
    const line = textId(`${turn.speaker}\n${turn.text}`)
    const nth = seen.get(line) ?? 0
    seen.set(line, nth + 1)
    // Places are far enough apart not to be taken for one when it is taken off.
    return turn.laughs.map((place, i) => ({ id: `laughs:${line}:${nth}:${i * 100}`, session, voice: table.voiceOf(turn.speaker), lines: exchange(turns, at, table, place / turn.text.length, TURNS_BEFORE_A_LAUGH) }))
  })
}
