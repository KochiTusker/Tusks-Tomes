// A quote beside the transcript it came from, to change which lines are in it.
//
// The AI can start a quote a line late or end it a line early, and speech
// turned into text gets words wrong. Here the user sees the lines around a
// quote, takes some in or out, and puts words right. A line can only come from
// the transcript, under the name it has there; where the user changed its
// words, what the transcript says is kept beside them (`said`).

import { follows, readSource, wordsOf, type Place, type SourceLine } from './momentLines.js'
import { turnsOf } from './quotes.js'
import type { Quote, QuoteTurn } from './types.js'

export type LineRow = {
  /** What the quote has of this line, or would have. */
  turns: QuoteTurn[]
  isIn: boolean
  /** The whole line, where the quote has only a part of it. */
  whole?: string
  speaker: string
}

export type QuoteRows = {
  rows: LineRow[]
  /** The first and last row the quote has now. */
  first: number
  last: number
  /** Whether the lines around it are known: a short line said more than once
   *  can't be placed, nor any without a transcript. */
  isPlaced: boolean
}

/** A line written down in quote marks gets its own when it is shown. */
const WHOLE_IN_MARKS_RE = /^["“]([^"“”]*)["”]$/
const textOf = (line: SourceLine) => line.text.replace(WHOLE_IN_MARKS_RE, '$1')

/** What a transcript without names says about who spoke. */
const NOBODY = 'Someone'

const asFound = (turn: QuoteTurn): QuoteTurn => (turn.said ? { ...turn, line: turn.said } : turn)

/** Where the lines can have been said, each after the one before. A line that
 *  can't be found (an AI may tidy one) has no place; most of them must. */
function chainsOf(turns: readonly QuoteTurn[], placesOf: (turn: QuoteTurn) => Place[]): (Place | null)[][] {
  const places = turns.map((t) => placesOf(asFound(t)))
  const start = places.findIndex((p) => p.length)
  if (start < 0 || places.filter((p) => p.length).length * 2 <= turns.length) return []
  return places[start].flatMap((first) => {
    let previous = first
    const chain = places.map((all, i) => {
      if (i <= start) return i === start ? first : null
      const next = all.filter((p) => follows(p, previous)).sort((a, b) => a.from - b.from)[0]
      if (next) previous = next
      return next ?? null
    })
    return places.every((all, i) => !all.length || chain[i]) ? [chain] : []
  })
}

/** Quotes with no more words than this between them, about a minute and a half
 *  of talk, are taken for one encounter. It is only offered to the user. */
const ONE_ENCOUNTER = 200

const startOf = (chain: (Place | null)[]) => chain.find((p) => p)!.from
const endOf = (chain: (Place | null)[]) => Math.max(...chain.map((p) => p?.to ?? 0))

/** Reads a transcript once, for every quote changed in one sitting. */
export function quoteLines(source: string | null | undefined): {
  rowsOf: (quotes: readonly Quote[], index: number) => QuoteRows
  /** Whether the quote after it is from the same encounter. */
  isNextNear: (quotes: readonly Quote[], index: number) => boolean
  /** The lines of a quote and of the one after it, no word twice. What was
   *  said between them stays out, with a mark where it was. */
  linesWithNext: (quotes: readonly Quote[], index: number) => QuoteTurn[]
} {
  const read = source?.trim() ? readSource(source) : null
  const known = new Map<string, (Place | null)[][]>()
  const chains = (q: Quote) => {
    const key = JSON.stringify(turnsOf(q))
    const found = known.get(key) ?? (read ? chainsOf(turnsOf(q), read.placesOf) : [])
    known.set(key, found)
    return found
  }

  /** Said more than once, it is the one between the quotes around it, where both
   *  are known and in order: a quote with no place of its own stands after
   *  whatever came before it, so one side alone says nothing. */
  function placeOf(quotes: readonly Quote[], index: number): (Place | null)[] | null {
    const all = chains(quotes[index])
    if (all.length < 2) return all[0] ?? null
    const sure = (list: readonly Quote[]) => list.map(chains).find((c) => c.length === 1)?.[0]
    const before = sure(quotes.slice(0, index).reverse())
    const after = sure(quotes.slice(index + 1))
    if (!before || !after) return null
    const fits = all.filter((c) => startOf(c) >= startOf(before) && startOf(c) <= startOf(after))
    return fits.length === 1 ? fits[0] : null
  }

  function rowsOf(quotes: readonly Quote[], index: number): QuoteRows {
    const turns = turnsOf(quotes[index])
    const chain = placeOf(quotes, index)
    if (!read || !chain) return { rows: turns.map((turn) => ({ turns: [turn], isIn: true, speaker: turn.speaker })), first: 0, last: turns.length - 1, isPlaced: false }
    return placedRows(read.lines(), turns, chain)
  }

  return {
    rowsOf,
    isNextNear: (quotes, index) => {
      const [a, b] = [index, index + 1].map((i) => (quotes[i] ? placeOf(quotes, i) : null))
      return !!a && !!b && startOf(a) <= startOf(b) && startOf(b) - endOf(a) <= ONE_ENCOUNTER
    },
    linesWithNext: (quotes, index) => {
      const [a, b] = ([0, 1] as const).map((which) => {
        const chain = placeOf(quotes, index + which)
        return chain && spokenIn(turnsOf(quotes[index + which]), chain, which)
      })
      return a && b ? merged(a, b) : [...turnsOf(quotes[index]), ...turnsOf(quotes[index + 1])]
    },
  }
}

function placedRows(lines: readonly SourceLine[], turns: readonly QuoteTurn[], chain: readonly (Place | null)[]): QuoteRows {
  // Each of the quote's lines stands on the transcript line it starts in.
  const own = new Map<number, { turns: QuoteTurn[]; words: number; runsOn: boolean }>()
  /** Further lines of one that runs over several. */
  const taken = new Set<number>()
  let at = lines.findIndex((l) => l.to >= startOf([...chain]))
  turns.forEach((turn, i) => {
    const place = chain[i]
    const covered = place ? lines.flatMap((l, n) => (l.speech === place.speech && l.from <= place.to && place.from <= l.to ? [n] : [])) : []
    if (covered.length) at = covered[0]
    covered.slice(1).forEach((n) => taken.add(n))
    const row = own.get(at) ?? { turns: [], words: 0, runsOn: false }
    own.set(at, { turns: [...row.turns, turn], words: row.words + wordsOf(asFound(turn).line).length, runsOn: row.runsOn || covered.length > 1 })
  })
  const rows = lines.flatMap((l, n): (LineRow & { n: number })[] => {
    const mine = own.get(n)
    if (!mine) return taken.has(n) ? [] : [{ n, turns: [{ speaker: l.speech.name || NOBODY, line: textOf(l) }], isIn: false, speaker: l.speech.name || NOBODY }]
    const isPart = !mine.runsOn && mine.words < l.to - l.from + 1
    return [{ n, turns: mine.turns, isIn: true, speaker: mine.turns[0].speaker, ...(isPart && { whole: textOf(l) }) }]
  })
  const within = rows.flatMap((r, i) => (r.isIn ? [i] : []))
  return { rows: rows.map(({ n: _, ...row }) => row), first: within[0], last: within[within.length - 1], isPlaced: true }
}

type Spoken = {
  turn: QuoteTurn
  place: Place
  isFound: boolean
  /** Which line it is of each of the two quotes, and whether that one leaves
   *  something out before it. */
  of: [Own?, Own?]
}
type Own = { at: number; gap: boolean }

/** The lines of one quote with their places. One without any stands right after
 *  the line before it, or before the first that has one. */
function spokenIn(turns: readonly QuoteTurn[], chain: readonly (Place | null)[], which: 0 | 1): Spoken[] {
  const first = chain.find((p) => p)!
  let last = { ...first, to: first.from }
  return turns.map((turn, i) => {
    const found = chain[i]
    const place = found ?? { ...last, from: last.to }
    last = place
    const own = { at: i, gap: !!turn.gap }
    return { turn, place, isFound: !!found, of: which ? [undefined, own] : [own] }
  })
}

/** `line` in two, after its first `n` words. */
function cutAfter(line: string, n: number): [string, string] {
  const words = line.split(/\s+/)
  let at = 0
  while (n > 0 && at < words.length) n -= wordsOf(words[at++]).length
  return [words.slice(0, at).join(' '), words.slice(at).join(' ')]
}

/** How many words their speaker said from `from` to `to`, where others may
 *  have cut in. */
const saidBetween = ({ speech }: Place, from: number, to: number) => speech.at.filter((at) => at >= from && at <= to).length

/** `whole` with a correction the user made in the part of it another quote has. */
function withFixOf(part: Spoken, whole: Spoken): QuoteTurn {
  const { said, line } = part.turn
  if (!said || whole.turn.said) return whole.turn
  const [before, rest] = cutAfter(whole.turn.line, saidBetween(whole.place, whole.place.from, part.place.from - 1))
  return rest.includes(said) ? { ...whole.turn, line: [before, rest.replace(said, () => line)].filter(Boolean).join(' '), said: whole.turn.line } : whole.turn
}

const inOrder = (x: Spoken, y: Spoken) => x.place.from - y.place.from || (x.isFound && y.isFound ? y.place.to - x.place.to : 0)

/** Two quotes' lines in the order they were said, no word twice. */
function merged(a: readonly Spoken[], b: readonly Spoken[]): QuoteTurn[] {
  const out: Spoken[] = []
  let waiting = [...a, ...b].sort(inOrder)
  // A "Hmm." has no place of its own, so where the two quotes meet or overlap,
  // the same one in both is taken for one.
  const starts = Math.max(a[0].place.from, b[0].place.from) - 1
  const ends = Math.min(...[a, b].map((of) => Math.max(...of.map((x) => x.place.to)))) + 1
  const isSame = (x: Spoken, y: Spoken) =>
    !x.isFound && !y.isFound && x.place.from >= starts && y.place.from <= ends && x.turn.speaker === y.turn.speaker && x.turn.line === y.turn.line && ([0, 1] as const).every((q) => !x.of[q] || !y.of[q])
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const { place, isFound, turn } = next
    const at = out.findIndex((x) => x.isFound && isFound && x.place.speech === place.speech && x.place.to >= place.from)
    const before = out[at]
    const twin = out.findIndex((x) => isSame(x, next))
    // The quote that has more of what came before knows better where it goes.
    if (twin >= 0) {
      const [other] = out.splice(twin, 1)
      out.push({ ...next, of: [other.of[0] ?? next.of[0], other.of[1] ?? next.of[1]] })
    } else if (!before) out.push(next)
    else if (before.place.to >= place.to) out[at] = { ...before, turn: withFixOf(next, before), of: [before.of[0] ?? next.of[0], before.of[1] ?? next.of[1]] }
    else if (!turn.said) {
      // The rest of it may come after something said in between, so neither
      // quote knows any more what is missing there.
      const [, line] = cutAfter(turn.line, saidBetween(place, place.from, before.place.to))
      const from = place.speech.at.find((word) => word > before.place.to)!
      waiting = [{ ...next, turn: { ...turn, line }, place: { ...place, from } }, ...waiting].map((x) => (x.place.from <= place.to ? { ...x, of: [] as Spoken['of'] } : x)).sort(inOrder)
    } else {
      // A corrected line stays whole, so the one before it gives way. Where
      // both were corrected, both stay as the user left them.
      if (!before.turn.said) {
        const [line] = cutAfter(before.turn.line, saidBetween(place, before.place.from, place.from - 1))
        const to = place.speech.at.filter((word) => word < place.from).at(-1)!
        out[at] = { ...before, turn: { ...before.turn, line }, place: { ...before.place, to } }
      }
      out.push(next)
    }
  }
  let end = 0
  return out.map(({ turn: { gap: _, ...turn }, place, isFound, of }, i) => {
    // Where one quote has both lines, it knows whether something is missing,
    // unless the other has what it left out.
    const own = i ? ([0, 1] as const).flatMap((q) => (of[q] && of[q].at === (out[i - 1].of[q]?.at ?? NaN) + 1 ? [of[q].gap] : [])) : []
    const isApart = i > 0 && place.from > end + 1
    const leaves = own.length ? own.every(Boolean) && (isApart || !isFound) : isApart
    end = Math.max(end, place.to)
    return { ...turn, ...(leaves && { gap: true as const }) }
  })
}

/** `turn` with the words the user typed, and the transcript's beside them. */
export function reworded(turn: QuoteTurn, typed: string): QuoteTurn {
  const { said, ...rest } = turn
  const line = typed.replace(/\s+/g, ' ').trim()
  const was = said ?? turn.line
  return !line ? turn : line === was ? { ...rest, line } : { ...rest, line, said: was }
}

/** The quote's lines as the rows have them, with a mark where one is skipped. */
export function turnsIn({ rows, isPlaced }: Pick<QuoteRows, 'rows' | 'isPlaced'>): QuoteTurn[] {
  const out: QuoteTurn[] = []
  let skipped = false
  for (const row of rows) {
    if (!row.isIn) {
      skipped = out.length > 0
      continue
    }
    row.turns.forEach(({ gap, ...turn }, i) => {
      // Between two of its own rows nothing shows how much was left out before.
      const leaves = i === 0 && skipped ? true : gap && (!isPlaced || i > 0)
      out.push({ ...turn, ...(leaves && out.length && { gap: true as const }) })
    })
    skipped = false
  }
  return out
}
