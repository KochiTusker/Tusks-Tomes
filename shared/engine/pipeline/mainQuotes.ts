// The quotes a reader sees first, and the rest folded under them.
//
// A long evening gives far more quotes than anybody wants to read at once, and
// which ones are funny is a matter of taste. So nothing is thrown away for
// length: the last sort (see extrasCuration.ts) marks every quote outside the
// main set with `more`, gives those inside it their place (`rank`), and can say
// which lines of a long exchange carry the joke (`short`). A joke the table kept coming back to has a name of its own
// (`joke`), and is shown once, under that name. All four are only marks: the saved list itself
// stays in the order things were said. A session without them, saved earlier or
// sorted by an AI whose answer couldn't be read, shows every quote whole.
//
// Once the user has gone through the quotes themselves, only what they decided
// counts (quoteChoices.ts).

import { exchangeSpeakers, flattenExchange } from './quotes.js'
import type { ExtrasOutput, Quote } from './types.js'

/** About an hour of play in a transcript with speaker tags: a real evening of
 *  five hours came to 400,000 characters. */
const HOUR_CHARS = 80_000
const PER_HOUR = 5
export const MOST_MAIN = 25

/** How many quotes the main set of this source may have. A chronicle is far
 *  shorter than what was said, so its length says nothing about the hours. */
export function mainSetSize(source: string, kind: 'transcript' | 'chronicle' = 'transcript'): number {
  if (kind === 'chronicle') return MOST_MAIN
  return Math.min(MOST_MAIN, Math.max(PER_HOUR, Math.round((source.length / HOUR_CHARS) * PER_HOUR)))
}

/** How many of `quotes` the last sort is asked to put first, or none when there
 *  are too few to be worth putting in order. */
export const mainSetOf = (quotes: readonly Quote[], size: number): number | undefined =>
  quotes.length < PER_HOUR ? undefined : Math.min(size, quotes.length)

/** Below this many turns an exchange is always shown whole. */
const LONG_EXCHANGE = 8

/** The first and last turn to show, counted from 1, if they fit the exchange
 *  and leave out more than one line. Less isn't worth a button to show it. And
 *  never more than a third: a joke without its set-up or the reaction to it is
 *  less funny than one that runs on. */
export function readShort(raw: unknown, turns: number): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2 || !raw.every(Number.isInteger)) return null
  const [first, last] = raw as [number, number]
  return first >= 1 && first <= last && last <= turns && turns >= LONG_EXCHANGE && turns - (last - first + 1) >= 2 && (last - first + 1) * 3 >= turns * 2 ? [first, last] : null
}

/** A quote cut to the lines that carry it, where the sort named them. */
export function shortForm(q: Quote): Quote {
  const cut = readShort(q.short, q.exchange?.length ?? 0)
  if (!cut || !q.exchange) return q
  const { exchange: all, short: _, ...rest } = q
  const [{ gap: _gap, ...first }, ...others] = all.slice(cut[0] - 1, cut[1])
  const exchange = [first, ...others]
  if (exchange.length === 1) return { ...rest, ...exchange[0] }
  return { ...rest, speaker: exchangeSpeakers(exchange), line: flattenExchange(exchange), exchange }
}

/** So that a joke is one thing to read, not the whole evening again. */
export const SHOWN_PER_JOKE = 2

/** How many running jokes a main set of this size has room for: their quotes
 *  are part of it, and at least half of it is for everything else. */
export const mostJokes = (size: number): number => Math.floor(size / 5)

export type RunningJoke = {
  name: string
  quotes: Quote[]
  /** How many more quotes of it are among the rest. */
  others: number
}

type WithQuotes = Pick<ExtrasOutput, 'quotes' | 'chosen'>
export type QuoteSets = {
  main: Quote[]
  /** `main` under the headings it has, if any. */
  parts: { name?: string; quotes: Quote[] }[]
  jokes: RunningJoke[]
  more: Quote[]
}

/** The favourites and then the others the user liked, with nothing folded. */
function chosenSets({ quotes }: WithQuotes): QuoteSets {
  const [favourites, likes] = (['favourite', 'like'] as const).map((choice) => quotes.filter((q) => q.choice === choice))
  const main = [...favourites, ...likes]
  const both = favourites.length > 0 && likes.length > 0
  return { main, parts: both ? [{ name: 'Favourites', quotes: favourites }, { name: 'More quotes', quotes: likes }] : [{ quotes: main }], jokes: [], more: [] }
}

/** The main set with every line: the running jokes, what is no part of one, and
 *  the rest, each in the order it was said, so that a scene reads on. */
export function quoteSetsWhole(extras: WithQuotes): QuoteSets {
  if (extras.chosen) return chosenSets(extras)
  const { quotes } = extras
  const shown = quotes.filter((q) => !q.more)
  const more = quotes.filter((q) => q.more)
  const names = [...new Set(shown.flatMap((q) => (q.joke ? [q.joke] : [])))]
  const main = shown.filter((q) => !q.joke)
  return {
    main,
    parts: [{ quotes: main }],
    jokes: names.map((name) => ({ name, quotes: shown.filter((q) => q.joke === name), others: more.filter((q) => q.joke === name).length })),
    more,
  }
}

/** The same, the main set in its short form and the rest whole. */
export function quoteSets(extras: WithQuotes): QuoteSets {
  const { main, parts, jokes, more } = quoteSetsWhole(extras)
  return { main: main.map(shortForm), parts: parts.map((p) => ({ ...p, quotes: p.quotes.map(shortForm) })), jokes: jokes.map((j) => ({ ...j, quotes: j.quotes.map(shortForm) })), more }
}

/** What a reader sees before unfolding anything, as one list. */
export function shownFirst(extras: WithQuotes): Quote[] {
  const { main, jokes } = quoteSets(extras)
  return [...main, ...jokes.flatMap((j) => j.quotes)]
}

/** `q` before any sort. */
export function unmarked({ more: _more, joke: _joke, rank: _rank, short: _short, ...q }: Quote): Quote {
  return q
}

/** How many of a full main set may give up their place to quotes found by the
 *  table's laughs: a laugh is a good reason to show one, not to show only those. */
export const placesForLaughs = (size: number): number => Math.floor(size / 5)

/** `quotes` with `added` in the main set and never more than `size` there. Free
 *  places go first, then those of the `weakest`, which are folded; what still
 *  has no place is folded itself. Where some are folded, the sort chose to stop
 *  where it did, so only `placesForLaughs` may join. Where more than `size` show
 *  already there is no main set, and all of these show too. */
export function withinMainSet(quotes: Quote[], added: ReadonlySet<Quote>, size: number, weakest: readonly Quote[]): Quote[] {
  const shown = quotes.filter((q) => !q.more)
  const finds = shown.filter((q) => added.has(q)).length
  const free = size - (shown.length - finds)
  if (free < 0) return quotes
  // Shown, and given no place by the sort: brought in by an earlier laugh.
  const earlier = shown.filter((q) => !added.has(q) && !q.rank && !q.joke).length
  const wanted = quotes.some((q) => q.more) ? Math.min(finds, Math.max(0, placesForLaughs(size) - earlier)) : finds
  const out = weakest.filter((q) => quotes.includes(q)).slice(0, Math.max(0, wanted - free))
  let places = Math.min(wanted, free + out.length)
  return quotes.map((q) => (out.includes(q) ? { ...unmarked(q), more: true } : added.has(q) && !q.more && places-- <= 0 ? { ...q, more: true } : q))
}
