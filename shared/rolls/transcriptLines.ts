// A transcript as lines with a speaker, whether it is a recording's captions
// or the text saved with a chronicle. Tomes tags a line "[Speaker] words"; a
// pasted transcript may say "(Speaker) words" or "Speaker: words" instead, often
// with the time in front. A line without a tag carries on the speaker before it.

import { stripTranscriptMarkers } from '../contracts/transcriptMarkers.js'
import type { UntimedLine } from './clock.js'

const OWN_TAG = /^\s*\[([^\]]{1,120})\]:?\s*(.*)$/
const PASTED_TAGS = [/^\s*\(([^)]{1,120})\):?\s+(.*)$/, /^\s*([^\s:][^:]{0,60}):\s+(.*)$/]

/** "[00:01:02]", "(1:02)", "00:01:02 -" or "[0:01 - 0:04]" before the words. */
const TIME = String.raw`\d{1,2}:\d\d(?::\d\d)?(?:[.,]\d{1,3})?`
const LINE_TIME = new RegExp(String.raw`^\s*[[(]?${TIME}(?:\s*(?:-->|[-–—])\s*${TIME})?[\])]?(?:\s*[-–—])?(?=\s|$)\s*`)

/** A line or two can begin with an hour somebody said, one caption above all;
 *  most of a transcript only with a time. */
function withoutLineTimes(lines: readonly string[]): readonly string[] {
  const timed = lines.filter((l) => LINE_TIME.test(l)).length
  return timed > 2 && timed > lines.length / 2 ? lines.map((l) => l.replace(LINE_TIME, '')).filter(Boolean) : lines
}

/** "(laughs)" and "Wait:" look like tags too, but people speak repeatedly. In a
 *  text tagged another way "[laughs]" is no name either. */
function tagIn(lines: readonly string[]): RegExp | null {
  const tagged = (tag: RegExp) => lines.flatMap((l) => tag.exec(l)?.[1] ?? [])
  const own = tagged(OWN_TAG).length
  const pasted = PASTED_TAGS.find((tag) => {
    const names = tagged(tag)
    return names.length > own && names.length > lines.length / 2 && new Set(names).size <= names.length / 2
  })
  return pasted ?? (own > 0 ? OWN_TAG : null)
}

export function transcriptLines(text: string): UntimedLine[] {
  const raw = withoutLineTimes(text.split(/\r?\n/).map(stripTranscriptMarkers).filter(Boolean))
  const tag = tagIn(raw)
  let speaker: string | null = null
  return raw.flatMap((line) => {
    const tagged = tag?.exec(line)
    if (tagged) speaker = tagged[1].trim()
    const words = tagged ? tagged[2] : line
    return words ? [{ speaker, text: words }] : []
  })
}
