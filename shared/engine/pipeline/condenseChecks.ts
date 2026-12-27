// When a Condense result is worth a look: far too short to be real, well over
// the length the user picked, or a quick recap that is empty or uses a name the
// chronicle does not. The page says so (condenseWarnings.ts), and a run nobody
// watches keeps only these for later.
import type { CondenseOutput } from './types.js'
import type { RunNotice } from './runSequence.js'

/** Phase 6 condense catastrophic-floor — the condense target is now dynamic
 *  (whichever is SHORTER of 2,000 words OR 25% of the chronicle word count;
 *  see `phase6CondenseParts` in `shared/engine/pipeline/prompts.ts`), so a fixed floor no
 *  longer makes sense. We keep a low absolute floor only to catch the case
 *  where the model produced almost nothing (≤ 200 wc) — that's a sign of an
 *  outright failure (truncated response, malformed JSON parsed empty), not
 *  the legitimate "short condense for a short chronicle" path. */
export const CONDENSE_FLOOR_WC = 200

/** v1.1.0 — symmetric overshoot ratio. If the model returns more than this
 *  multiple of the user's slider-picked target, fire a warning. Matched to
 *  the prompt's ±10% tolerance — a 1.5× output is 50% over and clearly off
 *  contract. Lower than 1.5 would false-positive on borderline cases (the
 *  model is trusted to interpret "approximately N words" liberally); much
 *  higher and the warning rarely fires on genuine overshoots. */
export const CONDENSE_OVERSHOOT_RATIO = 1.5

export const condensedWords = (condensed: CondenseOutput | null | undefined): number =>
  (condensed?.narrative ?? '').split(/\s+/).filter(Boolean).length

/** One that is empty is no result at all, and said elsewhere. */
export const isFarTooShort = (words: number): boolean => words > 0 && words < CONDENSE_FLOOR_WC

/** A target of 0 is none. */
export const isFarTooLong = (words: number, target: number): boolean =>
  target > 0 && words > target * CONDENSE_OVERSHOOT_RATIO

/** Whether a finished step said something the user should look into. */
export function isWorthChecking(notice: RunNotice): boolean {
  if (notice.type === 'dice_stayed' || notice.type === 'model_replaced') return true
  if (notice.type === 'quick_recap') return !notice.written || notice.unknownNames.length > 0
  if (notice.type !== 'condensed') return false
  const words = condensedWords(notice.condensed)
  return isFarTooShort(words) || isFarTooLong(words, notice.targetWordCount)
}
