// The dice of each evening, and each campaign's name choices.
//
//   GET    /api/session-rolls                 every evening, without its dice
//   GET    /api/session-rolls/names?campaign=&campaignId= who a Foundry name belongs to
//   PUT    /api/session-rolls/names
//   POST   /api/session-rolls/carry           a reforged chronicle keeps its dice
//   GET    /api/session-rolls/:id
//   PUT    /api/session-rolls                 save (replace) one evening
//   DELETE /api/session-rolls/:id
//
// Files live in {dataDir}/session-rolls/. An evening's file is named by a hash
// of Foundry's own session id and a campaign's by a hash of its
// lasting id (of its name while it has none), so
// nothing from a file or a form becomes a path. The chronicle library is
// never written here.

import express, { type Router } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { ensureDir, readJson, sessionRollsDir, writeJson } from '../../../platform/appData.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { oneAtATime } from '../../../platform/oneAtATime.js'
import { slog } from '../../../platform/slog.js'
import { keepDamagedCopy, parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { readLibrary } from '../../library/index.js'
import { isValidChronicleId, isValidId } from '../../../platform/validators.js'
import { readCampaignDocument } from '../../../platform/campaignDocument.js'
import { findCampaign, readCampaignList, withIdHere } from '../../../platform/campaigns.js'
import { sameCampaign, type CampaignRef } from '../../../../shared/contracts/campaigns.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import { losesASession, readKeptRows } from '../../../../shared/rolls/rollFile.js'
import { settledTurns } from '../../../../shared/rolls/settledTurns.js'
import type { RollNames, SessionRollsRecord, SessionRollsSummary, TurnDecision } from '../../../../shared/contracts/sessionRolls.js'

const NAME_MAX_CHARS = 200
const MAX_NAMES = 2_000
const MAX_DECISIONS = 5_000
const MAX_DAMAGE = 9_999

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32)
const fileFor = (id: string) => path.join(sessionRollsDir(), `${id}.json`)
const namesFile = (key: string) => path.join(sessionRollsDir(), 'names', `${hash(key)}.json`)

const isText = (v: unknown, max = NAME_MAX_CHARS): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max
/** A chronicle can be saved without a campaign name; its dice go under none. */
const isCampaign = (v: unknown): v is string => v === '' || isText(v)
const isList = <T>(v: unknown, of: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.length > 0 && v.every(of)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => isText(id))
const isDecision = (v: unknown): v is TurnDecision =>
  isObject(v) && isIds(v.of) && (v.damageRolls === null || isIds(v.damageRolls)) && Number.isInteger(v.rolled) && Number(v.rolled) >= 0 && Number(v.rolled) <= MAX_DAMAGE

function validDecisions(v: unknown): SessionRollsRecord['decisions'] | null {
  const all = isObject(v) ? Object.entries(v) : null
  if (!all || all.length > MAX_DECISIONS || !all.every(([id, d]) => isText(id, 400) && isDecision(d))) return null
  return Object.fromEntries((all as [string, TurnDecision][]).map(([id, { of, damageRolls, rolled }]) => [id, { of, damageRolls, rolled }]))
}

const isObjects = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.every(isObject)
/** Enough of its shape to count its turns. */
const isResult = (v: unknown): boolean =>
  isObject(v) &&
  isObjects(v.turns) && v.turns.every((t) => isIds(t.rolls) && isObjects(t.lost) && (t.heard == null || (isObject(t.heard) && isObjects(t.heard.facts)))) &&
  isObjects(v.unmatched) && v.unmatched.every((t) => isObjects(t.facts))

/** Reading, checking and writing evenings is one step: two at once would each
 *  write back what the other had just changed. */
const inTurn = oneAtATime()

type Saved = { id: string; record: SessionRollsRecord }

/** Every evening's record, and what one campaign's names in Foundry were matched
 *  to, for other server features. Read only. `unread`: files that could not be. */
export async function savedDice(campaign: string): Promise<{ evenings: SessionRollsRecord[]; names: RollNames; unread: number }> {
  const [{ saved, unread }, { names }] = await Promise.all([readEvenings(), readNames({ campaign })])
  return {
    evenings: saved.map((s) => s.record),
    names: names.state === 'ok' ? names.value : { links: {} },
    unread: unread + Number(names.state === 'damaged' || names.state === 'unreadable'),
  }
}

