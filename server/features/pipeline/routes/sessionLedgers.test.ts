import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string
let library: Array<{ campaign: string; sessionNumber: number; condensed: unknown }>

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'session-ledgers-test-'))
  library = []
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, sessionLedgersDir: () => path.join(WORK, 'session-ledgers') }
  })
  vi.doMock('../../library/index.js', () => ({
    // Like the real one: every chronicle of the campaign, condensed or not.
    condensedForCampaign: async (c: string) =>
      library.filter((x) => x.campaign.toLowerCase() === c.trim().toLowerCase()).map(({ sessionNumber, condensed }) => ({ sessionNumber, condensed })),
  }))
})

afterEach(async () => {
  vi.doUnmock('../../../platform/appData.js')
  vi.doUnmock('../../library/index.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const mod = await import('./sessionLedgers.js')
  const app = express()
  app.use('/api/session-ledgers', mod.sessionLedgersRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/session-ledgers`
  try {
    return await fn(base)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const put = (base: string, body: unknown) =>
  fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const seed = async (base: string, campaign: string, session: number) =>
  (await fetch(`${base}/seed?${new URLSearchParams({ campaign, session: String(session) })}`)).json()

describe('/api/session-ledgers', () => {
  it('serves the session before its saved ledger, and a re-run replaces it', async () => {
    await withServer(async (base) => {
      expect(await seed(base, 'Golden', 5)).toEqual({ kind: 'none' })
      expect((await put(base, { campaign: 'Golden', sessionNumber: 4, kind: 'run', lines: ['- The party is at Place-Delta.'] })).status).toBe(200)
      expect(await seed(base, '  golden ', 5)).toEqual({ kind: 'saved', fromSession: 4, lines: ['The party is at Place-Delta.'] })
      // A re-run of session 4 replaces what it saved.
      await put(base, { campaign: 'Golden', sessionNumber: 4, kind: 'run', lines: ['NPC-Gamma holds the gate.'] })
      expect(await seed(base, 'Golden', 5)).toEqual({ kind: 'saved', fromSession: 4, lines: ['NPC-Gamma holds the gate.'] })
      // A re-run of session 4 itself starts from session 3, never from its own.
      expect(await seed(base, 'Golden', 4)).toEqual({ kind: 'none' })
      // Another campaign sees nothing.
      expect(await seed(base, 'Other', 5)).toEqual({ kind: 'none' })
      const dirs = await fs.readdir(path.join(WORK, 'session-ledgers'))
      expect(dirs).toHaveLength(1)
      expect(dirs[0]).toMatch(/^[0-9a-f]{32}$/)
    })
  })

  it('falls back to the session before its condensed chronicle, never an older ledger', async () => {
    await withServer(async (base) => {
      await put(base, { campaign: 'Golden', sessionNumber: 2, kind: 'run', lines: ['Old line.'] })
      library.push({ campaign: 'Golden', sessionNumber: 3, condensed: { narrative: 'They crossed the river.', bulletPoints: ['Crossed the river.'] } })
      expect(await seed(base, 'Golden', 4)).toEqual({
        kind: 'brief',
        fromSession: 3,
        narrative: 'They crossed the river.',
        bulletPoints: ['Crossed the river.'],
      })
      // Once a starter is saved for session 3, it is used instead.
      await put(base, { campaign: 'Golden', sessionNumber: 3, kind: 'starter', lines: ['The party crossed the river.'] })
      expect(await seed(base, 'Golden', 4)).toMatchObject({ kind: 'saved', fromSession: 3 })
      // Session 5's previous session (4) has a chronicle but no condensed version: nothing, not session 3.
      library.push({ campaign: 'Golden', sessionNumber: 4, condensed: null })
      expect(await seed(base, 'Golden', 5)).toEqual({ kind: 'none' })
    })
  })

  it('refuses a request without a campaign, a session number or lines', async () => {
    await withServer(async (base) => {
      expect((await fetch(`${base}/seed?campaign=Golden&session=0`)).status).toBe(400)
      expect((await fetch(`${base}/seed?session=3`)).status).toBe(400)
      expect((await put(base, { campaign: '', sessionNumber: 3, lines: ['x'] })).status).toBe(400)
      expect((await put(base, { campaign: 'Golden', sessionNumber: 2.5, lines: ['x'] })).status).toBe(400)
      expect((await put(base, { campaign: 'Golden', sessionNumber: 3, lines: [] })).status).toBe(400)
      expect((await put(base, { campaign: 'Golden', sessionNumber: 3, lines: [42] })).status).toBe(400)
    })
  })
})
