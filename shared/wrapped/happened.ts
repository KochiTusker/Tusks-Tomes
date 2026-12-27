// What an AI found in a session (shared/engine/pipeline/findMoments.ts), as a
// tally counts it. What was found belongs to the words that were read: once
// they are others, it says nothing about the session any more.

import type { DownMoment, Moment, TallyList } from '../contracts/campaignTally.js'
import { ABOUT_HEROES, MOMENT_KINDS, type FoundMoments, type HappenedRow } from '../contracts/foundMoments.js'
import type { PlayedSession } from './sessions.js'
import type { Table, Turn } from './voices.js'
import { cut, textId } from './words.js'

export const HAPPENED_ROWS = MOMENT_KINDS.filter((k): k is HappenedRow => k !== 'down')

/** Of all copies of a session, the newest reading of the words it has now. */
export function foundIn({ copies, transcript }: PlayedSession, found: ReadonlyMap<string, FoundMoments>): FoundMoments | null {
  const read = copies.flatMap((id) => found.get(id) ?? [])
  if (!read.length) return null
  const words = textId(transcript)
  return read.filter((f) => f.words === words).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null
}

/** An AI that declined every part of it has not said that nothing happened. */
export const lookedFor = (what: string, f: FoundMoments | null) => f?.looked[what] === 'all' || f?.looked[what] === 'some'

/** Everything to look for: all the kinds, so that switching a row on later
 *  costs nothing, and the user's own. */
export const wantedOf = (list: TallyList, anyHeroes: boolean): string[] => [
  ...MOMENT_KINDS.filter((k) => anyHeroes || !ABOUT_HEROES.includes(k)),
  ...list.counters.filter((c) => c.happens).map((c) => c.id),
]

/** Of those, what nobody has looked for in a session yet, and what an AI
 *  declined to in some of it or all. */
export const leftToFind = (wanted: readonly string[], f: FoundMoments | null) => ({
  open: wanted.filter((w) => !f?.looked[w]),
  declined: wanted.filter((w) => f?.looked[w] === 'some' || f?.looked[w] === 'none'),
})

/** Without those the user said are no heroes: a crime of nobody else's goes. */
export function withoutHeroes(found: FoundMoments | null, gone: ReadonlySet<string>): FoundMoments | null {
  if (!found || !gone.size) return found
  const moments = found.moments.flatMap((m) => {
    const who = m.who.filter((hero) => !gone.has(hero))
    return m.who.length > 0 && !who.length && ABOUT_HEROES.some((kind) => kind === m.what) ? [] : [{ ...m, who }]
  })
  return { ...found, moments }
}

/** The exchange around it, as far as the AI said it ran. */
const linesOf = (turns: readonly Turn[], { at, from, to }: FoundMoments['moments'][number], table: Table): Moment['lines'] =>
  turns.slice(from, to + 1).map((t, i) => ({ voice: table.voiceOf(t.speaker), text: cut(t.text), counted: from + i === at }))

export function happenedIn(what: string, turns: readonly Turn[], found: FoundMoments, table: Table, session: string): Moment[] {
  return found.moments.flatMap((m) => {
    const turn = turns[m.at]
    if (m.what !== what || !turn?.text) return []
    return [{
      id: `${what}:${textId(`${turn.speaker}\n${turn.text}`)}:0:0`,
      session,
      voice: table.voiceOf(turn.speaker),
      lines: linesOf(turns, m, table),
      who: m.who,
      ...(m.result && { result: m.result }),
    }]
  })
}

/** Known by its words as a heard one is, so an answer about one holds for both.
 *  The user still says whether it happened. */
export function foundDowns(turns: readonly Turn[], found: FoundMoments, table: Table, session: string): DownMoment[] {
  return found.moments.flatMap((m) => {
    const turn = turns[m.at]
    if (m.what !== 'down' || !turn) return []
    return m.who.map((hero): DownMoment => ({
      id: `heard:${textId(`${hero}\n${turn.text}`)}`,
      session,
      voice: { kind: 'hero', name: hero },
      lines: linesOf(turns, m, table),
      from: 'words',
      place: m.result === 'fight' || m.result === 'outside' ? m.result : 'unclear',
      check: true,
      byHand: false,
    }))
  })
}
