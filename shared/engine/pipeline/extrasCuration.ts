// The last step of Phase 4: one look over every extra the chunks produced,
// quotes, jests and gore together, to decide what to keep.
//
// Each chunk is judged on its own, so the lists come back uneven: a moment
// near a boundary is reported twice, a jest describes the same bit as a
// quoted exchange, and a weak pick from a quiet chunk sits beside a great
// one from a busy chunk. A single pass that sees the whole set can drop the
// duplicates and put the weak ones last, which no per-chunk call can.
//
// The same call puts the best quotes first and says which belong to one running
// joke (see mainQuotes.ts). A long evening leaves more good quotes than anybody
// reads at once: what the main set has no room for is kept and folded away. So is
// a quote the model would leave out as weak, since what is funny is a matter of
// taste: only one it names as a copy of another goes.
//
// The model returns only ids, turn numbers and a name for each joke. Nothing it says is
// written into an entry, so curation can drop an entry but never alter a
// quote. Any failure keeps everything: curation may make the lists
// shorter, never make a run lose its extras.

import { tryParseJson } from './jsonExtract.js'
import { keepExchanges, linesBehind } from './momentLines.js'
import { neverShown } from '../../lib/neverShown.js'
import { SHOWN_PER_JOKE, mostJokes, placesForLaughs, readShort } from './mainQuotes.js'
import { flattenExchange } from './quotes.js'
import type { ExtrasOutput, Quote } from './types.js'

/** Below this many entries there is nothing worth a model call. */
export const MIN_ENTRIES_TO_CURATE = 3

type Ids = { quotes: string[]; jests: string[]; gore: string[] }

function idsFor(extras: ExtrasOutput): Ids {
  return {
    quotes: extras.quotes.map((_, i) => `Q${i + 1}`),
    jests: extras.jests.map((_, i) => `J${i + 1}`),
    gore: extras.gore.map((_, i) => `G${i + 1}`),
  }
}

export function countExtras(extras: ExtrasOutput): number {
  return extras.quotes.length + extras.jests.length + extras.gore.length
}

function quoteText(q: Quote, numbered: boolean): string {
  const turns = q.exchange?.length ? q.exchange : [q]
  const body = numbered && turns.length > 1 ? turns.map((t, i) => `${i + 1}. ${flattenExchange([t])}`).join(' / ') : flattenExchange(turns)
  return q.context ? `${body} (context: ${q.context})` : body
}

/** The numbered list the curation prompt reads. `numbered` numbers the turns of
 *  an exchange too, so that a short form can be asked for. */
export function formatExtrasForCuration(extras: ExtrasOutput, numbered = false): string {
  const ids = idsFor(extras)
  const lines: string[] = []
  extras.quotes.forEach((q, i) => {
    const shape = q.exchange?.length ? `exchange of ${q.exchange.length} turns` : 'single line'
    lines.push(`${ids.quotes[i]} [quote, ${q.kind ?? 'funny'}, ${shape}] ${quoteText(q, numbered)}`)
  })
  // The description says what the moment is; that its lines were kept is
  // enough here, without paying to send them again.
  const shape = (entry: string) => {
    const turns = linesBehind(extras, entry).length
    return turns ? `, with its exchange of ${turns} turns` : ''
  }
  extras.jests.forEach((j, i) => lines.push(`${ids.jests[i]} [jest${shape(j)}] ${j}`))
  extras.gore.forEach((g, i) => lines.push(`${ids.gore[i]} [gore${shape(g)}] ${g}`))
  return lines.join('\n')
}

const idList = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw : []).filter((k): k is string => typeof k === 'string').map((k) => k.trim().toUpperCase())

/** The quotes that show the same moment as another one, which is in `kept`. */
function readCopies(raw: unknown, entryIds: string[], kept: readonly string[]): Set<string> {
  const pairs = Object.entries(raw && typeof raw === 'object' ? raw : {}).map(([copy, of]) => [copy, of].flatMap((id) => idList([id])))
  return new Set(pairs.flatMap(([copy, of]) => (entryIds.includes(of) && kept.includes(of) && !kept.includes(copy) ? [copy] : [])))
}

/** Quotes that are one scene in pieces. */
const readScenes = (raw: unknown): string[][] => (Array.isArray(raw) ? raw : []).map(idList).filter((ids) => ids.length > 1)

/** The running jokes, each under a short name. One quote is no running joke, and
 *  a quote belongs to one at most. */
