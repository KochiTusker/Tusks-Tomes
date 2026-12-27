// Dice straight from Foundry.
//
// For the recorder's page, on another website, without a sign-in:
//   POST   /api/foundry/link           a code for a key
//   POST   /api/foundry/sessions       one session, with that key
//
// For Tomes' own screen:
//   GET    /api/foundry/links          the links, and the code while there is one
//   POST   /api/foundry/code           make a code
//   DELETE /api/foundry/code
//   DELETE /api/foundry/links/:id
//   GET    /api/foundry/received       what arrived, without its rows
//   GET    /api/foundry/received/:id
//   POST   /api/foundry/received       one session, handed over through a Tomes window
//   DELETE /api/foundry/received       clear these copies for good
//   PUT    /api/foundry/received/:id   read, left out, or waiting again
//
// The first two are the only addresses in Tomes another website may call, so
// they give as little as they can: nothing at all while the feature is off,
// while no code is waiting, or to an address that isn't linked. Not even a
// readable refusal. While the user has a code open any page can use up its
// guesses, because Foundry has to be told that a code was wrong. They can
// add a dice file. They can never read, list, change or remove anything.

import express, { type ErrorRequestHandler, type NextFunction, type Request, type RequestHandler, type Response, type Router } from 'express'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { slog } from '../../../platform/slog.js'
import { readSettings } from '../../maintenance/index.js'
import { FOUNDRY_LINK_PATH, FOUNDRY_SESSIONS_PATH, type ClearReceived, type ReceivedState } from '../../../../shared/contracts/foundryLink.js'
import { holdsKey, isLinked, linkCode, linkWith, listLinks, noteReceived, removeLink, startLinking, stopLinking, webOrigin } from '../services/links.js'
import { clear, getReceived, isReceivedId, listReceived, receive, settle } from '../services/received.js'

/** The two addresses for another website, spelled exactly so. */
export const isFoundryDoor = (req: Request) => req.originalUrl === FOUNDRY_LINK_PATH || req.originalUrl === FOUNDRY_SESSIONS_PATH

const isCopies = (v: unknown): v is ClearReceived['sessions'] =>
  Array.isArray(v) && v.every((s: { id?: unknown; digest?: unknown } | null) => typeof s?.id === 'string' && isReceivedId(s.id) && typeof s.digest === 'string')

const STATES: readonly ReceivedState[] = ['waiting', 'done', 'left-out']
const THIS_COMPUTER = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

/** Another name for this computer is how a website would get past the browser. */
const byItsOwnName: RequestHandler = (req, res, next) => {
  if (THIS_COMPUTER.test(req.headers.host ?? '')) next()
  else res.status(421).json({ error: 'Misdirected request' })
}

/** Lets the page at `origin` read this answer. */
function allow(res: Response, origin: string) {
  res.set({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'authorization, content-type',
  })
}

