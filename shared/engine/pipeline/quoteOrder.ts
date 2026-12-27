// The quotes of a session in the order they were said, with the pieces of one
// moment put back together.
//
// The model picks quotes part by part and often gives one back-and-forth in
// several entries: a line, its answer, then the whole of it again. Looking
// each line up in the transcript shows which entries touch, so they can be
// joined without asking the model and without losing a word.

import type { Quote, QuoteTurn } from './types.js'
import { MAX_GAP_WORDS, follows, leavesOut, readSource, type Gap, type Place } from './momentLines.js'
import { readShort } from './mainQuotes.js'
import { wholeSentences } from './quoteEdges.js'
import { MAX_EXCHANGE_TURNS, exchangeSpeakers, flattenExchange, isDecided, turnsOf } from './quotes.js'

type PlacedTurn = QuoteTurn & { place: Place }
type Entry = {
  quote: Quote
  /** Its lines where they were said; null when that can't be told for sure. */
  turns: PlacedTurn[] | null
  at: number
}

/** The one place the whole entry fits, or null when any line of it could be
 *  another: "No." is said all evening. */
function locate(turns: QuoteTurn[], { placesOf, isMurmur }: ReturnType<typeof readSource>, places = turns.map(placesOf)): PlacedTurn[] | null {
  const chain: Place[] = []
  for (const [i, all] of places.entries()) {
    const before = chain[i - 1]
    // "Hmm." has no words to find: it is between those around it.
    const at = before && (before.to + Math.floor(before.to) + 1) / 2
    const fits = before && isMurmur(turns[i]) ? [{ speech: before.speech, from: at, to: at }] : i ? all.filter((place) => follows(place, before)) : all
    if (fits.length !== 1) return null
    chain.push(fits[0])
  }
  return turns.map((turn, i) => ({ ...turn, place: chain[i] }))
}

/** From this many turns on, an exchange is a bit of its own. */
const WHOLE_BIT = 3
/** How many turns are taken: lines one person says in a row are one. */
const taken = (turns: PlacedTurn[]) => turns.filter((t, i) => !i || !isOnePerson([turns[i - 1].speaker, t.speaker])).length

const overlap = (a: Place, b: Place) => a.from <= b.to && b.from <= a.to
/** Whether `a` has every word of `b`, from the same person. One who was
 *  interrupted spans the interruption without saying it, and where the source
 *  names nobody only the entries say who spoke. */
const holds = (a: PlacedTurn, b: PlacedTurn) =>
  a.place.speech === b.place.speech &&
  (a.place.speech.name !== '' || a.speaker === b.speaker) &&
  a.place.from <= b.place.from &&
  b.place.to <= a.place.to

/** Whether other entries give this line in pieces, some narrated and some
 *  spoken ("I lean in and say, / run"), with none of its words missing. */
function toldApart(whole: PlacedTurn, all: PlacedTurn[]): boolean {
  const pieces = all.filter((x) => holds(whole, x) && !holds(x, whole))
  if (new Set(pieces.map((p) => p.how)).size < 2) return false
  let next = whole.place.from
  for (const { place } of pieces.sort((x, y) => x.place.from - y.place.from)) {
    if (place.from > next) return false
    next = Math.max(next, place.to + 1)
  }
  return next > whole.place.to
}

/** Both entries' words that are left out, from and to the words around them. */
const gapsOf = (turns: PlacedTurn[]) => turns.flatMap((t, i) => (t.gap && i ? [{ from: turns[i - 1].place.to, to: t.place.from }] : []))

/** `turns` in order, marked where something between them is in one of `gaps`. */
function marked(turns: PlacedTurn[], gaps: Gap[]): PlacedTurn[] {
  return turns.map(({ gap: _, ...turn }, i) => {
    return i && leavesOut(gaps, turns[i - 1].place.to, turn.place.from) ? { ...turn, gap: true as const } : turn
  })
}

/** Both entries' lines in order, each once, or null when they don't touch or
 *  can't be joined without cutting a line. Two that only stand side by side
 *  are one moment when they are of one `kind` and one of them is no more than a
 *  line and its answer. Two longer ones were picked as two: joined, the second
 *  joke would be lost in the first. The last sort can still call them one scene. */