/** Every evening; an unreadable file is skipped, not an error for the rest. */
const readAll = async (): Promise<Saved[]> => (await readEvenings()).saved

async function readEvenings(): Promise<{ saved: Saved[]; unread: number }> {
  let files: string[]
  try {
    files = await fs.readdir(sessionRollsDir())
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { saved: [], unread: 0 }
    throw err
  }
  const { campaigns } = await readCampaignList()
  const saved = await Promise.all(
    files.filter((f) => /^[0-9a-f]{32}\.json$/.test(f)).map(async (f) => {
      const record = await readJson<SessionRollsRecord | null>(path.join(sessionRollsDir(), f), null).catch(() => null)
      return record && isResult(record.result) ? [{ id: f.slice(0, -5), record: withIdHere(campaigns, record) }] : []
    }),
  )
  return { saved: saved.flat(), unread: saved.filter((s) => s.length === 0).length }
}

const isNames = (v: unknown): v is RollNames => isObject(v) && isObject(v.links)
const readNamesFile = (file: string) =>
  readSavedFile(file, (text) => {
    const names = parseJsonObject(text)
    return isNames(names) ? names : null
  })

/** A campaign's name choices, the file they came from and the one they are
 *  saved in. Choices made before the campaign had an id are still found under
 *  its name. */
const readNames = async (ref: CampaignRef) => {
  const { saved: names, ...files } = await readCampaignDocument<RollNames>({
    campaign: (await findCampaign(ref)) ?? (isValidId(ref.campaignId) ? { id: ref.campaignId } : null),
    byId: (id) => namesFile(`id:${id}`),
    byName: namesFile(campaignKey(ref.campaign ?? '')),
    read: readNamesFile,
    join: (ours, earlier) => ({ ...earlier, ...ours, links: { ...earlier.links, ...ours.links } }),
  })
  return { ...files, names }
}

/** Never over a list that won't open now; a damaged one is kept beside it. */
async function saveNames(ref: CampaignRef, names: RollNames): Promise<void> {
  const { from, file, names: now } = await readNames(ref)
  if (now.state === 'unreadable') throw new Error("Tomes can't open the names of this campaign right now. Nothing was changed. Try again.")
  if (now.state === 'damaged') await keepDamagedCopy(from)
  await ensureDir(path.dirname(file))
  // What was joined on reading is in what the user was shown, so it is not
  // joined again.
  const joined = now.state === 'ok' ? now.value.joined : undefined
  await writeJson(file, { ...names, ...(joined && { joined }) })
}

/** File an evening under another campaign, with who is who in it where that
 *  campaign has no choice of its own. A list of names that can't be read is
 *  left as it is. */
async function refile({ id, record }: Saved, to: CampaignRef & { campaign: string }): Promise<void> {
  await writeJson(fileFor(id), { ...record, ...to, savedAt: new Date().toISOString() })
  if (sameCampaign(record, to)) return
  try {
    const [{ names: old }, { names: there }] = await Promise.all([readNames(record), readNames(to)])
    if (old.state !== 'ok' || there.state === 'damaged' || there.state === 'unreadable') return
    const own = there.state === 'ok' ? there.value : undefined
    const rolled = new Set(readKeptRows(record.csv).rolls.map((r) => r.who))
    const links = Object.fromEntries(Object.entries(old.value.links).filter(([name]) => rolled.has(name)))
    const dm = own?.dm ?? old.value.dm
    await saveNames(to, { links: { ...links, ...own?.links }, ...(dm === undefined ? {} : { dm }) })
  } catch (err) {
    slog('session-rolls', { event: 'names-not-carried', error: (err as Error).message })
  }
}

/** The campaign an evening belongs in now. It stays where it is while one of
 *  its chronicles is there, as the original of a reforged one may be, or while
 *  one that is only out of reach could be. */