/** For the doors: what goes wrong is told to `answerPlainly` below. */
const forWebsite = (handler: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler =>
  (req, res, next) => void handler(req, res, next).catch(next)

/** The details of a failure name files on this computer, so they go to the log
 *  and never to a website. */
const answerPlainly: ErrorRequestHandler = (err: { status?: unknown }, _req, res, next) => {
  if (res.headersSent) return next(err)
  const status = typeof err.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500
  if (status === 500) console.error('[api/foundry] failed:', err)
  res.status(status).json({ error: status === 413 ? 'This file is too big.' : status < 500 ? 'Tomes could not read this.' : 'Tomes could not store this.' })
}

/** Opens a door only for a website that `mayAsk`; anyone else learns nothing. */
const door = (mayAsk: (origin: string) => boolean | Promise<boolean>): RequestHandler =>
  forWebsite(async (req, res, next) => {
    res.set({ Vary: 'Origin', 'Cache-Control': 'no-store' })
    const origin = webOrigin(req.headers.origin)
    const known = isFoundryDoor(req) && (req.method === 'POST' || req.method === 'OPTIONS')
    if (!known || !origin || !(await readSettings()).sessionRolls || !(await mayAsk(origin))) {
      res.status(404).end()
      return
    }
    allow(res, origin)
    if (req.method === 'OPTIONS') res.status(204).end()
    else next()
  })

const csvBody = express.text({ type: 'text/csv', limit: '5mb' })

async function store(req: Request, res: Response, origin: string, speaksFor: (owner: string) => Promise<boolean>): Promise<boolean> {
  if (typeof req.body !== 'string') {
    res.status(415).json({ error: 'Dice files only.' })
    return false
  }
  const arrival = await receive(req.body, origin, speaksFor)
  if (arrival.ok) res.json(arrival.receipt)
  else res.status(arrival.status).json({ error: arrival.error })
  return arrival.ok
}

export function foundryRouter(): Router {
  const router = express.Router()
  router.use(byItsOwnName)

  router.all('/link', door(() => linkCode() !== null))
  router.post('/link', express.json({ limit: '1kb' }), forWebsite(async (req, res) => {
    const origin = webOrigin(req.headers.origin)!
    const key = await linkWith((req.body as { code?: unknown } | undefined)?.code, origin)
    slog('session-rolls', { event: 'foundry_link', linked: key !== null })
    if (key) res.json({ key })
    else res.status(403).json({ error: 'That code is not right, or no longer valid.' })
  }))

  router.all('/sessions', door(isLinked))
  // Whose key it is comes before the file is read at all.
  router.post('/sessions', forWebsite(async (req, res, next) => {
    if (await holdsKey(webOrigin(req.headers.origin)!, req.headers.authorization)) next()
    else res.status(401).json({ error: 'Link this Foundry again.' })
  }), csvBody, forWebsite(async (req, res) => {
    const origin = webOrigin(req.headers.origin)!
    // The session is safe and Foundry has been told so; the date is only for show.
    // A Foundry that moved is linked again; its old address no longer is.
    if (await store(req, res, origin, async (owner) => !(await isLinked(owner)))) await noteReceived(origin).catch(() => {})
  }))

  router.get('/links', asyncRoute('api/foundry/links GET', async (_req, res) => {
    res.json({ links: await listLinks(), code: linkCode() })
  }))
  router.delete('/links/:id', asyncRoute('api/foundry/links DELETE', async (req, res) => {
    await removeLink(req.params.id)
    res.status(204).end()
  }))
  router.post('/code', asyncRoute('api/foundry/code POST', async (_req, res) => {
    if ((await readSettings()).sessionRolls) res.json(startLinking())
    else res.status(409).json({ error: 'Switch on Dice from Foundry first.' })
  }))
  router.delete('/code', (_req, res) => {
    stopLinking()
    res.status(204).end()
  })

  router.get('/received', asyncRoute('api/foundry/received GET', async (_req, res) => {
    res.json({ sessions: await listReceived() })
  }))
  router.get('/received/:id', asyncRoute('api/foundry/received GET :id', async (req, res) => {
    const session = isReceivedId(req.params.id) ? await getReceived(req.params.id) : null
    if (session) res.json(session)
    else res.status(404).json({ error: 'not found' })
  }))
  router.post('/received', csvBody, asyncRoute('api/foundry/received POST', async (req, res) => {
    const from = webOrigin(String(req.query.from))
    if (!from) res.status(400).json({ error: 'from is required' })
    else if (!(await readSettings()).sessionRolls) res.status(409).json({ error: 'Switch on Dice from Foundry first.' })
    // The user has seen where it comes from and pressed Add.
    else await store(req, res, from, async () => true)
  }))
  router.delete('/received', express.json({ limit: '1mb' }), asyncRoute('api/foundry/received DELETE', async (req, res) => {
    const { sessions } = (req.body ?? {}) as { sessions?: unknown }
    if (isCopies(sessions)) res.json({ cleared: await clear(sessions) })
    else res.status(400).json({ error: 'sessions are required' })
  }))
  router.put('/received/:id', express.json({ limit: '1kb' }), asyncRoute('api/foundry/received PUT', async (req, res) => {
    const { digest, state } = (req.body ?? {}) as { digest?: unknown; state?: unknown }
    const known = STATES.find((s) => s === state)
    if (!isReceivedId(req.params.id) || typeof digest !== 'string' || !known) {
      res.status(400).json({ error: 'digest and state are required' })
      return
    }
    res.json({ settled: await settle(req.params.id, digest, known) })
  }))
  router.use(answerPlainly)

  return router
}
