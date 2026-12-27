// Shared shape handling for Phase 4's "Memorable Quotes".
//
// A quote entry comes back from the model in one of two shapes:
//   - single line — one line that lands on its own.
//   - exchange    — an ordered back-and-forth between two or more speakers
//                   that only lands as a unit (setup → retort → reaction).
//
// The exchange shape exists because the sharpest table moments are usually a
// volley: read alone each line looks unremarkable, but the chain is the joke.
// Extracting only the individual lines throws away the thing that made the
// moment memorable, so the prompt offers both shapes and everything
// downstream normalises through here.
//
// `speaker` / `line` stay populated on EVERY entry — for an exchange they
// carry the participant list and a flattened rendering. That keeps state
// persisted by older builds valid, and means any consumer that only knows
// the flat shape degrades to readable text rather than blanks.

import type { Quote, QuoteKind, QuoteTurn } from './types.js'
import { neverShown } from '../../lib/neverShown.js'
import { howNote, readHow } from '../../contracts/lineHow.js'
import { stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'

const KINDS: readonly QuoteKind[] = ['funny', 'stupid', 'dark']

/** Hard ceiling on turns kept from one exchange. A long scene of short lines runs
 *  to some fifty; this only fires when a model dumps far more than a moment,
 *  and keeps a runaway response from bloating the persisted run state. */
export const MAX_EXCHANGE_TURNS = 60

/** Unrecognised / missing kinds fall back to 'funny' — the same default the
 *  renderers apply to legacy entries written before `kind` existed. */
export function normalizeQuoteKind(raw: unknown): QuoteKind {
  return KINDS.includes(raw as QuoteKind) ? (raw as QuoteKind) : 'funny'
}

/** The readable turns of a model-supplied (or saved) exchange, in order. */
export function normalizeTurns(raw: unknown): QuoteTurn[] {
  if (!Array.isArray(raw)) return []
  const turns: QuoteTurn[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const speaker = typeof rec.speaker === 'string' ? rec.speaker.trim() : ''
    // A `[loud]` hint the model copied along with the words is not speech.
    const line = typeof rec.line === 'string' ? stripTranscriptMarkers(rec.line) : ''
    if (!speaker || !line) continue
    turns.push({ speaker, line, ...readHow(rec.how), ...(rec.gap === true && turns.length > 0 && { gap: true as const }) })
    if (turns.length === MAX_EXCHANGE_TURNS) break
  }
  return turns
}

/** Participant list for an exchange: unique speakers in order of first
 *  appearance, e.g. `Meera, Ragnhild & Wiktoria`. */
export function exchangeSpeakers(turns: QuoteTurn[]): string {
  const seen: string[] = []
  for (const t of turns) if (!seen.includes(t.speaker)) seen.push(t.speaker)
  if (seen.length <= 1) return seen[0] ?? ''
  return `${seen.slice(0, -1).join(', ')} & ${seen[seen.length - 1]}`
}

/** Who, with a note when it is not a character speaking, and the words. Only
 *  what was spoken gets quote marks. */
export type ShownLine = { who: string; words: string; gap?: true }

/** Stands on a line of its own where a quote leaves out some of what was said. */
export const LEFT_OUT = '…'

/** `lines` written out one by one, with the mark before each that follows a gap. */
export const withGaps = <T>(lines: readonly ShownLine[], line: (l: ShownLine) => T, mark: T): T[] =>
  lines.flatMap((l) => (l.gap ? [mark, line(l)] : [line(l)]))

const inMarks = ({ line, how }: Pick<QuoteTurn, 'line' | 'how'>): string => (how === 'narrated' ? line : `"${line}"`)

/** One saved line on its own. */
function shownTurn(turn: QuoteTurn): ShownLine {
  return { who: turn.speaker + howNote(turn.how), words: inMarks(turn) }
}

/** The one way lines are shown to a reader everywhere. What one person said and
 *  did without anyone between is one line: I lean in. "You're next." The saved
 *  turns stay apart, each with its own `how`. */
export function shownTurns(turns: QuoteTurn[]): ShownLine[] {
  const people: QuoteTurn[][] = []
  for (const turn of turns) {
    const last = people.at(-1)
    if (last && last[0].speaker === turn.speaker && !turn.gap) last.push(turn)
    else people.push([turn])
  }
  return people.map((said) => ({ ...shownTogether(said), ...(said[0].gap && { gap: true as const }) }))
}

/** One person's lines in a row, with a note only where it changes who is talking:
 *  narration shows by having no quote marks. */
function shownTogether(turns: QuoteTurn[]): ShownLine {
  const parts: QuoteTurn[] = []
  for (const turn of turns) {
    const last = parts.at(-1)
    if (last && last.how === turn.how) parts[parts.length - 1] = { ...last, line: `${last.line} ${turn.line}` }
    else parts.push(turn)
  }
  if (parts.length === 1) return shownTurn(parts[0])
  let asPlayer = false
  const words = parts.map((part) => {
    const table = part.how === 'table'
    const note = part.how === 'narrated' || table === asPlayer ? '' : table ? '(table talk) ' : '(in character) '
    if (part.how !== 'narrated') asPlayer = table
    return note + inMarks(part)
  })
  return { who: turns[0].speaker, words: words.join(' ') }
}

/** A quote as its lines to show: one for a line on its own. */
export const shownQuote = (q: Quote): ShownLine[] => shownTurns(q.exchange?.length ? q.exchange : [q])

/** The lines a quote is made of, one for a line on its own. */
export const turnsOf = (q: Quote): QuoteTurn[] =>
  q.exchange?.length ? q.exchange : [{ speaker: q.speaker, line: q.line, ...(q.how && { how: q.how }), ...(q.said && { said: q.said }) }]

/** Single-string rendering of an exchange, used for the flat `line` field, which
 *  is saved and compared: every turn stays apart here. */
export function flattenExchange(turns: QuoteTurn[]): string {
  return turns.map((turn) => (turn.gap ? `${LEFT_OUT} / ${turnText(turn)}` : turnText(turn))).join(' / ')
}

function turnText(turn: QuoteTurn): string {
  const { who, words } = shownTurn(turn)
  return `${who}: ${words}`
}

/** Tolerant parse of one model-supplied quote entry. Returns null when the
 *  entry carries no usable text. */
export function normalizeQuote(raw: unknown): Quote | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const kind = normalizeQuoteKind(rec.kind)
  const contextRaw = typeof rec.context === 'string' ? rec.context.trim() : ''
  const context = contextRaw ? { context: contextRaw } : {}

  const turns = normalizeTurns(rec.exchange)
  if (turns.length >= 2) {
    return {
      speaker: exchangeSpeakers(turns),
      line: flattenExchange(turns),
      kind,
      exchange: turns,
      ...context,
    }
  }

  // A one-turn "exchange" is not an exchange — fold it back to the flat
  // shape rather than dropping it or rendering a degenerate list.
  const speaker = turns[0]?.speaker ?? (typeof rec.speaker === 'string' ? rec.speaker.trim() : '')
  const line = turns[0]?.line ?? (typeof rec.line === 'string' ? stripTranscriptMarkers(rec.line) : '')
  if (!speaker || !line) return null
  return { speaker, line, kind, ...readHow(turns[0]?.how ?? rec.how), ...context }
}

