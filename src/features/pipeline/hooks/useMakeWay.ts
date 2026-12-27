// A transcript sent over while a finished chronicle is still on the page takes
// its place, once that chronicle is in the library. In the Desk look only:
// today's look leaves the finished one until Start over.
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { RefinementState } from '@shared/engine/pipeline/types'
import { DESK } from '@/platform/lib/look'
import { usePageHeld } from '../lib/pageHold'
import { canLeavePage } from '../lib/refinementRun'
import type { RefinementActions } from './useRefinementState'

/** For the page that writes the chronicle, with its own copy of the run: a
 *  second copy clearing the page while that one saves would leave the two
 *  showing different runs. */
export function useMakeWay(state: RefinementState, actions: RefinementActions): void {
  const { status, waitingTranscript, waitingUntilAsked, savedChronicleId } = state
  const held = usePageHeld()
  /** The transcript the user was told is waiting. */
  const said = useRef<string | null>(null)

  useEffect(() => {
    if (!waitingTranscript || status === 'idle') return
    const next = DESK ? 'Add the next session' : 'Start over'
    if (status !== 'done') {
      if (said.current === waitingTranscript) return
      said.current = waitingTranscript
      const until =
        status === 'error'
          ? `when you press ${DESK ? 'Clear this page' : 'Reset'}`
          : `once this chronicle is finished and you press ${next}`
      toast.message(`Your new transcript is waiting. It opens ${until}.`)
      return
    }
    if (!savedChronicleId) return
    if (DESK && !held && !waitingUntilAsked && canLeavePage(state)) return actions.openWaiting()
    if (said.current === waitingTranscript) return
    said.current = waitingTranscript
    const until = !DESK || waitingUntilAsked
      ? `when you press ${next}`
      : held
        ? 'once what you have open on this chronicle is finished'
        : 'once the missing parts of this chronicle are repaired, or when you press Add the next session'
    toast.message(`Your new transcript is waiting. It opens ${until}.`)
  }, [state, status, waitingTranscript, waitingUntilAsked, savedChronicleId, held, actions])
}
