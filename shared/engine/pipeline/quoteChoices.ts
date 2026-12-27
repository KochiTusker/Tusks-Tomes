// What the user decided about each quote, one by one: a favourite, a good one,
// or one that doesn't belong.
//
// The decision is a mark on the quote (`choice`), so a session half gone
// through keeps its place. `ExtrasOutput.chosen` says the user is through: from
// then on the page and every file go by these marks, and the AI's own (`more`,
// `joke`, `rank`) count for nothing (quoteSets in mainQuotes.ts).
//
// A quote left out stays in the list. It was said, and unlike a removed entry
// (removedEntries.ts) it is no reason to take its lines out of what Campaign
// Wrapped counts: swear words, laughs and running jokes.

import { exchangeSpeakers, flattenExchange } from './quotes.js'
import type { ExtrasOutput, Quote, QuoteChoice, QuoteTurn } from './types.js'

/** A quote by the words it was found with, whatever was decided or changed
 *  about it since. One the user joined goes by the quotes in it. */
export function quoteId(q: Quote): string {
  if (q.pieces) return JSON.stringify(idsWithin(q))
  const { speaker, line, context, kind } = q.was ?? q
  return JSON.stringify([speaker, line, context ?? '', kind ?? ''])
}

/** Every quote that was found and is in this one. */
export const idsWithin = (q: Quote): string[] => (q.pieces ? q.pieces.flatMap(idsWithin) : [quoteId(q)])

const withQuotes = (extras: ExtrasOutput, change: (q: Quote) => Quote): ExtrasOutput => ({ ...extras, quotes: extras.quotes.map(change) })

const opened = ({ choice: _, ...q }: Quote): Quote => q

/** `extras` with one quote decided, or open again without a `choice`. */
export function choose(extras: ExtrasOutput, id: string, choice: QuoteChoice | undefined): ExtrasOutput {
  return withQuotes(extras, (q) => (quoteId(q) !== id ? q : choice ? { ...q, choice } : opened(q)))
}

/** The user is through, and `rest` is left out: the quotes they saw were still
 *  open. One found meanwhile stays open, to be asked about. */
export function finishChoosing(extras: ExtrasOutput, rest: readonly string[] = []): ExtrasOutput {
  const open = new Set(rest)
  return { ...withQuotes(extras, (q) => (q.choice || !idsWithin(q).every((id) => open.has(id)) ? q : { ...q, choice: 'out' })), chosen: true }
}

/** Undoes `finishChoosing`. A quote decided since stays decided, and a session
 *  that was gone through before stays so. `rest` is what `idsWithin` gives, so
 *  it still finds a quote joined or split since. */
export function openAgain(extras: ExtrasOutput, rest: readonly string[], wasChosen = false): ExtrasOutput {
  const open = new Set(rest)
  const { chosen: _, ...again } = withQuotes(extras, (q) => (q.choice === 'out' && idsWithin(q).every((id) => open.has(id)) ? opened(q) : q))
  return wasChosen ? { ...again, chosen: true } : again
}

export type ChoiceCount = Record<QuoteChoice | 'open', number>

export function countChoices(quotes: readonly Quote[]): ChoiceCount {
  const count: ChoiceCount = { favourite: 0, like: 0, out: 0, open: 0 }
  for (const q of quotes) count[q.choice ?? 'open'] += 1
  return count
}

/** What a quote says when it is made of these lines. */
function saying([{ gap: _, ...first }, ...others]: readonly [QuoteTurn, ...QuoteTurn[]]): Pick<Quote, 'speaker' | 'line' | 'how' | 'said' | 'exchange'> {
  const exchange = [first, ...others]
  return exchange.length === 1 ? first : { speaker: exchangeSpeakers(exchange), line: flattenExchange(exchange), exchange }
}

/** What was decided about either holds for both, and the better of the two
 *  wins: joining must not take a favourite out of the files. */
function choiceOf(a: Quote, b: Quote): QuoteChoice | undefined {
  const both = [a.choice, b.choice]
  return (['favourite', 'like'] as const).find((c) => both.includes(c)) ?? (both.every((c) => c === 'out') ? 'out' : undefined)
}

/** Two pieces of one encounter as one quote of these lines. The setting is read
 *  before the first line, so it is the first one's. */
export function asOneQuote(a: Quote, b: Quote, turns: readonly QuoteTurn[]): Quote {
  const [kind, context, joke, choice] = [a.kind ?? b.kind, a.context ?? b.context, a.joke ?? b.joke, choiceOf(a, b)]
  const rank = Math.min(a.rank ?? Infinity, b.rank ?? Infinity)
  return {
    ...saying(turns as [QuoteTurn, ...QuoteTurn[]]),
    ...(kind && { kind }),
    ...(context && { context }),
    ...(joke && { joke }),
    ...(Number.isFinite(rank) && { rank }),
    ...(a.more && b.more && { more: true as const }),
    ...(choice && { choice }),
    pieces: [a, b],
  }
}

/** `extras` with two quotes that stand together as `one`. Nothing changes when
 *  they no longer do. */
export function joinQuotes(extras: ExtrasOutput, one: Quote): ExtrasOutput {
  const [first, next] = (one.pieces ?? []).map(quoteId)
  const at = extras.quotes.findIndex((q, i) => quoteId(q) === first && !!extras.quotes[i + 1] && quoteId(extras.quotes[i + 1]) === next)
  return at < 0 ? extras : { ...extras, quotes: [...extras.quotes.slice(0, at), one, ...extras.quotes.slice(at + 2)] }
}

/** Undoes `joinQuotes`: both as they were, or with what was decided since. */
export function splitQuote(extras: ExtrasOutput, id: string): ExtrasOutput {
  return {
    ...extras,
    quotes: extras.quotes.flatMap((q) => {
      if (!q.pieces || quoteId(q) !== id) return [q]
      const isSame = q.choice === choiceOf(...q.pieces)
      return q.pieces.map((piece) => (isSame ? piece : q.choice ? { ...piece, choice: q.choice } : opened(piece)))
    }),
  }
}

/** `extras` with a quote's lines as they were in `before`. */
export function linesBack(extras: ExtrasOutput, { choice: _, ...before }: Quote): ExtrasOutput {
  return withQuotes(extras, (q) => (quoteId(q) === quoteId(before) ? { ...before, ...(q.choice && { choice: q.choice }) } : q))
}

/** `extras` with a quote made of other lines, or as it was found without any.
 *  What the AI chose to show of it (`short`) was about the old lines. */
export function changeLines(extras: ExtrasOutput, id: string, turns: readonly QuoteTurn[] | null): ExtrasOutput {
  return withQuotes(extras, (q) => {
    if (quoteId(q) !== id) return q
    const { choice, was: _w, ...now } = q
    const { choice: _, ...was } = q.was ?? q
    const decided = choice && { choice }
    if (!turns?.length) return { ...was, ...decided }
    const { exchange: _e, how: _h, said: _s, short: _c, ...about } = now
    return { ...about, ...saying(turns as [QuoteTurn, ...QuoteTurn[]]), was, ...decided }
  })
}

/** What is told of a quote without the user's own workings: for a file, or to
 *  tell whether one has anything new to say. */
export function asTold(q: Quote): Quote {
  const { choice: _, was: _w, said: _s, pieces: _p, ...told } = q
  return { ...told, ...(told.exchange && { exchange: told.exchange.map(({ said: _t, ...turn }) => turn) }) }
}
