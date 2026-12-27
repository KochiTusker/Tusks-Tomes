import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { emitChronicleLibraryChanged, getChronicle, sessionName } from '@/features/library'
import { DESK } from '@/platform/lib/look'
import { isGone, type FollowUp } from '@shared/contracts/jobs'
import type { KeptWord } from '@shared/engine/pipeline/runSequence'
import type { RefinementState } from '@shared/engine/pipeline/types'
import type { ServerSide } from '../components/RefinementTool'
import type { RefinementActions } from './useRefinementState'

const READY: Record<FollowUp, { here: string; elsewhere: string }> = {
  extras: {
    here: 'Extras generated — quotes, jests, and gore tabs are now available.',
    elsewhere: 'the extras are ready, with the chronicle in your library.',
  },
  condensed: {
    here: DESK ? 'The short version is ready.' : 'Condense complete — see the Condensed tab.',
    elsewhere: 'the short version is ready, with the chronicle in your library.',
  },
  quickRecap: {
    here: 'Quick recap ready — see its tab.',
    elsewhere: 'the quick recap is ready, with the chronicle in your library.',
  },
}

/** Extras, Condense and the quick recap asked for on a finished chronicle. The
 *  server makes them and puts them in the chronicle's library entry; the page
 *  asks, shows that one is on its way, and takes the entry's when it is done. */
export function useFollowUpPhases({
  state,
  stateRef,
  actions,
  server,
  saveNow,
  onTold,
}: {
  state: RefinementState
  stateRef: RefObject<RefinementState>
  actions: RefinementActions
  server: ServerSide | undefined
  /** Try again to put this chronicle in the library. */
  saveNow: () => void
  /** What the server had to say with nobody there. */
  onTold: (said: KeptWord[]) => void
}) {
  const [asking, setAsking] = useState<FollowUp | null>(null)
  const id = state.savedChronicleId
  const all = server?.followUps ?? []
  const going = (kind: FollowUp) =>
    asking === kind || all.some((j) => j.kind === kind && j.chronicleId === id && (j.state === 'running' || (j.state === 'queued' && !j.held)))

  const ask = async (kind: FollowUp) => {
    if (going(kind)) return
    if (!server || !id) {
      saveNow()
      toast.error('This chronicle is not in your library yet. Tomes is trying to save it again; press this once it says it is saved.')
      return
    }
    setAsking(kind)
    try {
      await server.startFollowUp({
        kind,
        chronicleId: id,
        // 0% on the slider means no condensed version; its button asks for one.
        condensePercentage: state.outputSelection.condensePercentage || undefined,
        funnyMoments: state.funnyMoments,
      })
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAsking(null)
    }
  }

  /** Bring what the library entry has been given to the chronicle here. */
  const takeUp = useCallback(
    async (chronicleId: string) => {
      if (stateRef.current.savedChronicleId !== chronicleId) return false
      const entry = await getChronicle(chronicleId)
      if (stateRef.current.savedChronicleId !== chronicleId) return false
      if (entry.extras) actions.completePhase4(entry.extras)
      if (entry.condensed) actions.completePhase6(entry.condensed)
      if (entry.refusals) actions.setRefusals(entry.refusals)
      return true
    },
    [actions, stateRef],
  )

  const latest = useRef({ server, takeUp, onTold, actions })
  useEffect(() => {
    latest.current = { server, takeUp, onTold, actions }
  })
  /** The ones seen here and not yet over, by the chronicle each is for. */
  const watched = useRef(new Map<string, string>())
  const handled = useRef(new Set<string>())
  useEffect(() => {
    const { server, takeUp, onTold, actions } = latest.current
    const listed = new Set(all.map((j) => j.id))
    for (const [jobId, chronicleId] of watched.current) {
      if (listed.has(jobId)) continue
      // Another tab saw it finish and cleared it away.
      watched.current.delete(jobId)
      if (!handled.current.has(jobId)) takeUp(chronicleId).catch(() => {})
    }
    for (const job of all) {
      watched.current.set(job.id, job.chronicleId!)
      if (job.state !== 'done' || handled.current.has(job.id)) continue
      handled.current.add(job.id)
      void (async () => {
        try {
          // Another tab may clear it away first; the library has it all the same.
          const { run, toTell } = await server!.read(job.id).catch((err: unknown) => {
            if (isGone(err)) return { run: null, toTell: undefined }
            throw err
          })
          const here = await takeUp(job.chronicleId!)
          if (here) {
            if (run?.fallbacks?.length) actions.setFallbacks((before) => [...before, ...run.fallbacks!])
            onTold(toTell ?? [])
          }
          emitChronicleLibraryChanged()
          const kind = job.kind as FollowUp
          const empty = kind === 'quickRecap' && run && !run.condensed?.quickRecap
          if (!empty) toast.success(here ? READY[kind].here : `${sessionName(job)}: ${READY[kind].elsewhere}`)
          else if (!here) onTold(toTell ?? [])
          await server!.forget(job.id)
        } catch (err) {
          toast.error(`What was added to ${sessionName(job)} could not be shown here: ${(err as Error).message} It is in your library.`)
        }
      })()
    }
    // `all` is a new array each draw; the server's own list is not.
  }, [server?.followUps])

  return {
    condensing: going('condensed') ? ('condensed' as const) : going('quickRecap') ? ('quickRecap' as const) : null,
    runCondense: () => void ask('condensed'),
    runQuickRecap: () => void ask('quickRecap'),
    generatingExtras: going('extras'),
    runExtrasOnly: () => void ask('extras'),
  }
}