async function campaignNow(record: SessionRollsRecord): Promise<CampaignRef & { campaign: string }> {
  const { chronicleIds, campaign, campaignId } = record
  const { chronicles, whole } = await readLibrary()
  const its = chronicles.filter((c) => chronicleIds.includes(c.id))
  const here = its.filter((c) => sameCampaign(c, record))
  const mayBeAway = its.length < new Set(chronicleIds).size && !whole
  // One saved before campaigns had ids can't say which id it is.
  const now = here.find((c) => c.campaignId) ?? here[0] ?? (mayBeAway ? undefined : its[0])
  if (!now) return { campaign, campaignId }
  return { campaign: now.campaign ?? '', campaignId: now.campaignId ?? (here.length ? campaignId : undefined) }
}

/** File an evening with its chronicles, wherever they were moved. */
async function followChronicles(saved: Saved): Promise<void> {
  const now = await campaignNow(saved.record)
  if (now.campaign !== saved.record.campaign || now.campaignId !== saved.record.campaignId) await refile(saved, now)
}

/** Take a saved session's dice along once it has moved to another campaign. */
export const moveEvenings = (sessionId: string): Promise<void> =>
  inTurn(async () => {
    for (const saved of await readAll()) if (saved.record.chronicleIds.includes(sessionId)) await followChronicles(saved)
  })

function summary({ id, record }: Saved): SessionRollsSummary {
  const { chronicleIds, campaign, campaignId, foundrySessions, foundryCampaign, startedAt, fileName, times, savedAt } = record
  const turns = settledTurns(record)
  const review = turns.filter((t) => t.status === 'review').length
  return { id, chronicleIds, campaign, campaignId, foundrySessions, foundryCampaign, startedAt, fileName, times, savedAt, counted: turns.length - review, review }
}

function validRecord(body: unknown): SessionRollsRecord | null {
  if (!isObject(body)) return null
  const b = body as Partial<SessionRollsRecord>
  const ok =
    isList(b.chronicleIds, isValidChronicleId) &&
    isCampaign(b.campaign) &&
    (b.campaignId === undefined || isValidId(b.campaignId)) &&
    isList(b.foundrySessions, (s): s is string => isText(s, 400)) &&
    (b.foundryCampaign === undefined || isText(b.foundryCampaign)) &&
    (b.startedAt === null || isText(b.startedAt, 40)) &&
    isText(b.fileName, 400) &&
    isText(b.csv, Infinity) &&
    Array.isArray(b.warnings) && b.warnings.every((w) => typeof w === 'string') &&
    Array.isArray(b.speakers) && b.speakers.every((s) => typeof s === 'string') &&
    (b.times === 'recording' || b.times === 'file' || b.times === 'order') &&
    Number.isFinite(b.offset) &&
    isObject(b.reading) && Array.isArray(b.reading.turns) && b.reading.turns.every(isObject) &&
    isResult(b.result)
  const decisions = b.decisions === undefined ? undefined : validDecisions(b.decisions)
  if (!ok || decisions === null) return null
  const { chronicleIds, campaign, campaignId, foundrySessions, foundryCampaign, startedAt, fileName, csv, warnings, speakers, times, offset, reading, result } = b as SessionRollsRecord
  return {
    version: 1, chronicleIds, campaign: campaign.trim(), ...(campaignId && { campaignId }), foundrySessions, ...(foundryCampaign && { foundryCampaign }), startedAt, fileName, csv, warnings, speakers, times, offset, reading, result,
    ...(decisions && { decisions }),
    savedAt: new Date().toISOString(),
  }
}

