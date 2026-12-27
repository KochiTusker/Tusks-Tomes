import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import http, { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { copiesIn } from '../../../../shared/rolls/copies.js'

const FOUNDRY = 'https://table-alpha.example'
const OTHER = 'https://elsewhere.example'
const EXAMPLES = new URL('../../../../test/fixtures/rolls/', import.meta.url)

let WORK: string
let server: Server
let port: number
let on: boolean

async function start() {
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, configDir: () => WORK, sessionRollsDir: () => path.join(WORK, 'session-rolls') }
  })
  vi.doMock('../../maintenance/index.js', () => ({ readSettings: async () => ({ sessionRolls: on }) }))
  const { foundryRouter } = await import('./foundry.js')
  const app = express()
  app.use('/api/foundry', foundryRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
}
const stop = () => new Promise<void>((resolve) => server.close(() => resolve()))

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'foundry-test-'))
  on = true
  await start()
})
afterEach(async () => {
  vi.useRealTimers()
  await stop()
  vi.doUnmock('../../../platform/appData.js')
  vi.doUnmock('../../maintenance/index.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true, maxRetries: 5 })
})

type Ask = { method?: string; headers?: Record<string, string>; body?: string }
type Answer = { status: number; headers: http.IncomingHttpHeaders; body: any }
/** By hand, because fetch() won't set Host or Origin. */
function ask(address: string, { method = 'GET', headers = {}, body }: Ask = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/api/foundry${address}`, method, headers: { host: `localhost:${port}`, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }), ...headers } }, (res) => {
      let text = ''
      res.on('data', (part) => (text += part))
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text && res.headers['content-type']?.includes('json') ? JSON.parse(text) : text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

const newCode = async () => (await ask('/code', { method: 'POST' })).body.code as string
const typeCode = (code: unknown, origin = FOUNDRY) =>
  ask('/link', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
const link = async (origin = FOUNDRY) => (await typeCode(await newCode(), origin)).body.key as string
const send = (key: string, body: string, { origin = FOUNDRY, type = 'text/csv' } = {}) =>
  ask('/sessions', { method: 'POST', headers: { origin, 'content-type': type, authorization: `Bearer ${key}` }, body })
const received = async () => (await ask('/received')).body.sessions
const example = async (name: string) => copiesIn(await fs.readFile(new URL(name, EXAMPLES), 'utf8'))!
const fight = async () => (await example('simple-fight.csv'))[0]
/** The same session as it was a few rows earlier. */
const shorter = (csv: string, by = 3) => csv.split('\r\n').slice(0, -by).join('\r\n')

/** What a stranger gets: no body, and nothing its page may read. */
function expectSilence(answer: Answer) {
  expect(answer.status).toBe(404)
  expect(answer.body).toBe('')
  expect(Object.keys(answer.headers).filter((h) => h.startsWith('access-control'))).toEqual([])
}

describe('linking', () => {
  it('gives a key for the code, once, to the address that typed it', async () => {
    const code = await newCode()
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
    const answer = await typeCode(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`)
    expect(answer.status).toBe(200)
    expect(answer.headers['access-control-allow-origin']).toBe(FOUNDRY)
    expect(answer.headers).not.toHaveProperty('access-control-allow-credentials')
    expect(answer.body.key).toMatch(/^[\w-]{43}$/)
    expect((await ask('/links')).body).toEqual({ links: [{ id: expect.any(String), origin: FOUNDRY, linkedAt: expect.any(String) }], code: null })
    expectSilence(await typeCode(code))
  })

  it('stores no key that could be read back', async () => {
    const key = await link()
    expect(await fs.readFile(path.join(WORK, 'foundry-links.json'), 'utf8')).not.toContain(key)
  })

  it('says nothing at all before a code was asked for, after it is cancelled, or while switched off', async () => {
    expectSilence(await typeCode('AAAAAAAA'))
    const code = await newCode()
    await ask('/code', { method: 'DELETE' })
    expectSilence(await typeCode(code))
    const next = await newCode()
    on = false
    expectSilence(await typeCode(next))
    expect((await ask('/code', { method: 'POST' })).status).toBe(409)
  })

  it('ends the code after five wrong guesses, and after ten minutes', async () => {
    const code = await newCode()
    for (const guess of ['AAAAAAAA', '', null, { a: 1 }, 'BBBBBBBB', 'CCCCCCCC', 'DDDDDDDD']) expect((await typeCode(guess)).status).toBe(403)
    expectSilence(await typeCode(code))

    vi.useFakeTimers({ toFake: ['Date'] })
    const late = await newCode()
    vi.setSystemTime(Date.now() + 10 * 60_000 + 1)
    expectSilence(await typeCode(late))
  })

  it.each([undefined, 'null', 'file://', 'https://table-alpha.example/', 'chrome-extension://abc', 'not an address'])('never links %s', async (origin) => {
    const code = await newCode()
    expectSilence(await ask('/link', { method: 'POST', headers: { ...(origin ? { origin } : {}), 'content-type': 'application/json' }, body: JSON.stringify({ code }) }))
    expect((await ask('/links')).body.links).toEqual([])
  })

  it('linking the same Foundry again replaces its key, and links two at once without losing one', async () => {
    const old = await link()
    const key = await link()
    const { csv } = await fight()
    expect((await send(old, csv)).status).toBe(401)
    expect((await send(key, csv)).status).toBe(200)
    await link(OTHER)
    expect((await ask('/links')).body.links.map((l: { origin: string }) => l.origin).sort()).toEqual([OTHER, FOUNDRY].sort())
  })
})

