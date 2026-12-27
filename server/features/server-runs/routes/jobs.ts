// /api/jobs: the chronicle runs the server does by itself, with the
// transcriptions beside them in the list. Mounted behind the loopback gate,
// reads included: a run holds the session's text and spends the user's money,
// so only the computer Tomes runs on may see or steer one.

import express, { type RequestHandler, type Router } from 'express'
import type { JobList, StartFollowUpRequest, StartJobRequest, StartReforgeRequest, TranscriptionJob } from '../../../../shared/contracts/jobs.js'
import { rejectInvalidId } from '../../../platform/validators.js'
import { isFollowUp } from '../services/savedRun.js'
import { RunRefused, type ServerRuns } from '../services/serverRuns.js'
import { faultReply } from '../../../platform/diskFault.js'

/** Answer with what `act` gives, or with why it will not. */
function answer(act: (id: string, body: Record<string, unknown>) => Promise<unknown>): RequestHandler {
  return async (req, res) => {
    const { id } = req.params
    if (id !== undefined && rejectInvalidId(id, res)) return
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {}
      res.json(await act(id, body))
    } catch (err) {
      const status = err instanceof RunRefused ? err.status : 500
      if (status === 500) console.error('[api/jobs] failed:', err)
      res.status(status).json(faultReply(err))
    }
  }
}

export function jobsRouter(runs: ServerRuns, transcriptions: () => Promise<TranscriptionJob[]>): Router {
  const router = express.Router()
  router.get('/', answer(async (): Promise<JobList> => {
    // One recording session that cannot be read must not hide the chronicle runs.
    const recordings = await transcriptions().catch((err) => {
      console.error('[api/jobs] transcriptions could not be listed:', err)
      return []
    })
    return { jobs: [...(await runs.list()), ...recordings] }
  }))
  router.post('/', answer((_id, body) =>
    body.kind === 'reforge'
      ? runs.startReforge(body as unknown as StartReforgeRequest)
      : isFollowUp(body.kind)
        ? runs.startFollowUp(body as unknown as StartFollowUpRequest)
        : runs.start(body as unknown as StartJobRequest),
  ))
  router.get('/:id', answer((id) => runs.detail(id)))
  router.delete('/:id', answer((id) => runs.remove(id)))
  router.post('/:id/answers', answer((id, body) => runs.answer(id, body)))
  router.post('/:id/outputs', answer((id, body) => runs.chooseOutputs(id, body)))
  router.post('/:id/pause', answer((id) => runs.pause(id)))
  router.post('/:id/stop', answer((id) => runs.stop(id)))
  router.post('/:id/resume', answer((id, body) => runs.resume(id, body)))
  return router
}
