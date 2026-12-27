// Saved session ledgers for "Carry the ledger to the next session" (pipeline
// goal G7, shared/contracts/savedLedgers.ts).
//
//   GET /api/session-ledgers/seed?campaign=&session=   what session N starts from
//   PUT /api/session-ledgers                            save (replace) one session's ledger
//
// Files live in {dataDir}/session-ledgers/{campaign hash}/session-{n}.json.
// The folder is named by a hash of the campaign (spacing and case folded), so
// a campaign name never becomes a path. The chronicle library is only read,
// for the condensed chronicle a missing ledger falls back to.

import express, { type Router } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { ensureDir, readJson, sessionLedgersDir, writeJson } from '../../../platform/appData.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { condensedForCampaign } from '../../library/index.js'
import {
  campaignKey,
  chooseLedgerSeed,
  cleanLedgerLines,
  isSessionNumber,
  type SavedLedger,
} from '../../../../shared/contracts/savedLedgers.js'

const CAMPAIGN_MAX_CHARS = 200

const campaignDir = (campaign: string) =>
  path.join(sessionLedgersDir(), createHash('sha256').update(campaignKey(campaign)).digest('hex').slice(0, 32))

const SESSION_FILE_RE = /^session-(\d{1,4})\.json$/

async function savedFor(campaign: string): Promise<SavedLedger[]> {
  const dir = campaignDir(campaign)
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: SavedLedger[] = []
  for (const name of names.filter((n) => SESSION_FILE_RE.test(n))) {
    const rec = await readJson<SavedLedger | null>(path.join(dir, name), null).catch(() => null)
    if (rec && isSessionNumber(rec.sessionNumber) && Array.isArray(rec.lines)) out.push(rec)
  }
  return out
}

const sessionFile = (dir: string, sessionNumber: number) => path.join(dir, `session-${sessionNumber}.json`)

/** The newest ledger set aside in `dir` when this saved session left it. */
async function setAside(dir: string, sessionId: string): Promise<SavedLedger | null> {
  const names = await fs.readdir(dir).catch(() => [] as string[])
  const newest = names.filter((name) => name.includes(`.moved-${sessionId}-`)).sort().at(-1)
  return newest ? readJson<SavedLedger | null>(path.join(dir, newest), null) : null
}

/** Take a session's ledger along when the session moves to another campaign.
 *  The one it leaves is set aside under a name of its own, and one the other
 *  campaign has already is kept: no ledger is ever written over. With `stays`,
 *  another session of that number remains, and the ledger may be that one's. */
export async function moveSavedLedger(
  sessionId: string,
  from: { campaign: string; sessionNumber: number },
  to: { campaign: string; sessionNumber: number },
  stays: boolean,
): Promise<void> {
  const [fromDir, toDir] = [campaignDir(from.campaign), campaignDir(to.campaign)]
  const left = sessionFile(fromDir, from.sessionNumber)
  const its = stays ? null : await readJson<SavedLedger | null>(left, null)
  // Back home, its own set-aside one comes before one that may be another's.
  const aside = await setAside(toDir, sessionId)
  const brought = its?.cameWith === sessionId ? its : (aside ?? its)
  const target = sessionFile(toDir, to.sessionNumber)
  if (brought && !(await fs.access(target).then(() => true, () => false))) {
    await ensureDir(toDir)
    await writeJson(target, { ...brought, ...to, cameWith: sessionId })
  }
  if (its) await fs.rename(left, `${left.slice(0, -'.json'.length)}.moved-${sessionId}-${Date.now()}.json`)
}

const validCampaign = (c: unknown): c is string =>
  typeof c === 'string' && c.trim().length > 0 && c.length <= CAMPAIGN_MAX_CHARS

export function sessionLedgersRouter(): Router {
  const router = express.Router()
  // Forty lines of at most 400 characters, with quoting.
  const jsonParser = express.json({ limit: '64kb' })

  router.get('/seed', asyncRoute('api/session-ledgers GET seed', async (req, res) => {
    const campaign = req.query.campaign
    const session = Number(req.query.session)
    if (!validCampaign(campaign) || !isSessionNumber(session)) {
      res.status(400).json({ error: 'campaign and a session number from 1 are required' })
      return
    }
    res.json(
      chooseLedgerSeed({
        sessionNumber: session,
        saved: await savedFor(campaign),
        library: await condensedForCampaign(campaign),
      }),
    )
  }))

  router.put('/', jsonParser, asyncRoute('api/session-ledgers PUT', async (req, res) => {
    const body = (req.body ?? {}) as Partial<SavedLedger>
    if (!validCampaign(body.campaign) || !isSessionNumber(body.sessionNumber)) {
      res.status(400).json({ error: 'campaign and a session number from 1 are required' })
      return
    }
    const lines = cleanLedgerLines(body.lines)
    if (!lines.length) {
      res.status(400).json({ error: 'lines must hold at least one line of text' })
      return
    }
    const record: SavedLedger = {
      campaign: body.campaign.trim(),
      sessionNumber: body.sessionNumber,
      kind: body.kind === 'starter' ? 'starter' : 'run',
      lines,
      savedAt: new Date().toISOString(),
    }
    const dir = campaignDir(record.campaign)
    await ensureDir(dir)
    await writeJson(path.join(dir, `session-${record.sessionNumber}.json`), record)
    res.json({ ok: true, lines: lines.length })
  }))

  return router
}