function readJokes(raw: unknown, quoteIds: string[], most: number): Array<{ name: string; ids: string[] }> {
  const taken = new Set<string>()
  const jokes: Array<{ name: string; ids: string[] }> = []
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (jokes.length === most) break
    const { name: given, ids: listed } = (entry ?? {}) as { name?: unknown; ids?: unknown }
    const name = typeof given === 'string' ? given.replace(/[*_~`#[\]<>\s]+/g, ' ').trim() : ''
    const ids = [...new Set(idList(listed))].filter((id) => quoteIds.includes(id) && !taken.has(id))
    if (!name || name.length > 60 || neverShown(name) || jokes.some((j) => j.name === name) || ids.length < 2) continue
    ids.forEach((id) => taken.add(id))
    jokes.push({ name, ids })
  }
  return jokes
}

/** The quotes to show first, those of running jokes among them, or null when that
 *  is less than half of what was `kept` and has room: folding nearly everything
 *  away is worse than folding nothing. The later pieces of a scene come with its
 *  first, so that a payoff is never folded away from its set-up. */
function readMain(
  answer: { main?: unknown; jokes?: unknown },
  scenes: string[][],
  quoteIds: string[],
  kept: number,
  size: number,
): { main: Set<string>; rankOf: Map<string, number>; jokeOf: Map<string, string>; weakest: string[] } | null {
  const jokes = readJokes(answer.jokes, quoteIds, mostJokes(size))
  const jokeOf = new Map(jokes.flatMap(({ name, ids }) => ids.map((id) => [id, name] as const)))
  const ofJokes = jokes.flatMap(({ ids }) => ids.slice(0, SHOWN_PER_JOKE))
  const listed = idList(answer.main).flatMap((id) => [id, ...(scenes.find((scene) => scene.includes(id)) ?? [])])
  const others = [...new Set(listed)].filter((id) => quoteIds.includes(id) && !jokeOf.has(id))
  const first = others.slice(0, size - ofJokes.length)
  const main = [...ofJokes, ...first]
  if (!first.length || main.length * 2 < Math.min(size, kept)) return null
  return { main: new Set(main), rankOf: new Map(first.map((id, i) => [id, i + 1])), jokeOf, weakest: first.slice(1).reverse().slice(0, placesForLaughs(size)) }
}

/**
 * Keep the entries whose ids the model returned, in their original order.
 * An unreadable answer, or one that would keep nothing at all, keeps
 * everything instead, and counts as unread.
 *
 * With `mainSize`, the first `mainSize` the model put in the main set get their
 * place in it, and the other quotes are marked `more`, those it would leave out
 * among them: only a copy of an entry it keeps is dropped. An answer without a
 * usable main set marks none of those it keeps, so they all show.
 * `scenes` are the kept quotes it called one scene in pieces, for each such scene.
 * `weakest` are those it put last in the main set, the last one first.
 */
export function applyCuration(
  extras: ExtrasOutput,
  responseText: string,
  mainSize?: number,
): { extras: ExtrasOutput; dropped: number; scenes?: Quote[][]; weakest?: Quote[]; unread?: true } {
  const parsed = tryParseJson<{ keep?: unknown; main?: unknown; jokes?: unknown; short?: unknown; scenes?: unknown; copies?: unknown }>(responseText, '{')
  if (!parsed || !Array.isArray(parsed.keep)) return { extras, dropped: 0, unread: true }
  const ids = idsFor(extras)
  const named = idList(parsed.keep)
  if (![...ids.quotes, ...ids.jests, ...ids.gore].some((id) => named.includes(id))) return { extras, dropped: 0, unread: true }
  const shorts = new Map(Object.entries(parsed.short ?? {}).map(([id, turns]) => [id.trim().toUpperCase(), turns]))
  // One it put first is no copy, whatever else it says.
  const copies = readCopies(parsed.copies, Object.values(ids).flat(), [...named, ...idList(parsed.main)])
  const quoteIds = ids.quotes.filter((id) => !copies.has(id))
  const scenes = readScenes(parsed.scenes).map((scene) => scene.filter((id) => !copies.has(id)))
  const kept = ids.quotes.filter((id) => named.includes(id)).length
  const picked = mainSize ? readMain(parsed, scenes, quoteIds, kept, mainSize) : null
  const keep = new Set([...named, ...(picked ? [...picked.main, ...picked.jokeOf.keys(), ...scenes.flat()] : [])])
  // Never all of them: with nothing above the fold they simply show.
  const others = mainSize ? quoteIds.filter((id) => !keep.has(id)) : []
  const folded = new Set(others.length < quoteIds.length ? others : [])
  if (!folded.size) others.forEach((id) => keep.add(id))
  const placed = (q: Quote, id: string): Quote => {
    if (!picked) return folded.has(id) ? { ...q, more: true } : q
    const [joke, rank] = [picked.jokeOf.get(id), picked.rankOf.get(id)]
    const marked: Quote = { ...q, ...(joke && { joke }), ...(rank && { rank }) }
    if (!picked.main.has(id)) return { ...marked, more: true }
    const short = readShort(shorts.get(id), q.exchange?.length ?? 0)
    return short ? { ...marked, short } : marked
  }
  const quotes = new Map(extras.quotes.flatMap((q, i) => (keep.has(ids.quotes[i]) || folded.has(ids.quotes[i]) ? [[ids.quotes[i], placed(q, ids.quotes[i])] as const] : [])))
  const curated: ExtrasOutput = {
    quotes: [...quotes.values()],
    jests: extras.jests.filter((_, i) => keep.has(ids.jests[i])),
    gore: extras.gore.filter((_, i) => keep.has(ids.gore[i])),
    ...(extras.declined ? { declined: extras.declined } : {}),
  }
  return {
    extras: keepExchanges(curated, extras.exchanges),
    dropped: countExtras(extras) - countExtras(curated),
    ...(picked && { scenes: scenes.map((scene) => scene.flatMap((id) => quotes.get(id) ?? [])) }),
    ...(picked ? { weakest: picked.weakest.flatMap((id) => quotes.get(id) ?? []) } : {}),
  }
}
