import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isGone, type JobDetail, type JobSummary, type StartReforgeRequest } from '@shared/contracts/jobs'
import { hasResumableWork, reforgePhases } from '@shared/engine/pipeline/reforge'
import type { PhaseId } from '@shared/engine/pipeline/types'
import { emitChronicleLibraryChanged } from '@/features/library'
import { goesByItself, pauseRun, readRun, removeRun, resumeRun, startReforge, stopRun, useServerRuns } from '@/features/server-runs'
import { forgetStoppedInThePage, stoppedInThePage, type StoppedReforge } from '../lib/keptWork'

export const PHASE_LABEL: Partial<Record<PhaseId, string>> = {
  phase3_chronicle: 'Chronicle',
  phase4_extras: 'Extras',
  phase6_condense: 'Condense',
}

/** How far through all its steps a Reforge is, each counted alike. */
function progressOf(job: JobSummary, detail: JobDetail | null): { percent: number; label: string } {
  if (job.state === 'queued') return { percent: 0, label: 'Waiting: it starts when the run before it finishes.' }
  const phase = job.phase as PhaseId | null
  if (!phase) return { percent: 2, label: 'Starting…' }
  const steps = detail?.reforge ? reforgePhases(detail.reforge.config) : [phase]
  const part = job.total > 0 ? job.done / job.total : 0
  const percent = Math.round(((Math.max(0, steps.indexOf(phase)) + part) / steps.length) * 100)
  const at = job.total > 0 ? ` — chunk ${Math.min(job.done + 1, job.total)}/${job.total}` : '…'
  return { percent: Math.min(99, Math.max(2, percent)), label: `${PHASE_LABEL[phase] ?? phase}${at}` }
}

/** Another window showed it and cleared it away, or cancelled it. */
function endedElsewhere({ campaign, sessionNumber }: JobSummary): void {
  emitChronicleLibraryChanged()
  toast.info(`The Reforge of ${campaign || 'Untitled'}, session ${sessionNumber}, ended in another window. If it finished, it is in your library.`, { duration: Infinity })
}

/** Whether every part of it is there, so that only the saving is left. */
const isWritten = ({ run }: JobDetail): boolean => run.status === 'done'

/** The Reforge the server has: the one going, or one that stopped and can go
 *  on. `onDone` is given each finished one once, with whether this page saw it
 *  running; it is then taken off the list, being in the library. */
export function useReforgeJob(onDone: (done: JobDetail, watched: boolean) => void) {
  const { reforges } = useServerRuns()
  const [inThePage, setInThePage] = useState<StoppedReforge | null>(stoppedInThePage)
  const [detail, setDetail] = useState<JobDetail | null>(null)
  const going = reforges.find(goesByItself)
  const halted = reforges.find((j) => j.state !== 'done' && !goesByItself(j))
  const shown = going ?? halted

  // What a Reforge is made of is read once a step and once it stops.
  const wanted = shown && `${shown.id} ${shown.state} ${shown.phase}`
  useEffect(() => {
    if (!shown) return setDetail(null)
    let gone = false
    readRun(shown.id).then(
      (d) => void (gone || setDetail(d)),
      () => {
        // Its place in the list says enough to steer it by.
      },
    )
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  const mine = shown && detail?.id === shown.id ? detail : null

  useEffect(() => {
    const look = () => setInThePage(stoppedInThePage())
    window.addEventListener('storage', look)
    return () => window.removeEventListener('storage', look)
  }, [])

  const latest = useRef(onDone)
  useEffect(() => {
    latest.current = onDone
  })
  /** The ones this page saw going, as it last did. */
  const watched = useRef(new Map<string, JobSummary>())
  /** Shown or ended here already. */
  const handled = useRef(new Set<string>())
  useEffect(() => {
    const listed = new Set(reforges.map((j) => j.id))
    for (const [id, job] of watched.current) {
      if (listed.has(id)) continue
      watched.current.delete(id)
      if (!handled.current.has(id) && goesByItself(job)) endedElsewhere(job)
    }
    for (const job of reforges) {
      if (job.state !== 'done') {
        watched.current.set(job.id, job)
        continue
      }
      if (handled.current.has(job.id)) continue
      handled.current.add(job.id)
      void (async () => {
        try {
          latest.current(await readRun(job.id), watched.current.has(job.id))
          await removeRun(job.id)
        } catch (err) {
          if (isGone(err)) return endedElsewhere(job)
          toast.error(`A Reforge finished but could not be shown here: ${(err as Error).message} It is in your library.`, { duration: Infinity })
        }
      })()
    }
  }, [reforges])

  const clearAway = async ({ id, state }: JobSummary) => {
    handled.current.add(id)
    try {
      if (state !== 'stopped') await stopRun(id)
      await removeRun(id)
    } catch (err) {
      // Still there, so what becomes of it is still to be shown.
      handled.current.delete(id)
      throw err
    }
  }
  const discard = async () => {
    if (inThePage) {
      forgetStoppedInThePage()
      setInThePage(null)
    }
    if (!halted) return
    await clearAway(halted)
  }
  const stopped: StoppedReforge | null =
    halted && mine?.reforge
      ? {
          ...mine.reforge,
          campaign: halted.campaign,
          sessionNumber: halted.sessionNumber,
          written: isWritten(mine),
          reason: (isWritten(mine) && halted.reason === 'disk-full' ? 'The disk is full.' : mine.message) ?? (halted.state === 'interrupted' ? 'Tomes closed while it was running.' : 'Stopped.'),
        }
      : inThePage

  return {
    going: !!going,
    progress: going ? progressOf(going, mine) : null,
    stopped: going ? null : stopped,
    /** A new one takes the place of one that stopped, unless that one only
     *  has to be saved: it is the only copy. */
    start: async (what: Omit<Extract<StartReforgeRequest, { chronicleId: string }>, 'browser'> | Omit<Extract<StartReforgeRequest, { chronicleId?: undefined }>, 'browser'>) => {
      const { id } = await startReforge(what)
      // As it is by now: it may have been taken up again, or be this very one.
      const before = halted && halted.id !== id ? await readRun(halted.id).catch(() => null) : null
      if (before ? goesByItself(before) || isWritten(before) : halted) return
      await discard()
    },
    /** With nothing finished yet there is nothing to keep it for. */
    cancel: async () => {
      if (!going) return
      await pauseRun(going.id)
      const at = await readRun(going.id)
      if (isWritten(at) || hasResumableWork(at.reforge?.work)) {
        toast.info('Reforge cancelled. The finished work is kept — resume it from the Reforge panel.')
        return
      }
      await clearAway(at)
      toast.info('Reforge cancelled.')
    },
    resume: async () => {
      if (halted) return resumeRun(halted.id)
      if (!stoppedInThePage()) {
        setInThePage(null)
        throw new Error('This Reforge was already taken up or discarded in another window.')
      }
      const { sourceId, config, modelLabel, work } = inThePage!
      await startReforge({ kind: 'reforge', chronicleId: sourceId!, config, modelLabel, resumeFrom: work })
      forgetStoppedInThePage()
      setInThePage(null)
    },
    discard,
  }
}
