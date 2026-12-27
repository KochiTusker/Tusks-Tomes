// Where the chronicle in hand has got to, for a page that points at it
// without showing it.
import { LS_CAMPAIGN, LS_SESSION } from '@/features/providers'
import { DESK } from '@/platform/lib/look'
import { useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { toAsk } from '@shared/engine/pipeline/types'
import { usePageHeld } from '../lib/pageHold'
import { canLeavePage, isRunningPhaseId, runIdentity } from '../lib/refinementRun'
import { useRefinementState } from './useRefinementState'

export type RunStage = 'empty' | 'loaded' | 'writing' | 'questions' | 'choosing' | 'stopped' | 'done'

export interface CurrentRun {
  stage: RunStage
  campaign: string
  sessionNumber: number
  /** Whether an AI left part of its chronicle out, and nobody has had it
   *  written again yet. */
  missing: boolean
  /** Questions the audit asked, while they wait for an answer. */
  questions: number
  /** The library's id for a chronicle that was finished before Extras or the
   *  short version stopped. */
  savedId: string | null
  /** The run on the server this chronicle came from, if one did. */
  serverRunId: string | null
  /** Clears the finished chronicle and moves on to the next session number.
   *  Null until that chronicle is in the library with nothing left to repair,
   *  and while an edit or a repair is open on it. */
  startNext: (() => void) | null
}

export function useCurrentRun(): CurrentRun {
  const { state, actions } = useRefinementState()
  const held = usePageHeld()
  const [pageCampaign] = useLocalStorage<string>(LS_CAMPAIGN, '')
  const [pageSessionNumber, setPageSessionNumber] = useLocalStorage<number>(LS_SESSION, 1)
  const { status, rawTranscript, chronicle, savedChronicleId, dmQuestions } = state
  const identity = runIdentity(state, { campaign: pageCampaign, sessionNumber: pageSessionNumber })

  const stage = ((): RunStage => {
    if (status === 'done') return 'done'
    if (status === 'error') return 'stopped'
    if (status === 'awaiting_dm') return 'questions'
    if (status === 'awaiting_outputs') return 'choosing'
    // The chronicle can be read while its short version is made, and stays so
    // if the page was reloaded part way through that. A run still on that step
    // has not put it in the library, and in Desk the page shows its progress.
    if (status === 'phase6_condense') return chronicle.trim() && !(DESK && !savedChronicleId && state.currentPhase === status) ? 'done' : 'writing'
    if (isRunningPhaseId(status)) return 'writing'
    return rawTranscript.trim() ? 'loaded' : 'empty'
  })()

  return {
    stage,
    ...identity,
    missing: (state.refusals ?? []).some((r) => r.phase === 'phase3_chronicle' && !r.repaired),
    questions: toAsk(dmQuestions).length,
    savedId:
      stage === 'stopped' && (state.currentPhase === 'phase4_extras' || state.currentPhase === 'phase6_condense')
        ? (savedChronicleId ?? null)
        : null,
    serverRunId: state.serverRunId ?? null,
    startNext:
      canLeavePage(state) && !held
        ? () => {
            actions.clearPage()
            // An older session, reforged or carried on, leaves the page's
            // number where it is.
            if (identity.sessionNumber === pageSessionNumber && identity.campaign.trim() === pageCampaign.trim())
              setPageSessionNumber((n) => Math.min(9999, n + 1))
          }
        : null,
  }
}
