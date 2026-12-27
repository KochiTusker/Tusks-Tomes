// /api/campaign-wrapped/reading: an AI reading saved sessions for the things
// that happen in them. Mounted behind the loopback gate: it sends transcripts
// to the AI the user chose, and may spend their money.
//
//   GET    the reading under way, or the last one
//   POST   { campaign, sessions, browser, again, other } begins one;
//          again: also what the AI declined before; other: by this AI, once
//   DELETE stops it; what is read stays
//   GET    /session/:id where one saved session stands

import express, { type Router } from 'express'
import type { ReadingState } from '../../../../shared/contracts/foundMoments.js'
import type { JobBrowserSettings } from '../../../../shared/contracts/jobs.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { RunRefused } from '../../server-runs/index.js'
import { isCampaign, isObject } from '../services/campaignSessions.js'
import type { MomentReader } from '../services/momentReader.js'
import { readOther } from '../services/otherAi.js'

const reply = (reading: ReadingState | null) => ({ reading })

export function readingRouter(reader: MomentReader): Router {
  const router = express.Router()
  router.get('/', (_req, res) => void res.json(reply(reader.now())))
  router.get('/session/:id', asyncRoute('api/campaign-wrapped/reading GET session', async (req, res) => {
    const { id } = req.params
    const session = isValidChronicleId(id) ? await reader.about(id) : null
    if (session) res.json(session)
    else res.status(404).json({ error: 'not found' })
  }))
  router.delete('/', (_req, res) => void res.json(reply(reader.stop())))
  router.post('/', asyncRoute('api/campaign-wrapped/reading POST', async (req, res) => {
    const { campaign, sessions, browser, again, other: asked } = isObject(req.body) ? req.body : {}
    const other = asked === undefined ? undefined : readOther(asked)
    if (other === null || !isCampaign(campaign) || !Array.isArray(sessions) || !sessions.length || !sessions.every(isValidChronicleId) || (browser !== undefined && !isObject(browser))) {
      res.status(400).json({ error: 'a campaign and its sessions are required' })
      return
    }
    try {
      res.status(202).json(reply(await reader.start({ campaign, sessions, browser: browser as JobBrowserSettings | undefined, again: again === true, other })))
    } catch (err) {
      if (!(err instanceof RunRefused)) throw err
      res.status(err.status).json({ error: err.message })
    }
  }))
  return router
}
