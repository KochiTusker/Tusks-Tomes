// The checks on a Condense (Phase 6) result: far too short to be real, well
// over the length the user picked on the slider, or a quick recap to read over.
import { toast } from 'sonner'
import type { CondenseOutput } from '@shared/engine/pipeline/types'
import { condensedWords, isFarTooShort, isFarTooLong } from '@shared/engine/pipeline/condenseChecks'

/** Surface a toast when Phase 6 condense output is catastrophically short.
 *  Called after every completePhase6() — the four call sites (happy path
 *  + two resume paths + the standalone runCondense button) all run this. */
export function warnIfCondenseShort(condensed: CondenseOutput | null | undefined): void {
  const wc = condensedWords(condensed)
  if (isFarTooShort(wc)) {
    toast.warning(
      `The short version came out at only ${wc} ${wc === 1 ? 'word' : 'words'}, so the AI probably stopped early. ` +
        'The chronicle itself is safe. To try again, choose Write the short version again under More.',
      { duration: 12_000 },
    )
  }
}

/** A quick recap that came back empty, or that still uses a name the chronicle
 *  does not after being asked twice. */
export function warnAboutQuickRecap({ written, unknownNames }: { written: boolean; unknownNames: string[] }): void {
  if (!written) {
    toast.warning('The AI returned no quick recap. The chronicle is safe: press Quick recap to ask again.', { duration: 12_000 })
  } else if (unknownNames.length > 0) {
    toast.warning(
      `The quick recap uses ${unknownNames.map((n) => `"${n}"`).join(', ')}, which the chronicle does not. Check it before you share it.`,
      { duration: 12_000 },
    )
  }
}

/** v1.1.0 — symmetric overshoot warning. Pairs with warnIfCondenseShort.
 *  The user picks a target word count via the Condense Slider; if the
 *  model returns >1.5× that target, we surface a toast so the user can
 *  rerun at a tighter slider position. Target=0 (legacy callers without
 *  a slider) disables the check. */
export function warnIfCondenseOvershoot(
  condensed: CondenseOutput | null | undefined,
  targetWordCount: number,
): void {
  const wc = condensedWords(condensed)
  if (isFarTooLong(wc, targetWordCount)) {
    const pct = Math.round((wc / targetWordCount) * 100)
    toast.warning(
      `The short version came out at ${wc.toLocaleString()} words, about ${pct}% of the ` +
        `${targetWordCount.toLocaleString()} you asked for. You can edit it, or choose a shorter length and write it again.`,
      { duration: 12_000 },
    )
  }
}
