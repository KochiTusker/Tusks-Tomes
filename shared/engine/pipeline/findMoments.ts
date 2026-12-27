// Finding the things that happen in a session, for Campaign Wrapped.
//
// It is no step of a run: it reads a saved session's own words afterwards, on
// the model Extras uses, so a run asks exactly what it asks without it and a
// reading that fails harms no chronicle. The AI answers with line numbers and
// a few words copied from the line. What can't be found again in the
// transcript is thrown away here, so nothing it makes up is ever counted.

import type { FoundMoment, FoundMoments, LookedIn, MomentKind } from '../../contracts/foundMoments.js'
import { ABOUT_HEROES, CRIME_GRADES, MOMENT_KINDS } from '../../contracts/foundMoments.js'
import type { RunSession } from '../routing/sessions.js'
import { askInParts, asideRoute } from './askInParts.js'
import { chunkSizeForPhase } from './phaseModel.js'
import { findMoments as cloudPrompt, findMomentsLocal, type FindMomentsArgs } from './prompts.js'

/** One turn of a session, with the speaker as the AI may know them. */
export type SessionLine = { speaker: string; text: string }

export type MomentsWanted = {
  kinds: readonly MomentKind[]
  /** Counters of the user's for something that happens. */
  counters: readonly { id: string; name: string }[]
}

/** Said again at the start of the next part, so that a moment on the join is
 *  whole in one of them. */
const OVERLAP = 8
/** Turns a moment may run to. More is a chapter, not a moment. */
const MAX_TURNS = 14
const MAX_PHRASES = 5
const MAX_PHRASE = 60
/** How far from its number a line may turn out to be. */
const NEAR = 3

type Part = { from: number; lines: string }

export function partsOf(lines: readonly SessionLine[], size: number): Part[] {
  const parts: Part[] = []
  let from = 0
  while (from < lines.length) {
    let text = ''
    let at = from
    for (; at < lines.length; at++) {
      const line = `${at + 1} ${lines[at].speaker}: ${lines[at].text}\n`
      if (text && text.length + line.length > size) break
      text += line
    }
    parts.push({ from, lines: text })
    if (at >= lines.length) break
    from = Math.max(from + 1, at - OVERLAP)
  }
  return parts
}

