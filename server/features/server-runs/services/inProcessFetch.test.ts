import express from 'express'
import { describe, expect, it } from 'vitest'
import { hostAllowlist } from '../../../platform/hostAllowlist.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { inProcessFetch } from './inProcessFetch.js'

function appFetch(add: (app: express.Express) => void): typeof fetch {
  const app = express()
  app.use(hostAllowlist({ host: '127.0.0.1', port: 5999 }))
  app.use(loopbackOnly())
  app.use(express.json({ limit: '20mb' }))
  add(app)
  return inProcessFetch(app, 5999)
}

describe('fetch inside the process', () => {
  it('passes the gates a page on this computer passes, and carries a body both ways', async () => {
    const call = appFetch((app) => app.post('/api/echo', (req, res) => void res.status(201).json(req.body)))
    // Longer than any stream buffer, so both ends have to wait for each other.
    const long = 'é'.repeat(3_000_000)
    const res = await call('/api/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ long }),
    })
    expect(res.status).toBe(201)
    expect(((await res.json()) as { long: string }).long).toBe(long)
  })

  it('answers many calls at once, errors and empty answers included', async () => {
    const call = appFetch((app) => {
      app.get('/api/n/:n', (req, res) => void res.json({ n: req.params.n }))
      app.delete('/api/gone', (_req, res) => void res.status(204).end())
    })
    const got = await Promise.all(Array.from({ length: 20 }, async (_, n) => ((await (await call(`/api/n/${n}`)).json()) as { n: string }).n))
    expect(got).toEqual(Array.from({ length: 20 }, (_, n) => String(n)))
    expect((await call('/api/gone', { method: 'DELETE' })).status).toBe(204)
    expect((await call('/api/nothing')).status).toBe(404)
  })

  it('lets go when it is stopped, and the route hears of it', async () => {
    let left: () => void
    const heard = new Promise<void>((r) => (left = r))
    let arrived: () => void
    const asked = new Promise<void>((r) => (arrived = r))
    const call = appFetch((app) =>
      app.get('/api/slow', (_req, res) => {
        res.on('close', () => !res.writableEnded && left())
        arrived()
      }),
    )
    const stop = new AbortController()
    const reply = call('/api/slow', { signal: stop.signal })
    await asked
    stop.abort()
    await expect(reply).rejects.toMatchObject({ name: 'AbortError' })
    await heard
    await expect(call('/api/slow', { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('fails when a route hangs up without answering', async () => {
    const call = appFetch((app) => app.get('/api/cut', (_req, res) => void res.destroy()))
    await expect(call('/api/cut')).rejects.toThrow()
  })
})