describe('sessions over a link', () => {
  it('stores a session before it says so, and shows it to Tomes', async () => {
    const key = await link()
    const { csv, session, ids } = await fight()
    const answer = await send(key, csv)
    expect(answer).toMatchObject({ status: 200, body: { session, rows: ids.length } })
    const [stored] = await received()
    expect(stored).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), session, origin: FOUNDRY, receivedAt: expect.any(String), digest: expect.any(String), state: 'waiting', test: false })
    expect((await ask(`/received/${stored.id}`)).body).toEqual({ ...stored, csv })
    expect((await ask('/links')).body.links[0].lastReceivedAt).toBeTruthy()
  })

  it('is told nothing without a link, with another one’s key, or once the link is removed', async () => {
    const { csv } = await fight()
    expectSilence(await send('x', csv))
    const key = await link()
    expectSilence(await send(key, csv, { origin: OTHER }))
    await link(OTHER)
    expect((await send(key, csv, { origin: OTHER })).status).toBe(401)
    expect((await send('', csv)).status).toBe(401)
    for (const { id } of (await ask('/links')).body.links) await ask(`/links/${id}`, { method: 'DELETE' })
    expectSilence(await send(key, csv))
    expect(await received()).toEqual([])
  })

  it('stops while the switch is off, and carries on when it is back on', async () => {
    const key = await link()
    const { csv } = await fight()
    on = false
    expectSilence(await send(key, csv))
    on = true
    expect((await send(key, csv)).status).toBe(200)
  })

  it('takes only one session of the recorder, of a sensible size', async () => {
    const key = await link()
    const three = await fs.readFile(new URL('three-sessions.csv', EXAMPLES), 'utf8')
    for (const text of ['', 'a,b\r\n1,2', '<script>alert(1)</script>', '{}', three]) expect((await send(key, text)).status).toBe(422)
    expect((await send(key, '{}', { type: 'application/json' })).status).toBe(415)
    expect((await send(key, 'x'.repeat(5_300_000))).status).toBe(413)
    expect(await received()).toEqual([])
  })

  it('answers the browser’s question beforehand for the linked address only', async () => {
    const preflight = (origin: string) => ask('/sessions', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } })
    expectSilence(await preflight(FOUNDRY))
    await link()
    expect(await preflight(FOUNDRY)).toMatchObject({ status: 204, headers: { 'access-control-allow-origin': FOUNDRY, 'access-control-allow-headers': 'authorization, content-type' } })
    expectSilence(await preflight(OTHER))
  })

  it.each(['GET', 'PUT', 'DELETE', 'PATCH'])('has no %s for a website', async (method) => {
    const key = await link()
    expectSilence(await ask('/sessions', { method, headers: { origin: FOUNDRY, authorization: `Bearer ${key}` } }))
  })

  it.each(['/sessions/', '/sessions?x=1', '/Sessions', '/link/', '//link'])('answers only at the exact address, not %s', async (address) => {
    const key = await link()
    const { csv } = await fight()
    const answer = await ask(address, { method: 'POST', headers: { origin: FOUNDRY, 'content-type': 'text/csv', authorization: `Bearer ${key}` }, body: csv })
    expect(answer.status).toBe(404)
    expect(await received()).toEqual([])
  })

  it('refuses to be called by another name than this computer’s', async () => {
    expect((await ask('/links', { headers: { host: 'rebound.example' } })).status).toBe(421)
  })
})

