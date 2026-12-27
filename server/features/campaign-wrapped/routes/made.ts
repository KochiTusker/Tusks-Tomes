// /api/campaign-wrapped/made: the Wrappeds the user made.
//
//   GET    ?campaign=…           the campaign's, the newest first
//   POST   ?campaign=…&range=…   makes one of these sessions; free, no AI
//   GET    /:id                  one of them
//   PUT    /:id                  one change to it, answered with all of it
//   DELETE /:id                  deletes it; no session is touched
//   POST   /:id/words            { browser } has the user's AI word its cards;
//                                { browser, other } another of their AIs, the
//                                ones the last would not.
//                                It may spend their money, so host-only.

import express, { type Router } from 'express'
import type { JobBrowserSettings } from '../../../../shared/contracts/jobs.js'
import { HUMOUR_LEVELS } from '../../../../shared/contracts/humourTaste.js'
import { MAX_HEADLINE, MAX_UNDER, type MadeChange } from '../../../../shared/contracts/madeWrapped.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { RunRefused, type ServerRuns } from '../../server-runs/index.js'
import { isCampaign, isObject, isText, readRange } from '../services/campaignSessions.js'
import { readOther } from '../services/otherAi.js'
import { orRefused } from '../services/orRefused.js'
import { changeMade, deleteMade, listMade, makeWrapped, readMade, wordMade } from '../services/madeWrapped.js'

function readChange(v: unknown): MadeChange | null {
  if (!isObject(v)) return null
  const { kind, card, piece, on, tone, hero, out, words } = v
  if (kind === 'show' && isText(card) && typeof on === 'boolean') return { kind, card, on }
  if (kind === 'piece' && isText(card) && Number.isInteger(piece) && typeof on === 'boolean') return { kind, card, piece: piece as number, on }
  if (kind === 'tone') {
    const level = HUMOUR_LEVELS.find((l) => l.id === tone)
    return level ? { kind, tone: level.id } : null
  }
  if (kind === 'out' && isText(hero) && typeof out === 'boolean') return { kind, hero, out }
  if (kind === 'words' && isText(card)) {
    if (words === null) return { kind, card, words }
    if (!isObject(words) || typeof words.headline !== 'string' || typeof words.under !== 'string') return null
    const { headline, under } = words
    return headline.trim() && headline.length <= MAX_HEADLINE && under.length <= MAX_UNDER ? { kind, card, words: { headline, under } } : null
  }
  return null
}

export function madeRouter(runs: ServerRuns): Router {
  const router = express.Router()
  const jsonParser = express.json({ limit: '1mb' })
  router.param('id', (_req, res, next, id) => {
    if (isValidChronicleId(id)) next()
    else res.status(400).json({ error: 'not a Wrapped' })
  })

  router.get('/', asyncRoute('api/campaign-wrapped/made GET', async ({ query: { campaign } }, res) => {
    if (isCampaign(campaign)) res.json({ made: await listMade(campaign) })
    else res.status(400).json({ error: 'a campaign is required' })
  }))

  router.post('/', asyncRoute('api/campaign-wrapped/made POST', async ({ query }, res) => {
    const range = readRange(query)
    const { campaign } = query
    if (range && isCampaign(campaign)) await orRefused(res, () => makeWrapped(campaign, range))
    else res.status(400).json({ error: 'a campaign and a range are required' })
  }))

  router.get('/:id', asyncRoute('api/campaign-wrapped/made GET one', async ({ params: { id } }, res) => {
    await orRefused(res, async () => {
      const made = await readMade(id)
      if (!made) throw new RunRefused(404, 'This Wrapped was deleted.')
      return made
    })
  }))

  router.put('/:id', jsonParser, asyncRoute('api/campaign-wrapped/made PUT', async (req, res) => {
    const change = readChange(req.body)
    if (change) await orRefused(res, () => changeMade(req.params.id, change))
    else res.status(400).json({ error: 'not a change to a Wrapped' })
  }))

  router.delete('/:id', asyncRoute('api/campaign-wrapped/made DELETE', async ({ params: { id } }, res) => {
    await deleteMade(id)
    res.json({ ok: true })
  }))

  router.post('/:id/words', loopbackOnly(), jsonParser, asyncRoute('api/campaign-wrapped/made POST words', async (req, res) => {
    const { browser, other: asked } = isObject(req.body) ? req.body : {}
    const other = asked === undefined ? undefined : readOther(asked)
    if ((browser === undefined || isObject(browser)) && other !== null) await orRefused(res, () => wordMade(String(req.params.id), runs, browser as JobBrowserSettings | undefined, other))
    else res.status(400).json({ error: 'not settings' })
  }))

  return router
}
