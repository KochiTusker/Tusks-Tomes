// The parts of a session the audit reads: each part of the grounded transcript
// beside the same part of the raw one.
//
// The two texts cannot be cut separately and matched by number. Grounding
// changes lengths, joins its own parts with blank lines and puts the speaker
// tags back, so separate cuts drift apart: the audit would compare one scene
// with another, and stop before the session's end. So only the grounded
// transcript is cut, and each cut is found again in the raw one from the
// words around it.

import { chunkCuts, cutAt } from './chunker.js'

export type AuditPart = { raw: string; grounded: string }

/** A run of this many words that occurs once in each text marks the same
 *  moment in both. Long enough that people do not say it twice by chance. */
const ANCHOR_WORDS = 8

/** Most raw text sent beside a part, as a multiple of the part's room: where
 *  grounding lost a whole passage, its raw text would not fit a small model. */
const MOST_RAW = 2

export function auditParts(rawTranscript: string, groundedTranscript: string, target: number): AuditPart[] {
  const raw = rawTranscript.trim()
  const grounded = groundedTranscript.trim()
  if (!grounded) return []
  const cuts = chunkCuts(grounded, target)
  const rawParts = cutAt(raw, sameMoments(grounded, raw, cuts))
  return cutAt(grounded, cuts).map((part, i) => ({ raw: rawParts[i].slice(0, target * MOST_RAW), grounded: part }))
}

/** The raw text beside one `part` of a grounded transcript, whichever way the
 *  run that read it was cut; null when its words are not in the raw one. */
export function rawBeside(rawTranscript: string, part: string): string | null {
  const raw = rawTranscript.trim()
  const anchors = nearEachOther(anchorsBetween(part, raw), part.length)
  const first = anchors[0]
  const last = anchors.at(-1)
  if (!first || !last) return null
  const from = startOfLine(raw, Math.max(0, first.to - first.from), -1)
  const to = startOfLine(raw, Math.min(raw.length, last.to + part.length - last.from), last.to)
  return raw.slice(from, to).trim()
}

/** `anchors` without the strays: a phrase the part happens to share with some
 *  other scene lies further from the rest than the part is long. */
function nearEachOther(anchors: readonly Anchor[], length: number): Anchor[] {
  const shift = (a: Anchor) => a.to - a.from
  const middle = anchors.map(shift).sort((x, y) => x - y)[anchors.length >> 1]
  return anchors.filter((a) => Math.abs(shift(a) - middle) <= length)
}

/** Where each of `offsets` (ascending) in `from` falls in `to`. */
function sameMoments(from: string, to: string, offsets: readonly number[]): number[] {
  if (!offsets.length) return []
  const anchors = [{ from: 0, to: 0 }, ...anchorsBetween(from, to), { from: from.length, to: to.length }]
  let next = 0
  let cut = 0
  return offsets.map((offset) => {
    while (anchors[next].from < offset) next++
    const after = anchors[next]
    const before = anchors[Math.max(0, next - 1)]
    // On an anchor exactly there; between two, in proportion.
    const share = after.from === offset ? 1 : (offset - before.from) / (after.from - before.from)
    cut = startOfLine(to, Math.round(before.to + share * (after.to - before.to)), Math.max(cut, before.to))
    return cut
  })
}

/** How far a cut may move to fall between two lines or words. */
const NEAR = 400

/** The nearest start of a line to `at`, or of a word when no line starts near,
 *  or `at` itself in a script written without spaces; always past `floor`. */
function startOfLine(text: string, at: number, floor: number): number {
  if (at <= floor || at >= text.length) return Math.min(Math.max(at, floor), text.length)
  const starts = [text.lastIndexOf('\n', at - 1) + 1]
  const newline = text.indexOf('\n', at)
  if (newline >= 0) starts.push(newline + 1)
  starts.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))
  const word = text.lastIndexOf(' ', at) + 1
  return [...starts, word].find((start) => start > floor && Math.abs(start - at) <= NEAR) ?? at
}

type Anchor = { from: number; to: number }

/** Places that are plainly the same moment in both texts, in order in both. */
function anchorsBetween(from: string, to: string): Anchor[] {
  const inTo = uniqueRuns(to)
  const shared: Anchor[] = []
  for (const [run, at] of uniqueRuns(from)) {
    const there = inTo.get(run)
    if (there !== undefined) shared.push({ from: at, to: there })
  }
  return longestRising(shared)
}

/** Each run of ANCHOR_WORDS words that occurs once in `text`, and where, in order. */
function uniqueRuns(text: string): Map<string, number> {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)]
  const at = new Map<string, number>()
  const repeated = new Set<string>()
  for (let i = 0; i + ANCHOR_WORDS <= words.length; i++) {
    const run = words.slice(i, i + ANCHOR_WORDS).map((w) => w[0]).join(' ').toLowerCase()
    if (at.has(run)) repeated.add(run)
    else at.set(run, words[i].index)
  }
  for (const run of repeated) at.delete(run)
  return at
}

/** The longest selection of `anchors` (in `from` order) that also rises in
 *  `to`, so a phrase moved or said twice cannot pull a cut out of place. */
function longestRising(anchors: readonly Anchor[]): Anchor[] {
  const tails: number[] = []
  const previous: number[] = []
  anchors.forEach((anchor, i) => {
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (anchors[tails[mid]].to < anchor.to) lo = mid + 1
      else hi = mid
    }
    previous[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  })
  const out: Anchor[] = []
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]) out.push(anchors[i])
  return out.reverse()
}
