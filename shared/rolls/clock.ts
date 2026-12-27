// How far Foundry's clock is from the recording's.
//
// Nobody starts both at once, and a recording does not say when it started.
// But players read their rolls aloud, so the right distance is the one at
// which the most rolls are followed by their own number being said. The wrong
// evening's file has no such distance, which is how it is caught.

import type { Roll } from './rollFile.js'
import { spokenNumbers } from './spokenNumbers.js'

export type Cue = {
  /** Seconds into the transcript. */
  at: number
  /** The speaker label, or null in a transcript without speaker tags. */
  speaker: string | null
  text: string
}

export type ClockMatch = {
  /** Add this to a Foundry time to get a transcript time. */
  offset: number
  /** Rolls whose number is heard just after them at that distance. */
  heard: number
  /** False when no distance stands out: perhaps not the same evening. */
  sure: boolean
}

/** A number is said within this long of its roll. */
const REACTION_SECONDS = 25
/** Small numbers are said all the time and prove nothing. */
const TELLING_TOTAL = 7
const STEP = 5
/** Distances closer than this are the same answer, not a rival. */
const SAME_ANSWER = 90

const tellingRolls = (rolls: readonly Roll[]) => rolls.filter((r) => (r.kind === 'attack' || r.kind === 'damage') && r.total >= TELLING_TOTAL)

export function matchClocks(rolls: readonly Roll[], cues: readonly Cue[]): ClockMatch | null {
  const heardAt = new Map<number, number[]>()
  for (const cue of cues) {
    for (const n of new Set(spokenNumbers(cue.text))) heardAt.set(n, [...(heardAt.get(n) ?? []), cue.at])
  }
  const usable = tellingRolls(rolls).filter((r) => heardAt.has(r.total))
  if (!usable.length) return null

  /** Per distance, how strongly each roll supports it: rare numbers count for more. */
  const support = new Map<number, Map<string, number>>()
  for (const roll of usable) {
    const times = heardAt.get(roll.total)!
    for (const at of times) {
      const step = Math.floor((at - roll.seconds) / STEP)
      const rollsHere = support.get(step) ?? new Map<string, number>()
      rollsHere.set(roll.id, 1 / Math.sqrt(times.length))
      support.set(step, rollsHere)
    }
  }
  const span = REACTION_SECONDS / STEP
  const scored = [...support.keys()].map((step) => {
    const inWindow = new Map<string, number>()
    for (let i = 0; i < span; i++) for (const [id, w] of support.get(step + i) ?? []) inWindow.set(id, w)
    return { offset: step * STEP, heard: inWindow.size, score: [...inWindow.values()].reduce((a, b) => a + b, 0) }
  })
  scored.sort((a, b) => b.score - a.score || a.offset - b.offset)
  const best = scored[0]
  const rival = scored.find((s) => Math.abs(s.offset - best.offset) > SAME_ANSWER)
  return {
    offset: best.offset,
    heard: best.heard,
    sure: best.heard >= 8 && best.score >= 1.6 * (rival?.score ?? 0),
  }
}

/** A line of a transcript that was saved without times. */
export type UntimedLine = Omit<Cue, 'at'>

type Anchor = { roll: Roll; line: number; score: number; chain: number; before: Anchor | null }

/** The longest story both lists tell in the same order: rolls whose number is
 *  said, neither list ever going back. */
function commonOrder(rolls: readonly Roll[], numbers: readonly ReadonlySet<number>[]): Anchor | null {
  const linesWith = new Map<number, number[]>()
  numbers.forEach((said, line) => said.forEach((n) => linesWith.set(n, [...(linesWith.get(n) ?? []), line])))
  // tree: the best chain that ends at or before a line (a prefix maximum).
  const tree: (Anchor | null)[] = Array.from({ length: numbers.length + 1 }, () => null)
  const bestUpTo = (line: number): Anchor | null => {
    let best: Anchor | null = null
    for (let i = line + 1; i > 0; i -= i & -i) if ((tree[i]?.chain ?? 0) > (best?.chain ?? 0)) best = tree[i]
    return best
  }
  for (const roll of rolls) {
    const lines = linesWith.get(roll.total) ?? []
    const here = lines.map((line): Anchor => {
      const before = bestUpTo(line)
      const score = 1 / Math.sqrt(lines.length)
      return { roll, line, score, before, chain: score + (before?.chain ?? 0) }
    })
    for (const a of here) for (let i = a.line + 1; i < tree.length; i += i & -i) if (a.chain > (tree[i]?.chain ?? 0)) tree[i] = a
  }
  return bestUpTo(numbers.length - 1)
}

const CHARS_PER_SECOND = 14

/** Times for a transcript that has none, from the order of things alone: the
 *  numbers read aloud pin lines to rolls, and the lines between are spread
 *  out. The times are on Foundry's own clock. Rougher than a recording. */
export function timesFromOrder(rolls: readonly Roll[], lines: readonly UntimedLine[]): { cues: Cue[]; heard: number; sure: boolean } | null {
  const numbers = lines.map((l) => new Set(spokenNumbers(l.text)))
  const telling = tellingRolls(rolls)
  const found = commonOrder(telling, numbers)
  if (!found) return null
  // How well another evening would do by luck: this one read backwards.
  const luck = commonOrder(telling, [...numbers].reverse())?.chain ?? 0

  const anchors: Anchor[] = []
  for (let a: Anchor | null = found; a; a = a.before) anchors.unshift(a)
  let position = 0
  const starts = lines.map((l) => (position += l.text.length) - l.text.length)
  let next = 0
  const cues = lines.map((l, i) => {
    while (next < anchors.length && anchors[next].line < i) next++
    const [from, to] = [anchors[next - 1], anchors[next]]
    const said = (a: Anchor) => a.roll.seconds + 5
    const near = from ?? to
    let at = said(near) + (starts[i] - starts[near.line]) / CHARS_PER_SECOND
    if (from && to) at = said(from) + ((said(to) - said(from)) * (starts[i] - starts[from.line])) / Math.max(1, starts[to.line] - starts[from.line])
    return { ...l, at }
  })
  return { cues, heard: anchors.length, sure: anchors.length >= 8 && found.chain >= 1.5 * luck }
}