describe('the same session again', () => {
  it('stores it once, however often and at however many screens at once', async () => {
    const key = await link()
    const sessions = [await fight(), ...(await example('three-sessions.csv'))].filter((s, i, all) => all.findIndex((o) => o.session === s.session) === i)
    const answers = await Promise.all([...sessions, ...sessions, ...sessions].map((s) => send(key, s.csv)))
    expect(answers.every((a) => a.status === 200)).toBe(true)
    expect((await received()).map((r: { session: string }) => r.session).sort()).toEqual(sessions.map((s) => s.session).sort())
  })

  it('takes the rest of one that has grown, and waits to be read again', async () => {
    const key = await link()
    const { csv } = await fight()
    await send(key, shorter(csv))
    const [first] = await received()
    expect((await ask(`/received/${first.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest: first.digest, state: 'done' }) })).body).toEqual({ settled: true })
    await send(key, shorter(csv))
    expect((await received())[0].state).toBe('done')
    await send(key, csv)
    const [grown] = await received()
    expect(grown).toMatchObject({ id: first.id, state: 'waiting' })
    expect((await ask(`/received/${grown.id}`)).body.csv).toBe(csv)
    // Settling the copy the user saw must not hide the rows they didn't.
    expect((await ask(`/received/${first.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest: first.digest, state: 'done' }) })).body).toEqual({ settled: false })
    expect((await received())[0].state).toBe('waiting')
  })

  it('loses nothing to an older copy of the world, and still gives a receipt', async () => {
    const key = await link()
    const { csv, session } = await fight()
    await send(key, csv)
    const old = shorter(csv)
    expect((await send(key, old)).body).toEqual({ session, rows: old.split('\r\n').length - 1 })
    expect((await ask(`/received/${(await received())[0].id}`)).body.csv).toBe(csv)
  })

  it('leaves out what the user left out, also when it grows', async () => {
    const key = await link()
    const { csv } = await fight()
    await send(key, shorter(csv))
    const [{ id, digest }] = await received()
    await ask(`/received/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest, state: 'left-out' }) })
    await send(key, csv)
    expect((await received())[0].state).toBe('left-out')
  })

  it('shows a game that was played after a test the user left out', async () => {
    const key = await link()
    const { csv } = await fight()
    const [head, start, ...rest] = csv.split('\r\n')
    const tried = [head, start, `${start.split(',')[0]},try-1,,1,roll,Monster-One,GM-Alpha,attack,Claw,14,,,,,,,,,,,1,0,gm`].join('\r\n')
    await send(key, tried)
    const [{ id, digest, test }] = await received()
    expect(test).toBe(true)
    await ask(`/received/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest, state: 'left-out' }) })
    await send(key, [head, start, tried.split('\r\n')[2], ...rest].join('\r\n'))
    expect((await received())[0]).toMatchObject({ test: false, state: 'waiting' })
  })

  it('writes the rows again when their file was emptied', async () => {
    const key = await link()
    const { csv } = await fight()
    await send(key, csv)
    const [{ id }] = await received()
    await fs.writeFile(path.join(WORK, 'session-rolls/from-foundry', `${id}.csv`), '')
    await send(key, csv)
    expect((await ask(`/received/${id}`)).body.csv).toBe(csv)
  })

  it('keeps every link when their file cannot be opened for a moment', async () => {
    await link()
    const links = path.join(WORK, 'foundry-links.json')
    await fs.rename(links, `${links}.aside`)
    await fs.mkdir(links)
    const answer = await typeCode(await newCode(), OTHER)
    expect(answer.status).toBe(500)
    await fs.rmdir(links)
    await fs.rename(`${links}.aside`, links)
    expect((await ask('/links')).body.links).toHaveLength(1)
  })

  it('takes a session again when Tomes was stopped between its two files', async () => {
    const key = await link()
    const { csv, session } = await fight()
    await send(key, csv)
    const [{ id }] = await received()
    await fs.rm(path.join(WORK, 'session-rolls/from-foundry', `${id}.json`))
    await stop()
    await start()
    expect(await received()).toEqual([])
    expect((await send(key, csv)).body.session).toBe(session)
    expect((await received()).map((r: { id: string }) => r.id)).toEqual([id])
  })

  it('gives no receipt when it could not store the session', async () => {
    const key = await link()
    await fs.mkdir(path.join(WORK, 'session-rolls'))
    await fs.writeFile(path.join(WORK, 'session-rolls/from-foundry'), 'in the way')
    const answer = await send(key, (await fight()).csv)
    expect(answer.status).toBe(500)
    // Never where Tomes keeps its files.
    expect(answer.body).toEqual({ error: 'Tomes could not store this.' })
  })
})