export function normalizeQuotes(raw: unknown): Quote[] {
  if (!Array.isArray(raw)) return []
  return raw.map(normalizeQuote).filter((q): q is Quote => q !== null && !neverShown(`${q.speaker}: ${q.line}\n${q.context ?? ''}`))
}

/** Primary dedup key — matches the pre-exchange key format. */
export function quoteKey(q: Quote): string {
  return `${q.speaker}::${q.line.trim()}`
}

/** Every key an entry occupies: its own, plus one per turn for an exchange.
 *  The per-turn keys are what stop a line that already appears inside an
 *  exchange from being re-added as a standalone quote (and vice versa) when
 *  a later chunk re-emits it. */
export function quoteKeys(q: Quote): string[] {
  const keys = [quoteKey(q)]
  for (const t of q.exchange ?? []) keys.push(`${t.speaker}::${t.line.trim()}`)
  return keys
}

/** The lines an entry actually quotes: one per turn for an exchange, the
 *  entry's own key for a single line. Unlike `quoteKeys` this leaves out an
 *  exchange's flattened key, so two entries can be compared line by line. */
function spokenKeys(q: Quote): string[] {
  return q.exchange?.length ? q.exchange.map((t) => `${t.speaker}::${t.line.trim()}`) : [quoteKey(q)]
}

