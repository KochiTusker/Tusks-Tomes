// Where a saved run goes on from. It is worked out from what the run has
// finished rather than kept beside it, so a run stopped at any moment, by a
// pause or by the power going, picks up at the first thing it does not have.

import { planContinue, type ContinueResume } from '../../../../shared/engine/pipeline/continuePlan.js'
import type { RefinementState } from '../../../../shared/engine/pipeline/types.js'

export type NextStep =
  | { do: 'ground' }
  | { do: 'audit' }
  /** The DM's questions are next, which only a person can take further. */
  | { do: 'ask' }
  /** Part-way through a phase that keeps its finished parts. */
  | { do: 'resume'; phase: 1 | 3 | 4 }
  | { do: 'write'; done?: ContinueResume }
  /** Everything is written; it goes to the library. */
  | { do: 'save' }

export function nextStep(progress: RefinementState): NextStep {
  const { status, currentPhase, groundedTranscript, chronicle, extras, partialOutput } = progress
  if (status === 'done') return { do: 'save' }
  if (status === 'awaiting_dm') return { do: 'ask' }
  if (status === 'awaiting_outputs') return { do: 'write' }

  const partWay = partialOutput.length > 0
  if (!groundedTranscript) return currentPhase && partWay ? { do: 'resume', phase: 1 } : { do: 'ground' }
  if (currentPhase === 'phase3_chronicle' && partWay) return { do: 'resume', phase: 3 }
  if (currentPhase === 'phase4_extras' && partWay && !extras) return { do: 'resume', phase: 4 }

  // A chronicle finished a moment before the run stopped still wants polishing.
  const polishNext = currentPhase === 'phase3_chronicle' && chronicle.trim() !== ''
  const plan = planContinue(polishNext ? { ...progress, currentPhase: 'phase5_polish' } : progress)
  if (plan?.kind === 'audit') return { do: 'audit' }
  if (plan?.kind === 'outputs') return { do: 'write', done: plan.resume }
  return { do: 'write', done: { chronicle, polishPending: false, extrasDone: true, condensedDone: true, quickRecapDone: true, condensed: progress.condensed } }
}

/** The same for something added to a finished chronicle: one output, from what
 *  the library has. */
export function nextStepOfFollowUp(progress: RefinementState): NextStep {
  const { status, currentPhase, partialOutput, chronicle, condensed } = progress
  if (status === 'done') return { do: 'save' }
  if (currentPhase === 'phase4_extras' && partialOutput) return { do: 'resume', phase: 4 }
  return { do: 'write', done: { chronicle, polishPending: false, extrasDone: false, condensedDone: false, quickRecapDone: false, condensed } }
}
