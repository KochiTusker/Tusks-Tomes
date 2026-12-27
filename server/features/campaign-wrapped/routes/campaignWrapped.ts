// One campaign's sessions added up, and the user's own say over it.
//
//   GET /api/campaign-wrapped?campaign=…     the campaigns there are, and one of
//                                            them added up; range=all | last |
//                                            numbers | dates, with count or
//                                            from and to
//   GET /api/campaign-wrapped/csv?campaign=… the same, as a spreadsheet
//   PUT /api/campaign-wrapped/list?…         one change to what is tracked
//   PUT /api/campaign-wrapped/facts/:id?…    one correction to one session
//   POST /api/campaign-wrapped/recordings    finds older sessions in the saved
//                                            recordings
//
// A change is answered with the page as it stands after it, so that nothing is
// read twice. Dice are only ever read, and a chronicle only gains the
// transcript and the length it was saved without.

import express, { type Request, type Router } from 'express'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { FIRST_LIST, type FactsChange, type ListChange, type SessionFacts, type TallyRange, type WrappedView } from '../../../../shared/contracts/campaignTally.js'
import { tallyCsv } from '../../../../shared/wrapped/csv.js'
import { withListChange } from '../../../../shared/wrapped/list.js'
import { factsOf } from '../../../../shared/wrapped/tally.js'
import {
  factsFile, inTurn, isCampaign, isCounter, isObject, isSources, isText, isTexts, type Library, MAX_COUNTERS, MAX_WORDINGS, nameOf, readFacts, readFactsFile, readList, readRange, replace, sessionsOf, tallyOf,
  wholeLibrary,
} from '../services/campaignSessions.js'
import { findRecordings } from '../services/findRecordings.js'
import type { MomentReader } from '../services/momentReader.js'
import { orRefused } from '../services/orRefused.js'

function readListChange(v: unknown): ListChange | null {
  if (!isObject(v)) return null
  const { kind, sources, id, on, counter, hero, heroes, wording, phrase, topics } = v
  if (kind === 'sources' && isSources(sources)) return { kind, sources }
  if (kind === 'track' && isText(id) && typeof on === 'boolean') return { kind, id, on }
  if (kind === 'wording' && isText(id) && isText(wording) && typeof on === 'boolean') return { kind, id, wording: wording.trim(), on }
  if (kind === 'saidBy' && isText(id) && (hero === null || isText(hero))) return { kind, id, hero }
  if (kind === 'happens' && isText(id) && typeof on === 'boolean') return { kind, id, on }
  if (kind === 'notJoke' && isText(phrase)) return { kind, phrase }
  if (kind === 'never' && isTexts(topics, Infinity)) return { kind, topics: topics.map((t) => t.trim()) }
  if (kind === 'remove' && isText(id)) return { kind, id }
  if (kind === 'heroes' && isObject(heroes)) {
    const said = Object.entries(heroes).flatMap(([voice, name]) => (isText(voice) && (name === null || isText(name)) ? [[voice, name && name.trim()]] : []))
    return said.length && said.length === Object.keys(heroes).length ? { kind, heroes: Object.fromEntries(said) } : null
  }
  if (kind === 'counter' && isCounter(counter)) {
    return { kind, counter: { id: counter.id, name: counter.name.trim(), wordings: counter.wordings, hero: counter.hero, ...(counter.happens && { happens: true }) } }
  }
  return null
}

const PLACES = ['fight', 'outside', 'unclear', 'no']
function readChange(v: unknown): FactsChange | null {
  if (!isObject(v)) return null
  const { kind, id, hero, counts, there, place } = v
  if (kind === 'moment' && isText(id) && typeof counts === 'boolean') return { kind, id, counts }
  if (kind === 'attendance' && isText(hero) && (there === null || typeof there === 'boolean')) return { kind, hero, there }
  if (kind === 'down' && isText(id) && (place === null || PLACES.includes(place as string))) return { kind, id, place: place as SessionFacts['downs'][string] | null }
  return null
}

/** Entries without the one named, then with its new value unless that is null. */
function withAnswer<T>(answers: Record<string, T>, key: string, value: T | null): Record<string, T> {
  const rest = Object.entries(answers).filter(([k]) => k !== key)
  return Object.fromEntries(value === null ? rest : [...rest, [key, value]])
}

function changed(facts: ReturnType<typeof factsOf>, change: FactsChange): ReturnType<typeof factsOf> {
  if (change.kind === 'attendance') return { ...facts, attendance: withAnswer(facts.attendance, change.hero, change.there) }
  if (change.kind === 'down') return { ...facts, downs: withAnswer(facts.downs, change.id, change.place) }
  const others = facts.removed.filter((id) => id !== change.id)
  return { ...facts, removed: change.counts ? others : [...others, change.id] }
}

