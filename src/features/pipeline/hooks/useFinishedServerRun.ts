import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { takeUpRunSpend } from '@/features/providers'
import { getChronicle } from '@/features/library'
import { isStatus } from '@shared/engine/platform/apiClient'
import type { KeptWord } from '@shared/engine/pipeline/runSequence'
import type { RefinementState } from '@shared/engine/pipeline/types'
import { pageHeld } from '../lib/pageHold'
import { canLeavePage } from '../lib/refinementRun'
import type { ServerSide } from '../components/RefinementTool'
import type { RefinementActions } from './useRefinementState'

/** The run as the library has it: edited there since, or given a condensed
 *  version from another page. An entry that is gone leaves the run as it was. */
async function asInLibrary(run: RefinementState): Promise<RefinementState> {
  if (!run.savedChronicleId) return run
  const entry = await getChronicle(run.savedChronicleId).catch((err: Error) => {
    // Any other failure must not pass the older text off as the newest.
    if (isStatus(err, 404)) return null
    throw err
  })
  if (!entry?.chronicle.trim()) return run
  return {
    ...run,
    campaign: entry.campaign,
    sessionNumber: entry.sessionNumber,
    // Filed under a name since, it keeps it, whatever the page's boxes say.
    ownIdentity: run.ownIdentity || entry.campaign.trim() !== '',
    chronicle: entry.chronicle,
    extras: entry.extras ?? run.extras,
    condensed: entry.condensed ?? run.condensed,
    refusals: entry.refusals ?? run.refusals,
    savedFile: entry.savedFile,
    savedFileMark: entry.savedFileMark,
    // A passage put right or taken out since has been seen to.
    fallbacks: run.fallbacks?.filter(
      ({ replacementText: text }) => !text || !run.chronicle.includes(text) || entry.chronicle.includes(text),
    ),
  }
}

/** Put a run the server finished on this page, where it is read, exported and
 *  followed up like one that ran here. Never over work the page still holds. */
export function useFinishedServerRun({
  state,
  actions,
  server,
  name,
  onTold,
}: {
  state: RefinementState
  actions: RefinementActions
  server: ServerSide | undefined
  /** What the page's own chronicle is called. */
  name: string
  /** What the run said with nobody there. */
  onTold: (said: KeptWord[]) => void
}): void {
  const { finished, read, onShowing, onPassedOver } = server ?? {}
  const idle = state.status === 'idle'
  // Also while something is added to it, or when that went wrong.
  const chronicle = !idle
  const showing = chronicle ? state.serverRunId : undefined
  const empty = idle && !state.rawTranscript.trim()
  const askedFor = finished?.askedFor === true
  const watched = finished?.watched === true
  /** Whether the page may give way. The transcript the run was made from may:
   *  a page closed right after Begin comes back with it still in the form. A
   *  finished chronicle may once the library has it, nothing is open on it and
   *  no transcript waits for its place: for a run asked for, or for one that was
   *  being watched if no part of the chronicle is still missing. */
  const free = (run?: RefinementState) =>
    empty ||
    (idle && !!run && state.rawTranscript.trim() === run.rawTranscript.trim()) ||
    ((askedFor || (watched && canLeavePage(state))) && state.status === 'done' && !!state.savedChronicleId && !state.waitingTranscript && !pageHeld())
  const now = useRef({ free, actions, read, onShowing, onPassedOver, onTold })
  useEffect(() => {
    now.current = { free, actions, read, onShowing, onPassedOver, onTold }
  })

  useEffect(() => now.current.onShowing?.(showing, chronicle, name), [showing, chronicle, name])

  const id = finished?.id
  useEffect(() => {
    if (!id || id === showing) return
    let gone = false
    const refuse = () => {
      if (askedFor) {
        toast.message(
          pageHeld()
            ? 'An edit or a repair is still open on the chronicle here. Finish it, then open the other one again.'
            : 'This page still holds a transcript or a run of its own. Finish it or clear it, then open the other one again.',
        )
      }
      now.current.onPassedOver?.()
    }
    // A run of this page's own is never compared, only left alone.
    if (!idle && !now.current.free()) return refuse()
    void (async () => {
      try {
        const { run, spend, toTell } = await now.current.read!(id)
        const latest = await asInLibrary(run)
        if (gone) return
        // Asked again now: something may have been typed here meanwhile.
        if (!now.current.free(run)) return refuse()
        now.current.actions.hydrate({ ...latest, serverRunId: id })
        if (spend) takeUpRunSpend(spend)
        now.current.onTold(toTell ?? [])
      } catch (err) {
        if (gone) return
        toast.error(`That chronicle could not be opened: ${(err as Error).message}`)
        now.current.onPassedOver?.()
      }
    })()
    return () => {
      gone = true
    }
  }, [id, askedFor, watched, showing, idle, empty])
}
