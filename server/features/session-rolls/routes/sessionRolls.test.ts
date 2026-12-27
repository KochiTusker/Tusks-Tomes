import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string
let server: Server
let base: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'session-rolls-test-'))
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, sessionRollsDir: () => path.join(WORK, 'session-rolls'), configDir: () => path.join(WORK, 'config') }
  })
  const mod = await import('./sessionRolls.js')
  const app = express()
  app.use('/api/session-rolls', mod.sessionRollsRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/session-rolls`
})

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  vi.doUnmock('../../../platform/appData.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

const record = (more = {}) => ({
  chronicleIds: ['chronicle-1'],
  campaign: 'Harbour Run',
  foundrySessions: ['s-1'],
  startedAt: '2027-01-08T19:00:00Z',
  fileName: 'dice.csv',
  csv: 'session,id\r\ns-1,e1',
  warnings: [],
  speakers: ['PC-Alpha (Player-One)'],
  times: 'order',
  offset: 0,
  reading: { turns: [], parts: 0, unread: 0, rejected: 0, model: '' },
  result: { turns: ['counted', 'review', 'counted'].map((status, i) => ({ id: `t${i}`, rolls: [], lost: [], status })), unmatched: [], loose: [] },
  ...more,
})
const evenings = async () => (await call('GET', '')).body.evenings

describe('/api/session-rolls', () => {
  it('goes on with the names and evenings saved under an earlier id of the campaign', async () => {
    const [here, there] = ['here', 'there'].map((campaignId) => ({ campaign: 'Harbour Run', campaignId }))
    await call('PUT', '/names', { ...there, links: { Alpha: 'dm', Beta: 'PC-Beta' }, dm: 'DM' })
    await call('PUT', '', record(there))
    await fs.mkdir(path.join(WORK, 'config'))
    await fs.writeFile(path.join(WORK, 'config', 'campaigns.json'), JSON.stringify({ version: 1, currentId: null, places: {}, campaigns: [{ id: 'here', name: 'Harbour Run', createdAt: '', home: 'shared', earlierIds: ['there'] }] }))
    expect((await evenings())[0].campaignId).toBe('here')
    const names = async () => (await call('GET', '/names?campaign=Harbour%20Run&campaignId=here')).body
    expect(await names()).toMatchObject({ links: { Alpha: 'dm', Beta: 'PC-Beta' }, dm: 'DM' })
    // A page that read it under the other id saves it back.
    const { body } = await call('PUT', '', record(there))
    expect((await call('GET', `/${body.id}`)).body.campaignId).toBe('here')
    const [file] = (await fs.readdir(path.join(WORK, 'session-rolls'))).filter((n) => n.endsWith('.json'))
    expect(JSON.parse(await fs.readFile(path.join(WORK, 'session-rolls', file), 'utf8')).campaignId).toBe('here')
    await call('PUT', '/names', { ...here, links: { Alpha: 'PC-Alpha' } })
    expect((await names()).links).toEqual({ Alpha: 'PC-Alpha' })
  })

  it('saves an evening, lists it with its counts and gives it back whole', async () => {
    expect(await evenings()).toEqual([])
    const { status, body } = await call('PUT', '', record())
    expect(status).toBe(200)
    expect(await evenings()).toEqual([
      {
        id: body.id, chronicleIds: ['chronicle-1'], campaign: 'Harbour Run', foundrySessions: ['s-1'], startedAt: '2027-01-08T19:00:00Z',
        fileName: 'dice.csv', times: 'order', savedAt: expect.any(String), counted: 2, review: 1,
      },
    ])
    expect((await call('GET', `/${body.id}`)).body).toEqual({ ...record(), version: 1, decisions: {}, savedAt: expect.any(String) })
  })

  it('replaces an evening that is added again, also when a second half has joined it', async () => {
    await call('PUT', '', record())
    await call('PUT', '', record({ fileName: 'again.csv' }))
    expect((await evenings()).map((e: { fileName: string }) => e.fileName)).toEqual(['again.csv'])
    await call('PUT', '', record({ fileName: 'both.csv', foundrySessions: ['s-1', 's-2'] }))
    expect((await evenings()).map((e: { fileName: string }) => e.fileName)).toEqual(['both.csv'])
  })

  it('keeps what the user settled when the evening is read again, and counts it as settled', async () => {
    const decisions = { e2: { of: ['e2'], damageRolls: ['e2'], rolled: 9 } }
    const turn = { id: 'e2', rolls: ['e2'], lost: [], status: 'review' }
    const evening = record({ result: { turns: [turn], unmatched: [], loose: [] } })
    const { body } = await call('PUT', '', evening)
    expect((await evenings())[0]).toMatchObject({ counted: 0, review: 1 })
    await call('PUT', '', { ...evening, decisions })
    await call('PUT', '', evening)
    expect((await evenings())[0]).toMatchObject({ counted: 1, review: 0 })
    expect((await call('GET', `/${body.id}`)).body.decisions).toEqual(decisions)
    await call('PUT', '', { ...evening, decisions: {} })
    expect((await evenings())[0]).toMatchObject({ counted: 0, review: 1 })
  })

  it('never drops the other half of a joined evening without being asked', async () => {
    await call('PUT', '', record({ foundrySessions: ['s-1', 's-2'] }))
    const refused = await call('PUT', '', record())
    expect(refused.status).toBe(409)
    expect(refused.body.error).toMatch(/saved together with another session/)
    expect(await evenings()).toHaveLength(1)
  })

  it('lets the tests of a session go, but not the game', async () => {
    const both = ['s-1', 's-1 test:marked']
    await call('PUT', '', record({ foundrySessions: both }))
    expect((await call('PUT', '', record({ foundrySessions: ['s-1 test:marked'] }))).status).toBe(409)
    expect((await call('PUT', '', record())).status).toBe(200)
    expect((await evenings()).map((e: { foundrySessions: string[] }) => e.foundrySessions)).toEqual([['s-1']])
  })

  it('carries both halves of an evening that were added on two days', async () => {
    await call('PUT', '', record())
    await call('PUT', '', record({ foundrySessions: ['s-2'] }))
    await call('POST', '/carry', { from: 'chronicle-1', to: 'chronicle-2' })
    expect((await evenings()).map((e: { chronicleIds: string[] }) => e.chronicleIds)).toEqual([['chronicle-1', 'chronicle-2'], ['chronicle-1', 'chronicle-2']])
  })

  it('carries the dice to a reforged chronicle, once', async () => {
    const { body } = await call('PUT', '', record())
    expect((await call('POST', '/carry', { from: 'chronicle-1', to: 'chronicle-2' })).body).toEqual({ carried: true })
    await call('POST', '/carry', { from: 'chronicle-1', to: 'chronicle-2' })
    expect((await call('GET', `/${body.id}`)).body.chronicleIds).toEqual(['chronicle-1', 'chronicle-2'])
    expect((await call('POST', '/carry', { from: 'chronicle-9', to: 'chronicle-2' })).body).toEqual({ carried: false })
    expect((await call('POST', '/carry', { from: '../x', to: 'chronicle-2' })).status).toBe(400)
  })

  it('keeps the reforges of a chronicle through later saves, and drops them when the evening moves', async () => {
    const { body } = await call('PUT', '', record())
    const ids = async () => (await call('GET', `/${body.id}`)).body.chronicleIds
    const carried = await Promise.all([2, 3, 4].map((n) => call('POST', '/carry', { from: 'chronicle-1', to: `chronicle-${n}` })))
    expect(carried.every((c) => c.body.carried)).toBe(true)
    const all = ['chronicle-1', 'chronicle-2', 'chronicle-3', 'chronicle-4']
    expect((await ids()).sort()).toEqual(all)
    await call('PUT', '', record())
    expect((await ids()).sort()).toEqual(all)
    await call('PUT', '', record({ chronicleIds: ['chronicle-9'] }))
    expect(await ids()).toEqual(['chronicle-9'])
  })

  it('takes a chronicle that was saved without a campaign name', async () => {
    expect((await call('PUT', '', record({ campaign: '' }))).status).toBe(200)
    expect((await call('PUT', '/names', { campaign: '', links: { a: 'b' } })).status).toBe(200)
    expect((await call('GET', '/names?campaign=')).body).toEqual({ links: { a: 'b' } })
  })

  it('remembers names per campaign, whatever its capitals and spacing', async () => {
    const names = { links: { 'Old Stabby': 'PC-Beta (Player-Two)' }, dm: 'Dungeon Master (DM)' }
    expect((await call('GET', '/names?campaign=Harbour%20Run')).body).toEqual({ links: {} })
    expect((await call('PUT', '/names', { campaign: 'Harbour Run', ...names })).body).toEqual(names)
    expect((await call('GET', '/names?campaign=%20harbour%20%20run')).body).toEqual(names)
    expect((await call('GET', '/names?campaign=Other')).body).toEqual({ links: {} })
    expect(await evenings()).toEqual([])
  })

  it('refuses what is not a record or a name list, and finds nothing for a bad id', async () => {
    for (const bad of [{}, record({ chronicleIds: ['../x'] }), record({ csv: '' }), record({ times: 'guess' }), record({ result: null }), record({ result: { turns: [null], unmatched: [], loose: [] } }), record({ result: { turns: [], unmatched: [{ facts: [null] }], loose: [] } }), record({ decisions: { e1: { of: ['e1'], damageRolls: null, rolled: -1 } } })]) {
      expect((await call('PUT', '', bad)).status).toBe(400)
    }
    expect((await call('PUT', '/names', { campaign: 'X', links: { a: 1 } })).status).toBe(400)
    expect((await call('GET', '/names')).status).toBe(400)
    expect((await call('GET', '/..%2f..%2fsettings')).status).toBe(404)
    expect((await call('GET', '/none')).status).toBe(404)
  })

  it('removes only the evening asked for', async () => {
    const { body } = await call('PUT', '', record())
    await call('PUT', '', record({ foundrySessions: ['s-2'] }))
    expect((await call('DELETE', `/${body.id}`)).status).toBe(204)
    expect(await evenings()).toHaveLength(1)
  })
})