export function sessionRollsRouter(): Router {
  const router = express.Router()
  // The file (at most 5 MB) with every turn and quote beside it.
  const recordParser = express.json({ limit: '16mb' })
  const smallParser = express.json({ limit: '1mb' })

  router.get('/', asyncRoute('api/session-rolls GET', async (_req, res) => {
    const evenings = (await readAll()).map(summary)
    res.json({ evenings: evenings.sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')) })
  }))

  router.get('/names', asyncRoute('api/session-rolls GET names', async (req, res) => {
    const { campaign, campaignId } = req.query
    if (!isCampaign(campaign)) {
      res.status(400).json({ error: 'campaign is required' })
      return
    }
    const { names } = await readNames({ campaign, campaignId: isValidId(campaignId) ? campaignId : undefined })
    res.json(names.state === 'ok' ? names.value : { links: {} })
  }))

  router.put('/names', smallParser, asyncRoute('api/session-rolls PUT names', async (req, res) => {
    const { campaign, campaignId, links, dm } = (req.body ?? {}) as Partial<RollNames> & { campaign?: unknown; campaignId?: unknown }
    const pairs = isObject(links) ? Object.entries(links) : null
    if (!isCampaign(campaign) || !pairs || pairs.length > MAX_NAMES || !pairs.flat().every((s) => isText(s)) || (dm !== undefined && !isText(dm))) {
      res.status(400).json({ error: 'campaign and links are required' })
      return
    }
    const names: RollNames = { links: Object.fromEntries(pairs), ...(dm === undefined ? {} : { dm }) }
    await saveNames({ campaign, campaignId: isValidId(campaignId) ? campaignId : undefined }, names)
    res.json(names)
  }))

  router.post('/carry', smallParser, asyncRoute('api/session-rolls POST carry', async (req, res) => {
    const { from, to } = (req.body ?? {}) as { from?: unknown; to?: unknown }
    if (!isValidChronicleId(from) || !isValidChronicleId(to)) {
      res.status(400).json({ error: 'from and to must be chronicle ids' })
      return
    }
    const carried = await inTurn(async () => {
      // More than one when the halves of an evening were added on two days.
      const found = (await readAll()).filter((s) => s.record.chronicleIds.includes(from))
      for (const { id, record } of found) {
        if (!record.chronicleIds.includes(to)) await writeJson(fileFor(id), { ...record, chronicleIds: [...record.chronicleIds, to] })
      }
      return found.length > 0
    })
    res.json({ carried })
  }))

  router.get('/:id', asyncRoute('api/session-rolls GET :id', async (req, res) => {
    const record = isValidId(req.params.id) ? await readJson<SessionRollsRecord | null>(fileFor(req.params.id), null) : null
    if (record) res.json(withIdHere((await readCampaignList()).campaigns, record))
    else res.status(404).json({ error: 'not found' })
  }))

  router.put('/', recordParser, asyncRoute('api/session-rolls PUT', async (req, res) => {
    const sent = validRecord(req.body)
    if (!sent) {
      res.status(400).json({ error: 'not a session rolls record' })
      return
    }
    const record = withIdHere((await readCampaignList()).campaigns, sent)
    const id = hash([...record.foundrySessions].sort().join('\n'))
    // This evening's earlier copies. A copy that holds another evening as well
    // is refused rather than dropped, so no dice are lost without being asked.
    const saved = await inTurn(async () => {
      const same = (await readAll()).filter((s) => s.record.foundrySessions.some((f) => record.foundrySessions.includes(f)))
      if (same.some((s) => losesASession(s.record.foundrySessions, record.foundrySessions))) return false
      // Still the same chronicle: its reforges keep these dice too.
      const reforges = same.flatMap((s) => (s.record.chronicleIds.some((c) => record.chronicleIds.includes(c)) ? s.record.chronicleIds : []))
      // Read again, it comes without the user's answers: they still stand.
      const decisions = record.decisions ?? Object.assign({}, ...same.map((s) => s.record.decisions))
      await ensureDir(sessionRollsDir())
      const kept = { ...record, decisions, chronicleIds: [...new Set([...record.chronicleIds, ...reforges])] }
      await writeJson(fileFor(id), kept)
      // The page may have begun reading the dice before the session was moved.
      await followChronicles({ id, record: kept })
      for (const s of same) if (s.id !== id) await fs.rm(fileFor(s.id), { force: true })
      return true
    })
    if (saved) res.json({ id })
    else res.status(409).json({ error: 'These dice are already saved together with another session. Remove that one from the list first.' })
  }))

  router.delete('/:id', asyncRoute('api/session-rolls DELETE', async (req, res) => {
    const { id } = req.params
    if (isValidId(id)) await inTurn(() => fs.rm(fileFor(id), { force: true }))
    res.status(204).end()
  }))

  return router
}
