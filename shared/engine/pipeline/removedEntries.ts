// What the user took out of a session's quotes, jests and gore.
//
// A removed entry leaves its list, so everything that reads the lists (the
// page, files, copies, the Obsidian note, Campaign Wrapped) goes without it. It
// is kept beside them in `ExtrasOutput.removed`, to be put back. A list the
// user has made again starts afresh (combineExtras in reforge.ts).
//
// Repair, which only adds to the lists, and Campaign Wrapped, which also reads
// the transcript, know a removed moment again by its words: an AI starts and
// ends an exchange elsewhere, or files it under another list, but quotes the
// same lines.

import { keepExchanges, linesBehind, wordsOf } from './momentLines.js'
import { idsWithin } from './quoteChoices.js'
import { normalizeTurns } from './quotes.js'
import type { ExtrasCategory, ExtrasOutput, Quote, RemovedEntry } from './types.js'

const LISTS = ['quotes', 'jests', 'gore'] as const

/** One as this app writes it: a file changed by hand can hold anything. */
const isEntry = (r: RemovedEntry | null): r is RemovedEntry =>
  !!r && LISTS.includes(r.list) && (r.list === 'quotes' ? !!r.entry && typeof r.entry === 'object' && Array.isArray(r.entry.exchange ?? []) : typeof r.entry === 'string' && !!r.entry)

/** The entries that are out, as far as they can be read. */
export const removedFrom = (extras: ExtrasOutput | null | undefined): RemovedEntry[] =>
  (Array.isArray(extras?.removed) ? extras.removed : []).filter(isEntry).map((r) => ({ ...r, at: Number(r.at) || 0, when: String(r.when), ...(r.lines && { lines: normalizeTurns(r.lines) }) }))

const sameEntry = (a: Pick<RemovedEntry, 'list' | 'entry'>, b: Pick<RemovedEntry, 'list' | 'entry'>) => a.list === b.list && JSON.stringify(a.entry) === JSON.stringify(b.entry)
const outOf = (extras: ExtrasOutput, list: ExtrasCategory) => removedFrom(extras).filter((r) => r.list === list).sort((a, b) => a.at - b.at)

function withList(extras: ExtrasOutput, list: ExtrasCategory, entries: unknown[], removed: RemovedEntry[], lines?: Record<string, unknown>): ExtrasOutput {
  const { removed: _, ...rest } = extras
  return keepExchanges({ ...rest, [list]: entries, ...(removed.length && { removed }) } as ExtrasOutput, extras.exchanges, lines)
}

/** `extras` without the entry at `index` of one of its lists. */
export function removeEntry(extras: ExtrasOutput, list: ExtrasCategory, index: number, when: string): ExtrasOutput {
  const entry = extras[list][index]
  if (!entry) return extras
  let at = index
  for (const r of outOf(extras, list)) if (r.at <= at) at += 1
  const lines = typeof entry === 'string' ? linesBehind(extras, entry) : []
  const gone = { list, entry, at, when, ...(lines.length && { lines }) } as RemovedEntry
  return withList(extras, list, extras[list].filter((_, i) => i !== index), [...removedFrom(extras), gone])
}

/** `extras` with a removed entry where it was. */
export function bringBack(extras: ExtrasOutput, gone: RemovedEntry): ExtrasOutput {
  const { list, entry } = gone
  const all = removedFrom(extras)
  const own = all.find((r) => r.at === gone.at && sameEntry(r, gone))
  if (!own) return extras
  const at = own.at - outOf(extras, list).filter((r) => r !== own && r.at < own.at).length
  const entries: unknown[] = [...extras[list]]
  entries.splice(at, 0, entry)
  const { lines } = own
  return withList(extras, list, entries, all.filter((r) => r !== own), lines && { [entry as string]: lines })
}

/** Whether `a` has an entry, listed or removed, that `b` knows nothing of. */
export function hasMore(a: ExtrasOutput, b: ExtrasOutput | null | undefined): boolean {
  // A quote is the same one whatever was decided about it.
  const named = (list: ExtrasCategory, entry: Quote | string) => (typeof entry === 'string' ? [entry] : idsWithin(entry)).map((name) => `${list} ${name}`)
  const all = (extras: ExtrasOutput) => [...LISTS.flatMap((list) => (extras[list] ?? []).filter((entry) => entry != null).flatMap((entry) => named(list, entry))), ...removedFrom(extras).flatMap((r) => named(r.list, r.entry))]
  const theirs = new Set(b ? all(b) : [])
  return all(a).some((entry) => !theirs.has(entry))
}

// ---- The same moment in other words ----------------------------------------

/** Runs of this many words tell a line from any other. */
const RUN = 3
/** So many runs in common are no coincidence, however long the other is. */
const ENOUGH_RUNS = 5

function runsOf(lines: readonly string[]): Set<string> {
  const runs = new Set<string>()
  for (const line of lines) {
    const words = wordsOf(line)
    if (words.length && words.length < RUN) runs.add(words.join(' '))
    for (let i = 0; i + RUN <= words.length; i++) runs.add(words.slice(i, i + RUN).join(' '))
  }
  return runs
}

const inBoth = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const [few, many] = a.size < b.size ? [a, b] : [b, a]
  return [...few].filter((x) => many.has(x)).length
}

/** So many of a line's runs make it that line: over half, but every one of a
 *  short line, which one other word makes another line. */
const isMostOf = (both: number, runs: number) => (runs < ENOUGH_RUNS ? both === runs : both * 2 > runs)