function union(a: PlacedTurn[], b: PlacedTurn[], sameKind: boolean): PlacedTurn[] | null {
  const [first, last] = [a[0].place, a[a.length - 1].place]
  const shares = a.some((x) => b.some((y) => overlap(x.place, y.place)))
  const adjoins =
    sameKind && Math.min(taken(a), taken(b)) < WHOLE_BIT && (b[0].place.from === last.to + 1 || first.from === b[b.length - 1].place.to + 1)
  if (!shares && !adjoins) return null
  const both = [...a, ...b]
  const all = both.filter((x) => !toldApart(x, both))
  // Of two copies of a line, the one that says how it was said stays.
  const replaces = (y: PlacedTurn, j: number, x: PlacedTurn, i: number) =>
    i !== j && holds(y, x) && (!holds(x, y) || (!x.how === !y.how ? j < i : !x.how))
  const kept = all.filter((x, i) => !all.some((y, j) => replaces(y, j, x, i)))
  // A longer copy that calls narration speech, or the reverse, can't take its place.
  if (all.some((x) => kept.some((y) => holds(y, x) && !holds(x, y) && x.how !== y.how))) return null
  if (kept.some((x, i) => kept.some((y, j) => j > i && overlap(x.place, y.place)))) return null
  if (kept.length > Math.max(MAX_EXCHANGE_TURNS, a.length, b.length)) return null
  return marked(kept.sort((x, y) => x.place.from - y.place.from), [...gapsOf(a), ...gapsOf(b)])
}

/** One person can be tagged with and without the player's name. Two different
 *  names in brackets, or nothing before them, are not one person for sure. */