describe('what a linked website could try', () => {
  const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note'
  const rowsOf = (n: number, row: (i: number) => string) => [HEAD, ...Array.from({ length: n }, (_, i) => row(i))].join('\r\n')

  it('cannot keep Tomes busy with a small file', async () => {
    const key = await link()
    const files = [
      `${HEAD}${','.repeat(40_000)}\r\n${'s-1,a\r\n'.repeat(5_000)}`,
      `${HEAD}\r\n${'s,a\r\n'.repeat(800_000)}`,
      rowsOf(80_000, (i) => `s-1,a${i},,1,aimed,,,,,,,W,,,r,,`),
    ]
    for (const file of files) {
      const began = Date.now()
      expect((await send(key, file)).status).toBe(422)
      expect(Date.now() - began).toBeLessThan(3_000)
    }
    const began = Date.now()
    await send(key, rowsOf(60_000, (i) => `s-1,a${i},,${i},${['roll', 'damage', 'gap', 'aimed'][i % 4]},W,,attack,,1,,W,1,0,a0,,`))
    expect(Date.now() - began).toBeLessThan(5_000)
    // Two copies that share nothing but what happened, so every row is looked for in the other.
    const blows = (name: string, seconds: number) => rowsOf(30_000, (i) => `s-2,${i ? name + i : 'same'},,${seconds},${i ? 'damage' : 'roll'},W,,attack,,1,,W,1,0,,,`)
    await send(key, blows('a', 1))
    const again = Date.now()
    expect((await send(key, blows('b', 9))).status).toBe(200)
    expect(Date.now() - again).toBeLessThan(5_000)
  }, 20_000)

  it.each([
    ['a second column of that name', (csv: string) => csv.split('\r\n').map((row, i) => `${row},${i ? 's-other' : 'Session'}`).join('\r\n')],
    ['a mark a spreadsheet would hide', (csv: string, id: string) => csv.replaceAll(id, "'0other")],
    ['the mark of a test', (csv: string, id: string) => csv.replaceAll(id, 's-other test:marked')],
  ])('cannot pass off its session as another one by %s', async (_how, disguise) => {
    const key = await link()
    const { csv, session } = await fight()
    expect((await send(key, disguise(csv, session))).status).toBe(422)
    expect(await received()).toEqual([])
  })

  it('cannot change, move or bring back a session another Foundry sent', async () => {
    const [key, other] = [await link(), await link(OTHER)]
    const { csv } = await fight()
    await send(key, csv)
    const [{ id, digest }] = await received()
    await ask(`/received/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest, state: 'done' }) })
    expect((await send(other, csv.replaceAll('PC-Alpha', 'Nobody'), { origin: OTHER })).status).toBe(422)
    expect((await send(other, shorter(csv), { origin: OTHER })).status).toBe(200)
    expect((await ask(`/received/${id}`)).body).toMatchObject({ csv, origin: FOUNDRY, state: 'done', digest })
  })

  it('takes corrections from a Foundry that moved to another address', async () => {
    const key = await link()
    const { csv } = await fight()
    await send(key, csv)
    await ask(`/links/${(await ask('/links')).body.links[0].id}`, { method: 'DELETE' })
    const corrected = csv.replaceAll('PC-Alpha', 'PC-Gamma')
    expect((await send(await link(OTHER), corrected, { origin: OTHER })).status).toBe(200)
    expect((await ask(`/received/${(await received())[0].id}`)).body).toMatchObject({ csv: corrected, origin: OTHER })
  })

  it('cannot make a session unreadable by adding to it', async () => {
    const [key, other] = [await link(), await link(OTHER)]
    const { csv, session } = await fight()
    await send(key, csv)
    const padded = (from: number) => rowsOf(3_000, (i) => `${session},p${from + i},,1,roll,W,,attack,${'x'.repeat(1_000)},1,,,,,,,`)
    const statuses = [await send(other, padded(0), { origin: OTHER }), await send(other, padded(5_000), { origin: OTHER })].map((a) => a.status)
    expect(statuses).toEqual([200, 422])
    expect((await ask(`/received/${(await received())[0].id}`)).body.csv).toContain('PC-Alpha')
  })
})

describe('clearing what came over', () => {
  const clear = (sessions: unknown) => ask('/received', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessions }) })

  it('removes just the copies the user saw, and takes one again when it is sent again', async () => {
    const key = await link()
    const { csv } = await fight()
    await send(key, shorter(csv))
    const [seen] = await received()
    await send(key, csv)
    // It grew since: nobody has seen this copy.
    expect((await clear([seen])).body).toEqual({ cleared: 0 })
    const [now] = await received()
    expect((await clear([now])).body).toEqual({ cleared: 1 })
    expect(await received()).toEqual([])
    expect(await fs.readdir(path.join(WORK, 'session-rolls', 'from-foundry'))).toEqual([])
    expect((await send(key, csv)).status).toBe(200)
    expect(await received()).toHaveLength(1)
  })

  it('takes nothing that is not a copy it could have shown', async () => {
    for (const bad of [undefined, 'all', [null], [{ id: '../links', digest: 'x' }], [{ id: 'a'.repeat(32) }]]) expect((await clear(bad)).status).toBe(400)
    expect((await clear([{ id: 'a'.repeat(32), digest: 'x' }])).body).toEqual({ cleared: 0 })
  })

  it('is not for the linked Foundry', async () => {
    const key = await link()
    await send(key, (await fight()).csv)
    expectSilence(await ask('/sessions', { method: 'DELETE', headers: { origin: FOUNDRY, authorization: `Bearer ${key}` } }))
    expect(await received()).toHaveLength(1)
  })
})

describe('sessions through a Tomes window', () => {
  it('stores one with where it came from, needing no link', async () => {
    const { csv, session } = await fight()
    const add = (from: string) => ask(`/received?from=${encodeURIComponent(from)}`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv })
    expect((await add('javascript:1')).status).toBe(400)
    expect((await add(FOUNDRY)).body.session).toBe(session)
    expect((await received())[0].origin).toBe(FOUNDRY)
    on = false
    expect((await add(FOUNDRY)).status).toBe(409)
  })

  it('takes a correction, from whatever address Foundry has today', async () => {
    const { csv } = await fight()
    await send(await link(), csv)
    const corrected = csv.replaceAll('PC-Alpha', 'PC-Gamma')
    expect((await ask(`/received?from=${encodeURIComponent(OTHER)}`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: corrected })).status).toBe(200)
    expect((await ask(`/received/${(await received())[0].id}`)).body.csv).toBe(corrected)
  })

  it.each(['..%2F..%2Fsettings', 'abc', '%00'])('reads no file by the name %s', async (id) => {
    expect((await ask(`/received/${id}`)).status).toBe(404)
  })
})
