// A track's transcription, as the lines the transcript shows.
//
// The engine answers in segments, and a segment is not always a line somebody
// said: one can hold talk from minutes apart, and one can end in the middle
// of a sentence. The live run, the rebuild from disk and the loudness pass
// all take their lines from `linesOf`, so they agree on every line's times.

import type { Segment, Word } from './invoke.js'

/**
 * Maximum silence (ms) between consecutive Whisper words before we treat
 * them as separate spoken moments. 2s is loose enough to keep natural
 * sentence-internal pauses together, tight enough to break across
 * "speaker stopped talking, came back later" gaps.
 */
const SEGMENT_SPLIT_GAP_MS = 2000

/** Two lines this close are one person carrying on. */
const CARRIES_ON_MS = 3000
/** A word this close to the line it opens keeps its own time. */
const SAME_BREATH_MS = 500

/** Words that open a sentence and cannot close one: "I'm", "they", "it's". */
const OPENERS = new Set(
  "i i'm i'll i've i'd you're you'll you've he he's he'll she she's she'll it's it'll we we're we'll we've they they're they'll they've that's there's".split(' '),
)
/** Words that seldom close one. Enough of a sign only before a long silence,
 *  and only when the line they would open goes on in small letters. */
const LEADS_ON = new Set([...OPENERS, ...'you it the my your our their and but if because'.split(' ')])
/** "Neither am I", "so did they": after one of these the word does close it. */
const TURNS_ROUND = new Set(
  "am are is was were do does did don't doesn't didn't have has had can can't could couldn't will won't would wouldn't shall should shouldn't might must than and".split(' '),
)

const bare = (word: string): string => word.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}']/gu, '')

/**
 * Split a Whisper segment into one or more sub-segments at any
 * word-to-word silence gap longer than SEGMENT_SPLIT_GAP_MS. Re-derives
 * the sub-segment's start/end from the first/last word of each cluster
 * so timestamps reflect when the speaker was actually talking. Returns
 * the original segment unchanged if it has no word timings or no gap
 * exceeds the threshold.
 */
function splitSegmentByGaps(segment: Segment): Segment[] {
  if (!segment.words || segment.words.length === 0) return [segment]
  const groups: Word[][] = []
  let current: Word[] = []
  for (const word of segment.words) {
    if (current.length > 0) {
      const last = current[current.length - 1]
      if (word.startMs - last.endMs > SEGMENT_SPLIT_GAP_MS) {
        groups.push(current)
        current = []
      }
    }
    current.push(word)
  }
  if (current.length > 0) groups.push(current)
  if (groups.length <= 1) return [segment]
  return groups.map((words) => ({
    startMs: words[0].startMs,
    endMs: words[words.length - 1].endMs,
    text: words.map((w) => w.text).join(' ').trim(),
    words,
    confidence: segment.confidence,
  }))
}

/**
 * Whether the last word of `line` is really the first of `next`. The words of
 * some engines carry no punctuation while the line's text does, so the text is
 * what says where a sentence ends. A text that doesn't end on that word, or
 * that has other words when no other was timed, is left as it is.
 */
function opensNext(line: Segment, next: Segment, acrossSilence: boolean): boolean {
  const last = line.words.at(-1)
  const texts = line.text.trim().split(/\s+/)
  const written = texts[texts.length - 1]
  if ((texts.length === 1) !== (line.words.length === 1)) return false
  if (!last || next.words.length === 0 || /[.?!…]["'”’]?$/.test(written)) return false
  const word = bare(last.text)
  if (word !== bare(written)) return false
  const goesOn = OPENERS.has(word) || (acrossSilence && LEADS_ON.has(word) && /^(\p{Ll}|I\b)/u.test(next.text))
  if (!goesOn || (!acrossSilence && next.startMs - last.endMs > CARRIES_ON_MS)) return false
  return !TURNS_ROUND.has(bare(line.words.at(-2)?.text ?? ''))
}

/** `line` without its last word (null when that was all of it), and `next` with it. */
function moveLastWord(line: Segment, next: Segment): [Segment | null, Segment] {
  const word = line.words[line.words.length - 1]
  const [, left, written] = /^(.*?)(\S+)$/s.exec(line.text.trim())!
  const startMs = next.startMs - word.endMs <= SAME_BREATH_MS ? Math.min(word.startMs, next.startMs) : next.startMs
  const opened: Segment = {
    ...next,
    startMs,
    text: `${written} ${next.text}`,
    words: [{ ...word, startMs, endMs: Math.max(startMs, Math.min(word.endMs, next.startMs)) }, ...next.words],
  }
  const words = line.words.slice(0, -1)
  if (words.length === 0) return [null, opened]
  const from = Math.min(line.startMs, words[0].startMs)
  return [{ ...line, startMs: from, endMs: words[words.length - 1].endMs, text: left.trim(), words }, opened]
}

/**
 * The lines of one track's result, in order: each segment split at its long
 * silences, and a word left hanging on the end of a line ("... and then I")
 * given back to the line it opens. Only whole words move, and only to the
 * same speaker's next line.
 */
export function linesOf(segments: Segment[]): Segment[] {
  const lines: Array<Segment | null> = []
  for (const segment of segments) {
    splitSegmentByGaps(segment).forEach((part, i) => {
      const before = lines.at(-1)
      if (before && opensNext(before, part, i > 0)) {
        const [left, opened] = moveLastWord(before, part)
        lines[lines.length - 1] = left
        lines.push(opened)
      } else lines.push(part)
    })
  }
  return lines.filter((line): line is Segment => line !== null)
}
