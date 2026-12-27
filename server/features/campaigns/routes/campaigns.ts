// API surface for campaigns.
//
//   GET  /api/campaigns                 every campaign, its folders and how many sessions
//   POST /api/campaigns                 make one: { name, home, folder? }
//   GET  /api/campaigns/open            the open one, or null while they are not kept apart
//   PUT  /api/campaigns/open            open one ({ id, playedNow? }), or stop keeping them apart ({ id: null })
//   POST /api/campaigns/pick            the computer's own folder window
//   PUT  /api/campaigns/folder          where a campaign kept elsewhere is here: { id, folder }
//   GET  /api/campaigns/:id/sessions    its saved sessions, newest first ('unsorted' for those with no name)
//   POST /api/campaigns/:id/sessions    move a saved session to it: { sessionId, sessionNumber?, keepBoth? }
//
// Behind loopbackOnly() (server/index.ts): these name folders on the host,
// open its folder window and choose where sessions are saved.

import express, { type Response, type Router } from 'express'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { slog } from '../../../platform/slog.js'
import { campaignIn, readCampaignList } from '../../../platform/campaigns.js'
import { isValidChronicleId, isValidId } from '../../../platform/validators.js'
import { moveChronicle, readAllChronicles, summarize } from '../../library/index.js'
import { pickFolder } from '../../lore/index.js'
import { moveSavedLedger } from '../../pipeline/index.js'
import { moveEvenings } from '../../session-rolls/index.js'
import { UNSORTED, type CampaignHome, type CampaignRef } from '../../../../shared/contracts/campaigns.js'
import { isSessionNumber } from '../../../../shared/contracts/savedLedgers.js'
import {
  CampaignRefused,
  createCampaign,
  findCampaignFolder,
  listCampaigns,
  openCampaign,
  switchCampaign,
} from '../services/campaigns.js'

const HOMES: readonly CampaignHome[] = ['shared', 'own', 'elsewhere']

/** Answer with what `work` gives, or 409 with what the user can put right. */
async function answer(res: Response, work: () => Promise<unknown>): Promise<void> {
  try {
    res.json(await work())
  } catch (err) {
    if (!(err instanceof CampaignRefused)) throw err
    res.status(409).json({ error: err.message })
  }
}

export function campaignsRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/campaigns GET', async (_req, res) => {
    res.json(await listCampaigns())
  }))

  router.post('/', asyncRoute('api/campaigns POST', async (req, res) => {
    const { name, home, folder } = (req.body ?? {}) as { name?: unknown; home?: unknown; folder?: unknown }
    if (typeof name !== 'string' || !HOMES.includes(home as CampaignHome) || (folder !== undefined && typeof folder !== 'string')) {
      return void res.status(400).json({ error: 'name and home are required' })
    }
    await answer(res, () => createCampaign({ name, home: home as CampaignHome, folder }))
  }))

  router.get('/open', asyncRoute('api/campaigns/open GET', async (_req, res) => {
    res.json({ open: await openCampaign() })
  }))

  router.put('/open', asyncRoute('api/campaigns/open PUT', async (req, res) => {
    const id: unknown = req.body?.id
    if (id !== null && !isValidId(id)) return void res.status(400).json({ error: 'id must be a campaign or null' })
    const { campaign, campaignId } = (req.body?.playedNow ?? {}) as Record<string, unknown>
    if ([campaign, campaignId].some((v) => v !== undefined && typeof v !== 'string')) {
      return void res.status(400).json({ error: 'playedNow must name a campaign' })
    }
    await answer(res, async () => ({ open: await switchCampaign(id, { campaign, campaignId } as CampaignRef) }))
  }))

  router.post('/pick', asyncRoute('api/campaigns/pick', async (_req, res) => {
    res.json(await pickFolder({ prompt: 'Choose the folder this campaign is saved in', allowNewFolder: true }))
  }))

  router.put('/folder', asyncRoute('api/campaigns/folder', async (req, res) => {
    const { id, folder } = (req.body ?? {}) as { id?: unknown; folder?: unknown }
    if (!isValidId(id) || typeof folder !== 'string') return void res.status(400).json({ error: 'id and folder are required' })
    await answer(res, async () => {
      await findCampaignFolder(id, folder)
      return { ok: true }
    })
  }))

  router.get('/:id/sessions', asyncRoute('api/campaigns/:id/sessions GET', async (req, res) => {
    const { campaigns } = await readCampaignList()
    const wanted = req.params.id === UNSORTED ? undefined : req.params.id
    const sessions = (await readAllChronicles()).filter((s) => campaignIn(campaigns, s)?.id === wanted).map(summarize)
    sessions.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    res.json({ chronicles: sessions })
  }))

  router.post('/:id/sessions', asyncRoute('api/campaigns/:id/sessions POST', async (req, res) => {
    const { sessionId, sessionNumber, keepBoth } = (req.body ?? {}) as Record<string, unknown>
    if (!isValidChronicleId(sessionId) || (sessionNumber !== undefined && !isSessionNumber(sessionNumber))) {
      return void res.status(400).json({ error: 'sessionId is required, and a session number must be from 1' })
    }
    const target = (await readCampaignList()).campaigns.find((c) => c.id === req.params.id)
    const done = target && (await moveChronicle(sessionId, target, { sessionNumber, keepBoth: keepBoth === true }))
    if (!done) return void res.status(404).json({ error: 'That session or campaign is not there any more.' })
    if (done.moved) {
      const { before, after, numberStays } = done.moved
      if (before.campaign.trim()) {
        // The session has moved. Without its ledger, the next one starts from
        // the condensed chronicle.
        await moveSavedLedger(sessionId, before, { campaign: after.campaign, sessionNumber: after.sessionNumber }, numberStays).catch(
          (err: Error) => slog('campaigns', { event: 'ledger-not-moved', error: err.message }),
        )
      }
      if (before.campaign !== after.campaign) {
        await moveEvenings(sessionId).catch((err: Error) =>
          slog('campaigns', { event: 'dice-not-moved', error: err.message }),
        )
      }
    }
    res.json(done.reply)
  }))

  return router
}