/** Whether two entries are copies of one moment. A single line that both hold
 *  is enough for that when one of them is that line. Between two exchanges it
 *  is not: "No." is an answer all evening, and a running joke is the same words
 *  in a new scene. Those need two lines in common, or one entry whole. */
function sameMoment(a: Quote, b: Quote): boolean {
  const theirs = quoteKeys(b)
  if (!a.exchange?.length || !b.exchange?.length) return quoteKeys(a).some((k) => theirs.includes(k))
  const [ofA, ofB] = [new Set(spokenKeys(a)), new Set(spokenKeys(b))]
  const shared = [...ofA].filter((k) => ofB.has(k)).length
  return shared >= Math.min(2, ofA.size, ofB.size)
}

/** `q` with how a line was said taken from another copy of it, where only that
 *  copy says. */
function labelledFrom(q: Quote, copies: Quote[]): Quote {
  const known = new Map(copies.flatMap((c) => c.exchange ?? [c]).flatMap((t) => (t.how ? [[`${t.speaker}::${t.line.trim()}`, t.how] as const] : [])))
  const label = <T extends QuoteTurn>(t: T): T => {
    const how = t.how ?? known.get(`${t.speaker}::${t.line.trim()}`)
    return how ? { ...t, how } : t
  }
  if (!known.size) return q
  if (!q.exchange?.length) return label(q)
  const exchange = q.exchange.map(label)
  return { ...q, exchange, line: flattenExchange(exchange) }
}

/** One the user has decided on, joined, or made of other lines, stays as they saw it. */
export const isDecided = (q: Quote): boolean => !!(q.choice || q.was || q.pieces)

/** A quote as it is, and all it was made from. */
const everShown = (q: Quote): Quote[] => [q, ...[...(q.was ? [q.was] : []), ...(q.pieces ?? [])].flatMap(everShown)]

/** Append only the entries that don't overlap what's already accumulated.
 *
 *  One exception to "first one wins": an incoming entry that quotes every
 *  line of each entry it overlaps, and more besides, replaces them. That is
 *  the same moment captured more completely, which is what happens when a
 *  neighbouring chunk sees the setup or the follow-up that this chunk's
 *  boundary cut off, or when a lone line turns out to be the payoff of an
 *  exchange. Keeping the first, shorter copy would keep the cut-off one.
 *  Anything short of a strict superset still loses to what is already there,
 *  so a merge never drops a quoted line. */
export function appendNovelQuotes(existing: Quote[], incoming: Quote[]): Quote[] {
  let out = [...existing]
  for (const q of incoming) {
    const overlapped = out.filter((e) => everShown(e).some((one) => sameMoment(one, q)))
    if (overlapped.length === 0) {
      out.push(q)
      continue
    }
    const incomingSpoken = new Set(spokenKeys(q))
    const covered = overlapped.flatMap(spokenKeys)
    const supersedes =
      !overlapped.some(isDecided) &&
      covered.every((k) => incomingSpoken.has(k)) && incomingSpoken.size > new Set(covered).size
    const at = out.indexOf(overlapped[0])
    if (!supersedes) {
      out = out.map((e) => (overlapped.includes(e) ? labelledFrom(e, [q]) : e))
      continue
    }
    out = out.filter((e) => !overlapped.includes(e))
    out.splice(at, 0, labelledFrom(q, overlapped))
  }
  return out
}

/** `picked` with those of `saved` that it doesn't hold whole, and without its own
 *  that they do. Two that share some lines both stay: `quotesInTableOrder` knows
 *  where those were said, and joins them. */
export function withSavedQuotes(saved: Quote[], picked: Quote[]): Quote[] {
  const holds = (a: Quote, b: Quote) => {
    const has = new Set(spokenKeys(a))
    return spokenKeys(b).every((k) => has.has(k))
  }
  const added = picked.filter((q) => !saved.some((s) => holds(s, q)))
  return [...saved.filter((s) => !added.some((q) => holds(q, s))), ...added]
}

/** Lines to show, as one run of text. */
export const shownText = (lines: ShownLine[]): string => withGaps(lines, ({ who, words }) => `${who}: ${words}`, LEFT_OUT).join(' / ')

/** Flat text form — clipboard copy and the Reforge before/after diff. */
export function quoteToPlainText(q: Quote): string {
  const body = shownText(shownQuote(q))
  return q.context ? `(${q.context}) ${body}` : body
}
