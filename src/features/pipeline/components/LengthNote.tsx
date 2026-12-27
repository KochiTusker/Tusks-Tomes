import type { ChronicleLength } from '@/features/library'
import { computeCondenseTarget, roughly } from '@shared/engine/platform/wordCount'
import type { OutputSelection } from '@shared/engine/pipeline/types'

/** Below this there is no session to speak of, only a snippet. */
const LEAST_WORDS = 200

/** How long what is about to be written should be. */
export function LengthNote({ length: { words, learntFrom }, outputs }: { length: ChronicleLength; outputs: OutputSelection }) {
  if (!outputs.chronicle || words < LEAST_WORDS) return null
  const condensed = outputs.condensed ? computeCondenseTarget(words, outputs.condensePercentage) : 0
  return (
    <p className="text-xs text-muted-foreground">
      The chronicle should be about {roughly(words)} words
      {condensed > 0 && <>, and the condensed version about {roughly(condensed)}</>}.{' '}
      {learntFrom === 0
        ? 'This is a first guess: it gets closer as you finish sessions.'
        : learntFrom === 1
          ? 'That goes partly by a session you finished.'
          : `That goes by ${learntFrom} sessions you finished.`}
    </p>
  )
}
