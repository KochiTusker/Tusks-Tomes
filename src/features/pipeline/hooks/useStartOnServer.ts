import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { estimateCalibration } from '@/features/providers'
import { writersOf, type RunSession } from '@/features/routing'
import { emitActiveProviderChanged } from '@/platform/lib/appEvents'
import type { OutputSelection, RefinementState } from '@shared/engine/pipeline/types'
import type { ServerSide } from '../components/RefinementTool'
import { reportSessionWarnings } from '../lib/refinementRun'
import type { RefinementActions } from './useRefinementState'

/** Begin, with server runs on: hand the transcript over and clear the form.
 *  Null with them off. */
export function useStartOnServer({
  state,
  actions,
  server,
  session,
  outputs,
  campaign,
  sessionNumber,
}: {
  state: RefinementState
  actions: RefinementActions
  server: ServerSide | undefined
  /** What the run is going to use, for its warnings. */
  session: RunSession | null
  outputs: OutputSelection
  campaign: string
  sessionNumber: number
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const [beginning, setBeginning] = useState(false)
  // Set at once, so that a second click cannot slip in before the next draw.
  const beginningRef = useRef(false)
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  })
  const start = server?.start
  if (!start) return null

  const begin = async () => {
    if (beginningRef.current) return
    beginningRef.current = true
    setBeginning(true)
    setProblem(null)
    try {
      reportSessionWarnings(session)
      await start({
        transcript: state.rawTranscript,
        played: state.played,
        campaign,
        sessionNumber,
        outputs,
        funnyMoments: state.funnyMoments,
        writers: session ? writersOf(session) : '',
        estimateFactor: estimateCalibration()?.factor,
      })
      // Unless another session was put in the box meanwhile.
      if (latest.current.rawTranscript === state.rawTranscript) actions.clearPage()
    } catch (err) {
      const { message } = err as Error
      setProblem(message)
      // It may be that the AI has changed: the page looks again.
      emitActiveProviderChanged()
      // Retry on a failed run's own screen has no form to say it beside.
      if (state.status !== 'idle') toast.error(message)
    } finally {
      beginningRef.current = false
      setBeginning(false)
    }
  }

  return { begin, problem, beginning, cannotBegin: beginning || (!outputs.chronicle && !outputs.extras) }
}
