// What this browser keeps of a chronicle or a caption file once Tomes itself
// has restarted. Only a run that was under way is cleared: it stopped, and a
// chronicle's resumes from its checkpoint on disk. Anything else may have its
// only copy here: words pasted and not begun, a result nobody has taken yet, a
// run that failed before its first checkpoint, or one that waits for an answer.
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import { waitingOpened } from './refinementRun'

const KEPT = ['idle', 'error', 'done', 'phase6_condense', 'awaiting_dm', 'awaiting_outputs']

/** The record as it should now read, or null for nothing. */
export function keptAfterRestart(raw: string | null): string | null {
  if (!raw) return null
  try {
    const state = JSON.parse(raw) as RefinementState
    if (KEPT.includes(state.status)) return raw
    if (!state.waitingTranscript) return null
    // The transcript that waited behind that run is next.
    const { campaign, sessionNumber } = state
    return JSON.stringify({ ...initialRefinementState, campaign, sessionNumber, ...waitingOpened(state) })
  } catch {
    return null
  }
}