/** Whether most of the shorter one is in the longer. A line or two in a much
 *  longer scene may be said again there, so that is not the same moment. */
function sameLines(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const few = Math.min(a.size, b.size)
  return few > 0 && isMostOf(inBoth(a, b), few) && (few >= ENOUGH_RUNS || few * 3 >= Math.max(a.size, b.size))
}

/** Two jests that tell the same but for a word or so of many. */
function sameTale(a: Told, b: Told): boolean {
  const few = Math.min(a.about.size, b.about.size)
  return a.text !== '' && (a.text === b.text || (few >= 3 && inBoth(a.about, b.about) >= 0.85 * few))
}

type Told = { list: ExtrasCategory; lines: string[]; runs: Set<string>; text: string; about: Set<string> }

function told(list: ExtrasCategory, entry: Quote | string, behind: readonly { line: string }[]): Told {
  const isTale = typeof entry === 'string'
  const lines = (isTale ? behind : entry.exchange?.length ? entry.exchange : [entry]).map((t) => t.line ?? '')
  const words = isTale ? wordsOf(entry) : []
  return { list, lines, runs: runsOf(lines), text: words.join(' '), about: new Set(words.filter((w) => w.length > 3)) }
}

/** By the lines, or where a jest or gore entry has none by what it tells. */
const sameMoment = (a: Told, b: Told) => (a.runs.size && b.runs.size ? sameLines(a.runs, b.runs) : sameTale(a, b))

/** How alike two of one moment are, 1 for the same words. */
function likeness(a: Told, b: Told): number {
  const [x, y] = a.runs.size && b.runs.size ? [a.runs, b.runs] : [a.about, b.about]
  return inBoth(x, y) / Math.max(x.size, y.size, 1)
}

/** `alone`: the same lines are still shown in another list, so it was taken out
 *  as a repeat and the moment itself is wanted. `kept`: what the user left in
 *  beside it, seen on the same page. */
export type Decision = Told & { alone: boolean; kept: readonly Told[] }

const shownIn = (extras: ExtrasOutput): Told[] => LISTS.flatMap((list) => (Array.isArray(extras[list]) ? extras[list] : []).filter(Boolean).map((entry) => told(list, entry, typeof entry === 'string' ? linesBehind(extras, entry) : [])))

/** What the user took out of one saved copy of a session, `since` a time. */
export function decisionsIn(copy: unknown, since = ''): Decision[] {
  const extras = copy as ExtrasOutput | null | undefined
  const removed = removedFrom(extras).filter((r) => r.when > since)
  if (!removed.length) return []
  const kept = shownIn(extras!)
  return removed.map((r): Decision => {
    const it = told(r.list, r.entry, r.lines ?? [])
    return { ...it, kept, alone: kept.some((s) => s.list !== r.list && sameMoment(s, it)) }
  })
}

function isOut(moment: Told, decisions: readonly Decision[]): boolean {
  // One more like an entry the user kept beside it is that one.
  const isKept = (d: Decision) => d.kept.some((k) => k.list === moment.list && sameMoment(k, moment) && likeness(k, moment) >= likeness(d, moment))
  return decisions.some((d) => (d.list === moment.list || !d.alone) && sameMoment(d, moment) && !isKept(d))
}

/** `extras` without the moments that were taken out elsewhere. */
export function withoutRemoved(extras: ExtrasOutput, decisions: readonly Decision[]): ExtrasOutput {
  if (!decisions.length) return extras
  const kept = <T extends Quote | string>(list: ExtrasCategory, entries: T[]): T[] =>
    Array.isArray(entries) ? entries.filter((e) => !e || !isOut(told(list, e, typeof e === 'string' ? linesBehind(extras, e) : []), decisions)) : entries
  return { ...extras, quotes: kept('quotes', extras.quotes), jests: kept('jests', extras.jests), gore: kept('gore', extras.gore) }
}

/** Turns further apart than this belong to two scenes. */
const SCENE = 8

/** Which turns of a transcript the removed moments are, by their place. One
 *  whose lines can't be found there takes out none. */
export function removedTurns(turns: readonly { text: string }[], decisions: readonly Decision[]): Set<number> {
  const gone = decisions.filter((d) => !d.alone && d.runs.size)
  const out = new Set<number>()
  if (!gone.length) return out
  const runs = turns.map((t) => runsOf([t.text]))
  for (const { runs: lines, lines: each } of gone) {
    const byLine = each.map((line) => runsOf([line])).filter((line) => line.size)
    // Each scene it could be, with how much of it is said there.
    const scenes: { at: number[]; said: Set<string> }[] = []
    runs.forEach((own, i) => {
      // One of the lines, maybe with more said around it, or a part of them.
      if (!own.size || !(byLine.some((line) => isMostOf(inBoth(line, own), line.size)) || isMostOf(inBoth(own, lines), own.size))) return
      const last = scenes.at(-1)
      const scene = last && i - last.at.at(-1)! <= SCENE ? last : { at: [], said: new Set<string>() }
      if (scene !== last) scenes.push(scene)
      scene.at.push(i)
      for (const run of own) if (lines.has(run)) scene.said.add(run)
    })
    const most = Math.max(0, ...scenes.map((s) => s.said.size))
    if (!isMostOf(most, lines.size)) continue
    // Said word for word more than once, nothing tells which one it was.
    for (const s of scenes) if (s.said.size === most) for (const i of s.at) out.add(i)
  }
  return out
}