type Asked = { campaign: string | undefined; range: TallyRange }

function readAsked({ query }: Request): Asked | null {
  const range = readRange(query)
  const { campaign } = query
  return range && (campaign === undefined || isCampaign(campaign)) ? { campaign, range } : null
}

async function view(library: Library, { campaign, range }: Asked): Promise<WrappedView> {
  const { campaigns, whole } = await tallyOf(library, campaign, range)
  return { campaigns, tally: whole?.tally ?? null }
}

/** While an AI is reading sessions, their words must stay as they are, or it
 *  would be paid for twice. */
export function campaignWrappedRouter(reader: Pick<MomentReader, 'busy' | 'heroesKnown'>): Router {
  const router = express.Router()
  const jsonParser = express.json({ limit: '1mb' })

  router.get('/', asyncRoute('api/campaign-wrapped GET', async (req, res) => {
    const asked = readAsked(req)
    if (asked) res.json(await view(await wholeLibrary(), asked))
    else res.status(400).json({ error: 'that is not a campaign and a range' })
  }))

  router.get('/csv', asyncRoute('api/campaign-wrapped GET csv', async (req, res) => {
    const asked = readAsked(req)
    const whole = asked?.campaign !== undefined && (await tallyOf(await wholeLibrary(), asked.campaign, asked.range)).whole
    if (whole) res.type('text/csv').send(tallyCsv(whole))
    else res.status(400).json({ error: 'a campaign and a range are required' })
  }))

  router.put('/list', jsonParser, asyncRoute('api/campaign-wrapped PUT list', async (req, res) => {
    const change = readListChange(req.body)
    if (!change && (req.body as { kind?: unknown } | undefined)?.kind === 'never') {
      res.status(400).json({ error: 'one of the words is too long. Use a word or two for each.' })
      return
    }
    const asked = readAsked(req)
    const campaign = asked?.campaign
    if (!asked || campaign === undefined || !change) {
      res.status(400).json({ error: 'a campaign, a range and a change are required' })
      return
    }
    const refused = await inTurn(async () => {
      const { file, saved } = await readList(campaign)
      const was = saved.state === 'ok' ? saved.value : FIRST_LIST
      const list = withListChange(was, change)
      // A joined list that is over a limit already can still be changed.
      const over = (now: number, before: number, max: number) => now > max && now > before
      if (over(list.counters.length, was.counters.length, MAX_COUNTERS) || over(Object.keys(list.heroes).length, Object.keys(was.heroes).length, MAX_COUNTERS) || over(list.never?.length ?? 0, was.never?.length ?? 0, MAX_COUNTERS)) return `A list holds ${MAX_COUNTERS} at most.`
      if (list.counters.some((c) => over(c.wordings.length, was.counters.find((w) => w.id === c.id)?.wordings.length ?? 0, MAX_WORDINGS))) return `One line of the list holds ${MAX_WORDINGS} words at most.`
      await replace(file, saved.state, list)
      return null
    })
    if (refused) {
      res.status(400).json({ error: refused })
      return
    }
    if (change.kind === 'heroes') void reader.heroesKnown()
    res.json(await view(await wholeLibrary(), asked))
  }))

  router.post('/recordings', jsonParser, asyncRoute('api/campaign-wrapped POST recordings', async (req, res) => {
    const { campaign } = (req.body ?? {}) as { campaign?: unknown }
    if (isCampaign(campaign)) await orRefused(res, () => findRecordings(campaign, () => reader.busy()))
    else res.status(400).json({ error: 'a campaign is required' })
  }))

  router.put('/facts/:id', jsonParser, asyncRoute('api/campaign-wrapped PUT facts', async (req, res) => {
    const change = readChange(req.body)
    const asked = readAsked(req)
    const { id } = req.params
    if (!isValidChronicleId(id) || !change || !asked) {
      res.status(400).json({ error: 'not a change to a session' })
      return
    }
    const library = await wholeLibrary()
    const chronicle = library.chronicles.find((c) => c.id === id)
    if (!chronicle) {
      res.status(404).json({ error: 'not found' })
      return
    }
    // In every copy, so that deleting one of them loses no answer.
    const { copies } = sessionsOf(library, nameOf(chronicle, library)).find((s) => s.copies.includes(id))!
    await inTurn(async () => {
      const facts: SessionFacts = { version: 1, savedAt: new Date().toISOString(), ...changed(factsOf(copies, await readFacts(copies)), change) }
      for (const copy of copies) await replace(factsFile(copy), (await readFactsFile(copy)).state, facts)
    })
    res.json(await view(library, asked))
  }))

  return router
}
