// A second look at the moments the table laughed at.
//
// A session whose laughs were found from its audio carries `[table laughed]`
// at the end of the last line before each shared laugh (see
// shared/contracts/transcriptMarkers.ts). Giving those marks to the ordinary
// Extras prompt was tried and turned down: the picks moved towards laughs and
// good moments nobody laughed at fell out. So the lists are picked exactly as
// they are without the marks, and one more call (or a few) then reads only the lines
// around each mark. What it finds can be added, never swapped in.

import { LOUD_MARKER, TABLE_LAUGHED_MARKER, stripTableLaughed, stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'
import { isLaughter, isQuickBackAndForth } from './extrasContext.js'
import { keepExchanges, readMoments, type lineChecker } from './momentLines.js'
import { appendNovelQuotes, normalizeQuotes } from './quotes.js'
import type { ExtrasOutput } from './types.js'

/** Shown either side of a laugh: this many lines, and more of them until there
 *  are this many characters. A recording is cut into very short lines, where ten
 *  hold the joke without what set it up, or the reactions that follow it. */
const BEFORE = { lines: 10, chars: 1_100 }
const AFTER = { lines: 2, chars: 200 }

/** A scene stops growing here, so one merry quarter of an hour can't make a
 *  scene too long to send. The next one shows its own set-up again. */
const MAX_SCENE_CHARS = 3_000

/** At most this many requests for the second look. */
export const SECOND_LOOK_REQUESTS = 3

/** What a second look may add: a jest can bring the lines behind it. */
type LaughedMoments = Pick<ExtrasOutput, 'quotes' | 'jests' | 'exchanges'>

export const LAUGHED_HERE = '>>> THE TABLE LAUGHED HERE <<<'

/** The transcript without scene marks, for anything quoted from a scene. */
function unmark(text: string): string {
  return stripTranscriptMarkers(text.split(LAUGHED_HERE).join(' '))
}

/** What the second look answered, with any mark it copied taken out and the
 *  lines behind a jest checked as every other jest's are. */
export function readLaughedMoments(
  answer: { quotes?: unknown; jests?: unknown },
  check: ReturnType<typeof lineChecker>,
): LaughedMoments {
  const clean = (value: unknown): unknown =>
    typeof value === 'string'
      ? unmark(value)
      : Array.isArray(value)
        ? value.map(clean)
        : value && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]))
          : value
  const { jests, exchanges } = readMoments({ jests: clean(answer.jests) }, check)
  return { quotes: normalizeQuotes(clean(answer.quotes)), jests, ...(exchanges ? { exchanges } : {}) }
}

/** How many signs of a joke a scene carries. Shared laughter is the best one,
 *  so each laugh counts most; quick back-and-forth comes next, and a raised
 *  voice or a laugh written out is a weak extra. */
function sceneStrength(spoken: string[], laughs: number): number {
  return (
    laughs * 3 +
    (isQuickBackAndForth(spoken) ? 2 : 0) +
    (spoken.some((l) => l.includes(LOUD_MARKER)) ? 1 : 0) +
    (spoken.some(isLaughter) ? 1 : 0)
  )
}

/** The line a scene around line `at` goes to, in one direction. */
function reach(lines: string[], at: number, step: 1 | -1, least: { lines: number; chars: number }): number {
  let end = at
  let chars = 0
  while (lines[end + step] !== undefined && (Math.abs(end - at) < least.lines || chars < least.chars)) {
    end += step
    chars += lines[end].length
  }
  return end
}

/** The lines around each laugh, overlapping stretches joined, in order, in at
 *  most `requests` lots of `maxChars`. When they don't all fit, the scenes with
 *  the most signs for their length are kept, wherever in the evening they fall.
 *  `laughs` counts the marks a lot holds. */
export function laughScenes(
  transcript: string,
  maxChars: number,
  requests = 1,
): Array<{ scenes: string[]; laughs: number }> {
  const lines = transcript.split(/\r?\n/).filter((l) => l.trim())
  const spans: Array<{ from: number; to: number; laughsAt: number[] }> = []
  lines.forEach((line, i) => {
    if (!line.includes(TABLE_LAUGHED_MARKER)) return
    const from = reach(lines, i, -1, BEFORE)
    const to = reach(lines, i, 1, AFTER)
    const last = spans[spans.length - 1]
    if (last && from <= last.to + 1 && lines.slice(last.from, to + 1).join('\n').length <= MAX_SCENE_CHARS) {
      last.to = to
      last.laughsAt.push(i)
    } else spans.push({ from, to, laughsAt: [i] })
  })
  const all = spans.map(({ from, to, laughsAt }, order) => {
    const own = lines.slice(from, to + 1).map(stripTableLaughed)
    const text = own.flatMap((l, k) => (laughsAt.includes(from + k) ? [l, LAUGHED_HERE] : [l])).join('\n')
    return { order, text, laughs: laughsAt.length, worth: sceneStrength(own, laughsAt.length) / text.length }
  })
  const best = [...all].sort((a, b) => b.worth - a.worth || a.order - b.order)
  // A lot fills up in table order, so what fits is tried with one scene fewer
  // until it does.
  for (let n = best.length; n > 0; n--) {
    const lots = packed(
      best.slice(0, n).sort((a, b) => a.order - b.order),
      maxChars,
    )
    if (lots.length <= requests) return lots
  }
  return []
}

function packed(scenes: Array<{ text: string; laughs: number }>, maxChars: number) {
  const lots: Array<{ scenes: string[]; laughs: number }> = []
  let room = 0
  for (const { text, laughs } of scenes) {
    if (text.length > maxChars) continue
    if (text.length > room) {
      lots.push({ scenes: [], laughs: 0 })
      room = maxChars
    }
    const lot = lots[lots.length - 1]
    lot.scenes.push(text)
    lot.laughs += laughs
    room -= text.length
  }
  return lots
}

/** `picked` with the entries of `found` it does not hold yet, at most `limit`
 *  of them, quotes first. Nothing already picked is changed or dropped. */
export function addLaughedMoments(picked: ExtrasOutput, found: LaughedMoments, limit: number): ExtrasOutput {
  const quotes = [...picked.quotes]
  const jests = [...picked.jests]
  const exchanges: NonNullable<ExtrasOutput['exchanges']> = {}
  let room = limit
  for (const quote of found.quotes) {
    // Overlapping an earlier pick, even as a fuller copy, is not new.
    if (room > 0 && quotes.every((q) => appendNovelQuotes([q], [quote]).length === 2)) {
      quotes.push(quote)
      room--
    }
  }
  for (const jest of found.jests) {
    if (room > 0 && !jests.includes(jest) && !picked.gore.includes(jest)) {
      jests.push(jest)
      if (found.exchanges?.[jest]) exchanges[jest] = found.exchanges[jest]
      room--
    }
  }
  return keepExchanges({ ...picked, quotes, jests }, picked.exchanges, exchanges)
}
