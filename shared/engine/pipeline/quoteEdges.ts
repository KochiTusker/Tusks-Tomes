// Quotes that start and end on whole sentences.
//
// A recording is written down in very short lines, so one sentence usually runs
// over two or three of them, and the model often picks only the middle one. The
// rest of the sentence is in the transcript, so it is brought back from there,
// without asking the model and without a word that was not said.
//
// Only the same person's own sentence is completed. What others said in between
// stays out: the model is told to leave out crosstalk, and more of it is not
// what a reader wants. Where that is more than a few lines, "…" says so. A part of one line is left alone too, as that cut was
// made on purpose ("run while you can." out of "I say, run while you can."). So
// are the words of a character the DM voices: what is around them may be
// narration.

import { neverShown } from '../../lib/neverShown.js'
import { countWords, isTaggedAs, leavesOut, type readSource, wordsOf, type Gap, type Place, type SourceLine } from './momentLines.js'
import { MAX_EXCHANGE_TURNS, exchangeSpeakers, flattenExchange } from './quotes.js'
import type { Quote, QuoteTurn } from './types.js'

/** The last or first sentence of a line: all a neighbour's sentence can take. */
type Piece = { turn: QuoteTurn; from: number; to: number; added?: true }

const ENDS_RE = /[.!?…—–-]["'”’)\]]*$/
/** Between two sentences of one line. */
const BETWEEN_RE = /(?<!\b(?:Mr|Mrs|Ms|Dr|St)\.)(?<=[.!?…]["'”’)\]]*)\s+(?=["'“‘(]?[\p{Lu}\p{N}])/u
/** What follows is spoken aloud, where this was narrated. */
const SAYS_RE = /\b(?:say|says|said|ask|asks|asked|shout|shouts|shouted|whisper|whispers|whispered|goes|like),?$/i
/** Words blanked by the captioner: the model may have known them, the code can't. */
const BLANKED_RE = /\*{2,}|\[|\bbleep\b/i

/** A sentence longer than this on one side is a ramble, or captions that lost
 *  their full stops: better the piece that was picked. */
const MOST_WORDS = 40
/** How many lines of others may sit inside one sentence that reads as if they
 *  weren't there. */
const MOST_BETWEEN = 3
/** And how many with "…" in their place, where the sentence plainly goes on. */
const MOST_LEFT_OUT = 8
/** How people start on something new, once somebody else has spoken. */
const STARTS_AGAIN_RE = /^(?:but|so|well|yeah|yes|yep|no|nah|oh|ok|okay|right|wait|um|uh)\b/u
/** After longer than that, these no longer have to carry on the old sentence. */
const MAY_START_AGAIN_RE = /^(?:and|then|or|because)\b/u

/** Whether the sentence `a` ends on goes on in `b`, the same person's next line. */
function runsOn(a: SourceLine, b: SourceLine, between: number): boolean {
  if (ENDS_RE.test(a.text) || SAYS_RE.test(a.text)) return false
  if (between === 0) return /^(?:\p{Ll}|I\b)/u.test(b.text)
  if (between > MOST_LEFT_OUT || !/^\p{Ll}/u.test(b.text) || STARTS_AGAIN_RE.test(b.text)) return false
  return between <= MOST_BETWEEN || !MAY_START_AGAIN_RE.test(b.text)
}

/** How many words are enough to know a place by. */
const ANCHOR = 4

/** Where a turn starts and ends in the source; either may not be known. */
type Edges = { start?: Place; end?: Place }

/** The start and end of a turn the model tidied somewhere inside ("the the
 *  goose"), each told by its own few words, when those were said only once. */
function edgesOf(turn: QuoteTurn, placesOf: (turn: QuoteTurn) => Place[]): Edges {
  const once = (line: string): Place | undefined => {
    const places = countWords(line) >= ANCHOR ? placesOf({ ...turn, line }) : []
    return places.length === 1 ? places[0] : undefined
  }
  const whole = once(turn.line)
  if (whole) return { start: whole, end: whole }
  const words = turn.line.trim().split(/\s+/)
  return { start: once(words.slice(0, ANCHOR).join(' ')), end: once(words.slice(-ANCHOR).join(' ')) }
}

/** Whether most of `text` is in `turn` already, however it was tidied, or most of
 *  the turn in `text`. */
function saidIn(text: string, turn: QuoteTurn): boolean {
  const [a, b] = [wordsOf(text), wordsOf(turn.line)]
  const mostly = (some: string[], all: string[]) => some.filter((w) => all.includes(w)).length * 2 > some.length
  return mostly(a, b) || mostly(b, a)
}

/** Completes the sentences of a quote. `found` is where each of its turns is,
 *  or null when that can't be told of them all: then only what comes straight
 *  before or after a turn is added, as its place among the others is certain.
 *  Nothing is added that another quote has: `taken` is where those were said, and
 *  `unplaced` their lines whose place can't be told. */
export function wholeSentences({ placesOf, lines: read }: ReturnType<typeof readSource>): (quote: Quote, found: Place[] | null, taken: readonly Place[], unplaced: readonly QuoteTurn[]) => Quote {
  const lines = read()
  // Captions without full stops never say where a sentence ends, and prose
  // names nobody.
  const stops = lines.filter((l) => ENDS_RE.test(l.text)).length
  if (stops * 2 < lines.length || lines.every((l) => l.speech.name === '')) return (quote) => quote
  const order = new Map(lines.map((l, i) => [l, i]))
  const own = new Map<Place['speech'], SourceLine[]>()
  for (const l of lines) own.set(l.speech, [...(own.get(l.speech) ?? []), l])

  /** The rest of the sentence `line` is part of, on one side, nearest first, and
   *  what is left out on the way to it. */
  function rest(line: SourceLine, step: 1 | -1, most: number): Array<Omit<Piece, 'turn'> & { text: string; gap?: Gap }> {
    const mine = own.get(line.speech) ?? []
    const out: ReturnType<typeof rest> = []
    let words = 0
    for (let i = mine.indexOf(line); mine[i + step]; i += step) {
      const [a, b] = step > 0 ? [mine[i], mine[i + 1]] : [mine[i - 1], mine[i]]
      const between = order.get(b)! - order.get(a)! - 1
      if (!runsOn(a, b, between)) return out
      // Half of what is missing is no whole sentence either.
      if (between > most) return []
      const next = mine[i + step]
      const sentences = next.text.split(BETWEEN_RE)
      const text = step > 0 ? sentences[0] : sentences[sentences.length - 1]
      const count = countWords(text)
      words += count
      if (!count || words > MOST_WORDS || BLANKED_RE.test(text)) return []
      const gap = between > MOST_BETWEEN && { gap: { from: a.to, to: b.from } }
      out.push({ text, ...(step > 0 ? { from: next.from, to: next.from + count - 1 } : { from: next.to - count + 1, to: next.to }), ...gap })
      if (sentences.length > 1) return out
    }
    return out
  }

  return (quote, found, taken, unplaced) => {
    const turns = quote.exchange?.length ? quote.exchange : [{ speaker: quote.speaker, line: quote.line, ...(quote.how && { how: quote.how }) }]
    // Completed already, when its scene was put together.
    if (turns.some((t) => t.gap)) return quote
    const gaps: Gap[] = []
    const edges = turns.map((turn, i): Edges => (found ? { start: found[i], end: found[i] } : edgesOf(turn, placesOf)))
    const got: Array<{ from: number; to: number }> = []
    const has = (x: { from: number; to: number }) =>
      [...taken, ...got].some((p) => p.from <= x.to && x.from <= p.to) ||
      edges.some(({ start, end }) => (start && end ? start.from <= x.to && x.from <= end.to : [start, end].some((p) => p && p.from <= x.to && x.from <= p.to)))
    const pieces = turns.flatMap((turn, i): Piece[] => {
      const { start, end } = edges[i]
      const added = (step: 1 | -1): Piece[] => {
        const place = step < 0 ? start : end
        const line = place && isTaggedAs(turn.speaker, place.speech) && own.get(place.speech)?.find((l) => (step < 0 ? l.from === place.from : l.to === place.to))
        const missing = line ? rest(line, step, found ? MOST_LEFT_OUT : 0) : []
        // Another turn has it already.
        const known = missing.findIndex((m) => has(m) || unplaced.some((t) => saidIn(m.text, t)) || (!found && turns.some((t, j) => j !== i && saidIn(m.text, t))))
        return (known < 0 ? missing : missing.slice(0, known)).map(({ text, gap, ...at }) => {
          if (gap) gaps.push(gap)
          got.push(at)
          return { turn: { ...turn, line: text }, ...at, added: true }
        })
      }
      return [...added(-1).reverse(), { turn, from: start?.from ?? 0, to: end?.to ?? 0 }, ...added(1)]
    })
    if (pieces.length === turns.length) return quote
    if (found) pieces.sort((a, b) => a.from - b.from)
    const joined: Piece[] = []
    for (const piece of pieces) {
      const last = joined[joined.length - 1]
      const gap = last && leavesOut(gaps, last.to, piece.from)
      const oneSentence = last && !gap && (last.added || piece.added) && last.turn.speaker === piece.turn.speaker && last.turn.how === piece.turn.how && !ENDS_RE.test(last.turn.line)
      if (oneSentence) joined[joined.length - 1] = { ...piece, from: last.from, turn: { ...last.turn, line: `${last.turn.line} ${piece.turn.line}` } }
      else joined.push(gap ? { ...piece, turn: { ...piece.turn, gap } } : piece)
    }
    const exchange = joined.map((p) => p.turn)
    if (exchange.length > Math.max(MAX_EXCHANGE_TURNS, turns.length) || neverShown(flattenExchange(exchange))) return quote
    // The numbers of a short form count the old lines.
    const { short, how: _how, exchange: _exchange, ...about } = quote
    if (exchange.length === 1) return { ...about, ...exchange[0] }
    return { ...about, speaker: exchangeSpeakers(exchange), line: flattenExchange(exchange), exchange, ...(short && exchange.length === turns.length && { short }) }
  }
}
