// Who is quoted most, and the jests and gory moments, from what each session's
// Extras saved.

import { readHow } from '../contracts/lineHow.js'
import type { Highlight, MomentLine, Quoted } from '../contracts/campaignTally.js'
import type { PlayedSession } from './sessions.js'
import type { Table } from './voices.js'

type SavedQuote = { speaker: string; line: string; how?: unknown }
const isQuote = (v: unknown): v is SavedQuote & { exchange?: unknown; kind?: unknown; choice?: unknown } =>
  typeof v === 'object' && v !== null && typeof (v as SavedQuote).speaker === 'string' && typeof (v as SavedQuote).line === 'string'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const linesOf = (turns: readonly SavedQuote[], table: Table): MomentLine[] =>
  turns.map(({ speaker, line, how }) => {
    const voice = table.voiceOf(speaker)
    // Anyone else in a quote may be a monster the GM spoke for. What a player
    // narrated is shown, but the hero never said it.
    return { voice: voice.kind === 'unlisted' ? { kind: 'unknown', name: '' } : voice, text: line, counted: voice.kind === 'hero' && how !== 'narrated', ...readHow(how) }
  })

export function highlightsOf({ copies, extras }: PlayedSession, table: Table): Highlight[] {
  const { jests, gore, exchanges } = (extras ?? {}) as { jests?: unknown; gore?: unknown; exchanges?: Record<string, unknown> | null }
  const of = (kind: Highlight['kind'], entries: unknown) =>
    list(entries).flatMap((text): Highlight[] =>
      typeof text === 'string' && text.trim() ? [{ session: copies[0], kind, text, lines: linesOf(list(exchanges?.[text]).filter(isQuote), table) }] : [],
    )
  return [...of('jest', jests), ...of('gore', gore)]
}

/** An exchange that leaves lines out, as the pieces it was put together from: a
 *  card has no mark for what is missing. */
const pieces = <T>(turns: T[]): T[][] =>
  turns.reduce<T[][]>((out, turn) => ((turn as { gap?: unknown }).gap || !out.length ? [...out, [turn]] : [...out.slice(0, -1), [...out[out.length - 1], turn]]), [])

/** The session's quotes in which a hero speaks, without those the user went
 *  through and left out. */
export function heroQuotes({ copies, extras }: PlayedSession, table: Table): Quoted[] {
  const { quotes, chosen } = (extras ?? {}) as { quotes?: unknown; chosen?: unknown }
  return list(quotes).filter(isQuote).flatMap((quote): Quoted[] => {
    if (chosen && quote.choice !== 'favourite' && quote.choice !== 'like') return []
    const turns = list(quote.exchange).filter(isQuote)
    return pieces(turns.length ? turns : [quote]).flatMap((piece): Quoted[] => {
      const lines = linesOf(piece, table)
      const heroes = [...new Set(lines.flatMap((l) => (l.counted ? [l.voice.name] : [])))]
      return heroes.length ? [{ session: copies[0], heroes, lines, ...(typeof quote.kind === 'string' && { kind: quote.kind }) }] : []
    })
  })
}