function isOnePerson(speakers: string[]): boolean {
  const all = [...new Set(speakers)]
  const names = new Set(all.map((s) => s.replace(/\s*\(.*$/, '')))
  return all.length === 1 || (names.size === 1 && !names.has('') && all.filter((s) => s.includes('(')).length === 1)
}

function join(a: Entry, b: Entry): Entry | null {
  if (isDecided(a.quote) || isDecided(b.quote)) return null
  const turns = a.turns && b.turns && union(a.turns, b.turns, a.quote.kind === b.quote.kind)
  return turns && asOne(a, b, turns)
}

/** The entry `turns` make, with what `a` and `b` said about theirs. */
function asOne(a: Entry, b: Entry, turns: PlacedTurn[]): Entry {
  // The fuller entry says what the moment was.
  const [main, other] = turnsOf(b.quote).length > turnsOf(a.quote).length ? [b.quote, a.quote] : [a.quote, b.quote]
  const onePerson = isOnePerson(turns.map((t) => t.speaker))
  const said = turns.map(({ speaker, line, how, gap }): QuoteTurn => ({ speaker: onePerson ? turns[0].speaker : speaker, line, ...(how && { how }), ...(gap && { gap }) }))
  const context = main.context || other.context
  const rank = Math.min(main.rank ?? Infinity, other.rank ?? Infinity)
  // What they narrated and what they said stay two lines, and so do the sides of a gap.
  const lone = onePerson && said.every((t) => !t.gap) && new Set(said.map((t) => t.how)).size === 1
  const quote: Quote = {
    speaker: lone ? said[0].speaker : exchangeSpeakers(said),
    line: lone ? said.map((t) => t.line).join(' ') : flattenExchange(said),
    ...(main.kind && { kind: main.kind }),
    ...(lone ? said[0].how && { how: said[0].how } : { exchange: said }),
    ...(context && { context }),
    ...((main.joke ?? other.joke) && { joke: main.joke ?? other.joke }),
    ...(Number.isFinite(rank) && { rank }),
    // Joined to one of the main set, it belongs there too.
    ...(main.more && other.more && { more: true as const }),
  }
  return { quote, turns, at: turns[0].place.from }
}

/** One scene in pieces: `b` after `a` with something else between, or null when
 *  that is too much, or they are too long together. */
function acrossGap(a: Entry, b: Entry): Entry | null {
  if (!a.turns || !b.turns || a.quote.joke !== b.quote.joke) return null
  const [last, next] = [a.turns[a.turns.length - 1].place, b.turns[0].place]
  if (next.from <= last.to || next.from - last.to > MAX_GAP_WORDS || a.turns.length + b.turns.length > MAX_EXCHANGE_TURNS) return null
  const turns = marked([...a.turns, ...b.turns], [...gapsOf(a.turns), ...gapsOf(b.turns), { from: last.to, to: next.from }])
  const both = asOne(a, b, turns)
  // The setting is read before the first line, so it is the first piece's.
  const joined = { ...both, quote: { ...both.quote, ...(a.quote.context && { context: a.quote.context }) } }
  const short = readShort([a.quote.short?.[0] ?? 1, a.turns.length + (b.quote.short?.[1] ?? b.turns.length)], turns.length)
  return short && joined.quote.exchange ? { ...joined, quote: { ...joined.quote, short } } : joined
}

/** `quotes` with those of each scene made one, where they are close enough. */
export function scenesAsOne(quotes: Quote[], scenes: readonly Quote[][], source: string): Quote[] {
  if (!scenes.length) return quotes
  const read = readSource(source)
  const whole = new Map<Quote, Quote | null>()
  for (const scene of scenes) {
    let open: { first: Quote; entry: Entry } | null = null
    for (const quote of quotes.filter((q) => scene.includes(q) && !whole.has(q))) {
      const said = turnsOf(quote)
      const turns = locate(said, read)
      const entry: Entry = { quote, turns, at: turns?.[0].place.from ?? 0 }
      const both: Entry | null = open && acrossGap(open.entry, entry)
      if (open && both) {
        whole.set(quote, null).set(open.first, both.quote)
        open = { first: open.first, entry: both }
      } else open = { first: quote, entry }
    }
  }
  return quotes.flatMap((q) => (whole.has(q) ? (whole.get(q) ?? []) : [q]))
}

/** `entries` in the order they were said, those that touch joined. */
function inOrder(entries: Entry[]): Entry[] {
  const out: Entry[] = []
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    // An entry can touch more than one already there, and join them.
    let joined = entry
    for (let i = out.length - 1; i >= 0; i--) {
      const both = join(out[i], joined)
      if (!both) continue
      joined = both
      out.splice(i, 1)
    }
    const after = out.findIndex((e) => e.at > joined.at)
    out.splice(after < 0 ? out.length : after, 0, joined)
  }
  return out
}

/** `quotes` in the order `source` has them, touching entries joined, each on
 *  whole sentences. One whose place can't be told stays after the entry it came
 *  after. */
export function quotesInTableOrder(quotes: Quote[], source: string): Quote[] {
  const read = readSource(source)
  const { placesOf } = read
  let at = -1
  const entries = inOrder(
    quotes.map((quote): Entry => {
      const said = turnsOf(quote)
      const places = said.map(placesOf)
      // Where it began is enough to put it in order, not to join it.
      if (places[0].length === 1) at = places[0][0].from
      return { quote, turns: locate(said, read, places), at }
    }),
  )
  // Joined first: a sentence completed over an answer that cut into it would no
  // longer touch the entry that has the answer.
  const complete = wholeSentences(read)
  for (const [i, entry] of entries.entries()) {
    if (isDecided(entry.quote)) continue
    const said = turnsOf(entry.quote)
    const found = locate(said, read)
    const others = entries.filter((e) => e !== entry)
    const quote = complete(
      entry.quote,
      found && found.map((t) => t.place),
      others.flatMap((e) => (e.turns ?? []).map((t) => t.place)),
      others.flatMap((e) => (e.turns ? [] : turnsOf(e.quote))),
    )
    if (quote === entry.quote) continue
    const whole = turnsOf(quote)
    const turns = locate(whole, read)
    entries[i] = { quote, turns, at: turns?.[0].place.from ?? entry.at }
  }
  return inOrder(entries).map((e) => e.quote)
}
