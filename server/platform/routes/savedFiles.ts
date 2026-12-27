// The saved files Tomes cannot use, for the notice on every screen, and the way
// out of a damaged one. Words about each file are the screen's.

import express, { type Router } from 'express'
import { SAVED_FILES, type SavedFileId, type SavedFilesStatus } from '../../../shared/contracts/savedFileProblem.js'
import { asyncRoute } from '../asyncRoute.js'
import { loopbackOnly } from '../loopbackGate.js'
import { savedFileProblems, startFresh } from '../savedFile.js'

export function savedFilesRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/saved-files GET', async (_req, res) => {
    const status: SavedFilesStatus = { problems: await savedFileProblems() }
    res.json(status)
  }))

  // Replaces a file the app runs on, so only the computer running Tomes may ask.
  router.post('/:id/reset', loopbackOnly(), asyncRoute('api/saved-files/:id/reset POST', async (req, res) => {
    const id = String(req.params.id)
    if (!Object.hasOwn(SAVED_FILES, id)) return res.status(404).json({ error: 'No such saved file.' })
    if (!(await startFresh(id as SavedFileId))) {
      return res.status(409).json({ error: 'That file is not damaged, so it has been left as it is.' })
    }
    res.json({ ok: true })
  }))

  return router
}
