// The steps of a run as the page names them: what is done, what is going on
// and what is still to come.
import type { OutputSelection, PhaseId } from '@shared/engine/pipeline/types'

export const STEP_NAMES: Record<PhaseId, string> = {
  phase1_ground: 'Grounding names in your lore',
  phase2_audit: 'Checking for questions',
  phase3_chronicle: 'Writing the chronicle',
  phase5_polish: 'Polishing the chronicle',
  phase4_extras: 'Collecting quotes and moments',
  phase6_condense: 'Condensing the chronicle',
}

/** Where a run is: a step of its own, waiting for the DM's answers, or written
 *  and not saved yet. Null before the first. */
export type RunPlace = PhaseId | 'answers' | 'saving' | null

export type Step = { name: string; state: 'done' | 'now' | 'to-come' }

export function stepsOf({
  at,
  outputs,
  polishes = false,
}: {
  at: RunPlace
  /** What it is to write, once that is settled. */
  outputs?: OutputSelection | null
  /** Only a chronicle written on this computer gets a polishing step. */
  polishes?: boolean
}): Step[] {
  const shorter = !!outputs && ((outputs.condensed && outputs.condensePercentage > 0) || !!outputs.quickRecap)
  // Before the run itself has been read, its step can say it is past the choice.
  const chosen = !!outputs || (at !== null && !['phase1_ground', 'phase2_audit', 'answers'].includes(at))
  const places: [Exclude<RunPlace, null> | 'writing', string, boolean][] = [
    ['phase1_ground', STEP_NAMES.phase1_ground, true],
    ['phase2_audit', STEP_NAMES.phase2_audit, true],
    ['answers', 'Your answers', true],
    ['writing', 'Writing what you choose', !chosen],
    ['phase3_chronicle', STEP_NAMES.phase3_chronicle, !!outputs?.chronicle],
    ['phase5_polish', STEP_NAMES.phase5_polish, polishes && !!outputs?.chronicle],
    ['phase4_extras', STEP_NAMES.phase4_extras, !!outputs?.extras],
    ['phase6_condense', STEP_NAMES.phase6_condense, shorter],
    ['saving', 'Saving it to your library', false],
  ]
  // The step it is in is always listed, whatever was asked for.
  const listed = places.filter(([id, , asked]) => asked || id === at)
  const now = listed.findIndex(([id]) => id === at)
  return listed.map(([, name], i) => ({ name, state: i < now ? 'done' : i === now ? 'now' : 'to-come' }))
}