const plain = (s: string) => ` ${s.normalize('NFKC').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** The line it names if the words are there, else the nearest that has them. */
function lineSaying(lines: readonly SessionLine[], named: number, words: unknown): number | null {
  const said = typeof words === 'string' ? plain(words) : ''
  if (said.trim().length < 2) return null
  const near = Array.from({ length: NEAR * 2 + 1 }, (_, i) => named + (i % 2 ? -1 : 1) * Math.ceil(i / 2))
  return near.find((at) => lines[at] && plain(lines[at].text).includes(said)) ?? null
}

const RESULTS: Partial<Record<MomentKind, readonly string[]>> = { romance: ['worked', 'failed'], down: ['fight', 'outside'], crime: CRIME_GRADES }

/** What holds up of one answer. */
export function readMoments(answer: unknown, lines: readonly SessionLine[], heroes: readonly string[], wanted: MomentsWanted): FoundMoment[] {
  const heroNamed = (v: unknown) => (typeof v === 'string' ? heroes.find((h) => plain(h) === plain(v)) : undefined)
  const list = (answer as { moments?: unknown } | null)?.moments
  return (Array.isArray(list) ? list : []).flatMap((raw): FoundMoment[] => {
    const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const kind = wanted.kinds.find((k) => k === m.kind)
    const what = kind ?? wanted.counters.find((c) => c.id === m.kind)?.id
    const at = isNumber(m.line) ? lineSaying(lines, m.line - 1, m.words) : null
    if (!what || at === null) return []
    const first = isNumber(m.first) ? Math.min(m.first - 1, at) : at
    const last = isNumber(m.last) ? Math.max(m.last - 1, at) : at
    const from = Math.max(0, first, at - MAX_TURNS + 1)
    const who = [...new Set((Array.isArray(m.who) ? m.who : []).flatMap((w) => heroNamed(w) ?? []))]
    if (kind && ABOUT_HEROES.includes(kind) && !who.length) return []
    const allowed = kind ? (RESULTS[kind] ?? []) : ['worked', 'failed', 'draw']
    const result = allowed.find((r) => r === m.result) ?? (kind ? null : heroNamed(m.result)) ?? null
    return [{ what, at, from, to: Math.min(lines.length - 1, last, from + MAX_TURNS - 1), who, result }]
  })
}

const together = (a: FoundMoment, b: FoundMoment) => a.from <= b.to && b.from <= a.to
const within = (at: number, m: FoundMoment) => at >= m.from && at <= m.to
/** A hero goes down once, however many of the lines around it say so. */
const sameFall = (a: FoundMoment, b: FoundMoment) => a.what === 'down' && a.from <= b.to + NEAR && b.from <= a.to + NEAR
const sameHeroes = (a: FoundMoment, b: FoundMoment) => a.who.length === b.who.length && a.who.every((w) => b.who.includes(w))

/** Each thing once: the first of those that are the same. */
export function withoutRepeats(found: readonly FoundMoment[]): FoundMoment[] {
  const kept: FoundMoment[] = []
  for (const m of found) {
    if (!kept.some((k) => k.what === m.what && (k.at === m.at || (sameHeroes(k, m) && (within(m.at, k) || within(k.at, m) || sameFall(k, m)))))) kept.push(m)
  }
  return kept
}

/** Each thing once, in order. Two parts share a few lines, and a model may
 *  list what happened under its own kind and again as a funny scene. */
export function onceEach(found: readonly FoundMoment[]): FoundMoment[] {
  const kept = withoutRepeats(found)
  return kept
    .filter((m) => m.what !== 'scene' || !kept.some((k) => k.what !== 'scene' && together(k, m) && within(k.at, m)))
    .sort((a, b) => a.at - b.at || a.from - b.from)
}

function phrasesIn(answer: unknown, lines: readonly SessionLine[]): string[] {
  const list = (answer as { phrases?: unknown } | null)?.phrases
  const said = (Array.isArray(list) ? list : []).filter((p): p is string => typeof p === 'string' && p.length <= MAX_PHRASE && plain(p).trim().length > 2)
  return said.filter((p) => lines.some((l) => plain(l.text).includes(plain(p)))).map((p) => p.trim())
}

/** Reads one session. Throws what a run would, a cancel or a spent limit
 *  included, and then nothing of it is kept. */
export async function findMoments({ lines, heroes, wanted, session, signal, onPart }: {
  lines: readonly SessionLine[]
  heroes: readonly string[]
  wanted: MomentsWanted
  /** Null: everything runs on the local model. */
  session: RunSession | null
  signal: AbortSignal
  onPart: (done: number, total: number) => void
}): Promise<Pick<FoundMoments, 'looked' | 'moments' | 'phrases'>> {
  const { route, model, local } = asideRoute(session)
  const parts = partsOf(lines, chunkSizeForPhase({ phase: 'p4', ...route, model, allPhasesFast: session?.allPhasesFast }))
  const prompt = local ? findMomentsLocal : cloudPrompt
  // Once is enough, and a session read only for a new counter was asked before.
  const phrases = wanted.kinds.length > 0
  const found: FoundMoment[] = []
  const heard: string[] = []
  let declined = 0
  let done = 0
  await askInParts({
    parts: parts.map((p) => p.lines),
    session,
    signal,
    called: 'Things that happened',
    answers: 'list',
    prompt: (text) => prompt({ lines: text, heroes, ...wanted, phrases } satisfies FindMomentsArgs),
    onAnswer: (answer) => {
      if (!Array.isArray(answer?.moments)) declined += 1
      found.push(...readMoments(answer, lines, heroes, wanted))
      heard.push(...phrasesIn(answer, lines))
      onPart(++done, parts.length)
    },
  })
  const looked: LookedIn = !declined ? 'all' : declined < parts.length ? 'some' : 'none'
  return {
    looked: Object.fromEntries([...wanted.kinds, ...wanted.counters.map((c) => c.id)].map((what) => [what, looked])),
    moments: onceEach(found),
    phrases: [...new Set(heard)].slice(0, MAX_PHRASES),
  }
}
