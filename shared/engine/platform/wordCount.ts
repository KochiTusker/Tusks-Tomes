// Word-count utility used by:
//   - <CondenseSlider /> live-preview ("X% ≈ Y words" estimate).
//   - sessions.ts session-build-time target computation for Phase 6.
//
// Whitespace-split, filter empty. Same shape as splitWords() in
// transcriptCleanup.ts (intentional duplication: this utility is a pure
// public-facing primitive, the cleanup version handles a richer token
// model for its own internals).

import type { SessionLength } from '../../contracts/chronicleLibrary.js'
import { withoutCueTimes } from '../../contracts/captions.js'
import { transcriptLines } from '../../rolls/transcriptLines.js'

export function countWords(text: string): number {
  if (!text) return 0
  return text.split(/\s+/).filter(Boolean).length
}

/** Compute the target word count for a Phase 6 condense pass, given the
 *  chronicle's word count and the user's chosen percentage from the
 *  Condense Slider (0-100 in 5% increments). Returns the rounded
 *  integer the prompt should target. */
export function computeCondenseTarget(chronicleWordCount: number, percentage: number): number {
  if (chronicleWordCount <= 0 || percentage <= 0) return 0
  if (percentage >= 100) return chronicleWordCount
  return Math.round((chronicleWordCount * percentage) / 100)
}

/** Split a whole-output condense target across one chunk by its share of the
 *  total. Phase 6 condenses per-chunk and concatenates the results, so each
 *  chunk must target only its proportional slice — otherwise the total scales
 *  with the (provider/model-dependent) chunk count and the same slider value
 *  yields different lengths on different providers.
 *
 *  Returns the passed-through target unchanged when there's nothing to split
 *  (no target, or zero total) so single-chunk and legacy callers are
 *  byte-identical. Always at least 1 word for a non-empty target. */
export function proportionalChunkTarget(
  targetWordCount: number | undefined,
  chunkChars: number,
  totalChars: number,
): number | undefined {
  if (!targetWordCount || targetWordCount <= 0) return targetWordCount
  if (totalChars <= 0) return targetWordCount
  return Math.max(1, Math.round(targetWordCount * (chunkChars / totalChars)))
}

/** The words people said in a transcript. Speaker tags and caption times are
 *  left out: in a transcript Tomes made they are a third of all the "words",
 *  and in a pasted one there may be none. */
export const spokenWords = (transcript: string): number =>
  transcriptLines(withoutCueTimes(transcript)).reduce((sum, { text }) => sum + countWords(text), 0)

/** Words of chronicle for each word spoken, before this install has finished
 *  sessions of its own to go by. The one long session measured this way (24
 *  December 2026, nearly five hours) gave 0.77. Sixteen older runs, counted
 *  with their tags and times, gave 0.39 of that larger count, which is roughly
 *  0.6 of the words spoken. This sits between the two. */
export const CHRONICLE_WORDS_PER_SPOKEN_WORD = 0.7

/** How many finished sessions an estimate goes by. */
export const SESSIONS_TO_LEARN_FROM = 5

/** Whether a finished session says anything about the next one: not a snippet,
 *  and not a chronicle that was cut down or belongs to more than its transcript. */
export function isTypicalLength({ spoken, chronicle }: SessionLength): boolean {
  const ratio = chronicle / spoken
  return spoken >= 1000 && ratio >= 0.2 && ratio <= 2
}

/** How long the chronicle of a transcript should be. How much of an evening
 *  ends up in the story depends on the table and the model, so it goes by the
 *  sessions this install finished last, the middle one of them and the figure
 *  above: one odd session can't throw it. */
export function estimateChronicleWords(spoken: number, finished: readonly SessionLength[]): number {
  const ratios = finished.filter(isTypicalLength).slice(0, SESSIONS_TO_LEARN_FROM).map((s) => s.chronicle / s.spoken)
  const sorted = [CHRONICLE_WORDS_PER_SPOKEN_WORD, ...ratios].sort((a, b) => a - b)
  const middle = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2
  return Math.round(spoken * middle)
}

/** An estimate as it is shown, to two figures: more would promise too much. */
export const roughly = (words: number): string => Number(words.toPrecision(2)).toLocaleString()
