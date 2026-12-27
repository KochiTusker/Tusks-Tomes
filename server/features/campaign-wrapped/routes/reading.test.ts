// Reading saved sessions, with the AI stood in for: what is asked, what is kept
// after each session, and what stops it.
import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CampaignTally, WrappedView } from '../../../../shared/contracts/campaignTally'
import { MOMENT_KINDS, type LookedIn, type ReadingState, type SessionReading } from '../../../../shared/contracts/foundMoments'
import type { findMoments } from '../../../../shared/engine/pipeline/findMoments'

type Asked = Parameters<typeof findMoments>[0]
type Found = Awaited<ReturnType<typeof findMoments>>

let WORK: string
let server: Server
let base: string
let asked: Asked[]
/** What the AI answers, one for each session; the last one again after that. */
let answers: (() => Promise<Partial<Found>>)[]
let free: Promise<void>
/** A chronicle is being written. */
let writing: boolean
let replaced: { from: string; to: string } | null
let refuse: Error | null
/** The limit is the user's own. */
let ownLimit: boolean
let lending: Promise<void>
let reader: import('../services/momentReader').MomentReader
const turnOn = async (campaignWrapped: boolean, wrappedReads: boolean | null = null, wrappedReadsPaidBy: string[] = [], wrappedReadsUsd = 0) => {
  await fs.mkdir(path.join(WORK, 'config'), { recursive: true })
  await fs.writeFile(path.join(WORK, 'config', 'settings.json'), JSON.stringify({ campaignWrapped, wrappedReads, wrappedReadsPaidBy, wrappedReadsUsd }))
}
const lent = { other: undefined as unknown, letters: 0, browser: undefined as unknown, after: undefined as { spentUsd: number } | undefined }

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'campaign-reading-test-'))
  asked = []
  answers = [async () => ({})]
  free = Promise.resolve()
  writing = false
  replaced = null
  refuse = null
  ownLimit = false
  lending = Promise.resolve()
  Object.assign(lent, { letters: 0, after: undefined })
  vi.resetModules()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<object>('../../../platform/appData.js')
    const dir = (name: string) => () => path.join(WORK, name)
    return { ...actual, configDir: dir('config'), settingsFile: dir('config/settings.json'), sessionFactsDir: dir('session-facts'), sessionRollsDir: dir('session-rolls'), chronicleLibraryDir: dir('library'), sessionsRoot: dir('sessions'), speakersFile: dir('speakers.json') }
  })
  vi.doMock('../../../platform/loreRoot.js', async () => ({
    ...(await vi.importActual<object>('../../../platform/loreRoot.js')),
    resolveLoreRoot: async () => ({ root: null }),
  }))
  vi.doMock('../../../../shared/engine/pipeline/findMoments.js', async () => ({
    ...(await vi.importActual<object>('../../../../shared/engine/pipeline/findMoments.js')),
    findMoments: async (args: Asked) => {
      asked.push(args)
      const { kinds, counters } = args.wanted
      const answer = await (answers.length > 1 ? answers.shift()! : answers[0])()
      return { looked: Object.fromEntries([...kinds, ...counters.map((c) => c.id)].map((k) => [k, 'all'])), moments: [], phrases: [], ...answer }
    },
  }))
  const { campaignWrappedRouter, handOver, MomentReader, readingRouter } = await import('../index.js')
  const { chronicleLibraryRouter, whenDeleting } = await import('../../library/index.js')
  whenDeleting(handOver)
  await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers: [{ discordUserId: '1', playerName: 'Player 1', characterName: 'PC-Alpha' }] }))
  const runs = {
    whenFree: () => free,
    isWorking: () => writing,
    aside: async (browser: unknown, letters: number, other?: unknown, after?: { spentUsd: number }) => {
      if (refuse) throw refuse
      Object.assign(lent, { browser, letters, other, after })
      await lending
      return { session: null, limitUsd: 0.5, limitInSettings: ownLimit, spentUsd: () => 0.01 * asked.length, replaced: () => replaced, ask: <T>(work: () => Promise<T>) => work() }
    },
  }
  await turnOn(true)
  const app = express()
  app.use(express.json())
  reader = new MomentReader(runs as unknown as ConstructorParameters<typeof MomentReader>[0])
  app.use('/wrapped/reading', readingRouter(reader))
  app.use('/wrapped', campaignWrappedRouter(reader))
  app.use('/library', chronicleLibraryRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const m of ['../../../platform/appData.js', '../../../platform/loreRoot.js', '../../../../shared/engine/pipeline/findMoments.js']) vi.doUnmock(m)
  vi.restoreAllMocks()
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function call<T>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as T }
}
const LINES = ['[DM] The lantern hangs there.', '[PC-Alpha (Player 1)] I take it, says Player 1.', '[guest] And me?']
const save = async (sessionNumber: number, more = {}): Promise<string> =>
  (await call<{ id: string }>('POST', '/library', { campaign: 'Harbour Run', sessionNumber, chronicle: 'Text', originalTranscript: [...LINES, `[DM] End of ${sessionNumber}.`].join('\n'), ...more })).body.id
const tally = async (): Promise<CampaignTally> => (await call<WrappedView>('GET', '/wrapped?campaign=Harbour+Run')).body.tally!
const start = (...sessions: string[]) => call<{ reading: ReadingState; error?: string }>('POST', '/wrapped/reading', { campaign: 'Harbour Run', sessions, browser: { provider_settings: { x: 1 } } })
const again = (session: string) => call<{ error?: string }>('POST', '/wrapped/reading', { campaign: 'Harbour Run', sessions: [session], again: true })
const reading = async () => (await call<{ reading: ReadingState | null }>('GET', '/wrapped/reading')).body.reading
const reaches = (state: string) => vi.waitFor(async () => expect((await reading())?.state).toBe(state))
const crime = { what: 'crime', at: 1, from: 0, to: 2, who: ['PC-Alpha'], result: null }
const total = async (id: string) => (await tally()).happened.find((h) => h.id === id)!.total
const foundFiles = async () => (await fs.readdir(path.join(WORK, 'session-facts', 'moments')).catch(() => [])).filter((f) => f.endsWith('.json')).sort()

describe('/api/campaign-wrapped/reading', () => {
  it('asks another of their AIs this once, and refuses one that is none', async () => {
    const id = await save(1)
    const by = (other: unknown) => call<{ error?: string }>('POST', '/wrapped/reading', { campaign: 'Harbour Run', sessions: [id], again: true, other })
    for (const none of ['codex', { provider: 'somebody' }, { provider: 'openrouter', model: 'x'.repeat(201) }]) expect((await by(none)).status).toBe(400)
    expect(asked).toHaveLength(0)
    expect((await by({ provider: 'openrouter', model: 'maker/writer' })).status).toBe(202)
    await reaches('done')
    expect(lent.other).toEqual({ provider: 'openrouter', model: 'maker/writer' })
  })

  it('reads what it is asked to, with heroes for players, and counts what was found', async () => {
    answers = [async () => ({ moments: [crime] })]
    const id = await save(1)
    await save(2)
    expect(await reading()).toBeNull()
    expect((await start(id)).status).toBe(202)
    await reaches('done')
    expect(asked).toHaveLength(1)
    expect(asked[0].lines).toEqual([
      { speaker: 'GM', text: 'The lantern hangs there.' },
      { speaker: 'PC-Alpha', text: 'I take it, says PC-Alpha.' },
      { speaker: 'Unlisted speaker 1', text: 'And me?' },
      { speaker: 'GM', text: 'End of 1.' },
    ])
    expect(asked[0].heroes).toEqual(['PC-Alpha'])
    expect(lent.browser).toEqual({ provider_settings: { x: 1 } })
    expect(await total('crime')).toBe(1)
    expect((await tally()).reading).toMatchObject({ read: 1, toRead: [{ again: false }] })
    expect(await reading()).toMatchObject({ sessions: { done: 1, total: 1 }, spentUsd: 0.01 })
  })

  it('asks only for what is new after a counter is added, and keeps what was found', async () => {
    answers = [async () => ({ moments: [crime], phrases: ['the lantern'] }), async () => ({ moments: [{ ...crime, what: 'w1' }] })]
    const id = await save(1)
    await start(id)
    await reaches('done')
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'counter', counter: { id: 'w1', name: 'Borrowing', wordings: ['Borrowing'], hero: null, happens: true } })
    await start(id)
    await reaches('done')
    expect(asked[1].wanted).toEqual({ kinds: [], counters: [{ id: 'w1', name: 'Borrowing' }] })
    expect([await total('crime'), await total('w1')]).toEqual([1, 1])
    expect((await tally()).reading.toRead).toEqual([])
  })

  it('keeps the sessions it finished when a later one fails, and says why it stopped', async () => {
    answers = [async () => ({ moments: [crime] }), () => Promise.reject(Object.assign(new Error('cap'), { isRunSpendCap: true }))]
    const ids = [await save(1), await save(2), await save(3)]
    await start(...ids)
    await reaches('failed')
    expect(await reading()).toMatchObject({ sessions: { done: 1, total: 3 }, message: 'It reached the limit of $0.50 for one reading.' })
    expect(await total('crime')).toBe(1)
    expect((await tally()).reading.toRead).toHaveLength(2)
  })

  it('stops at once, keeps nothing of the session it was in, and can begin again', async () => {
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise((resolve) => (answer = resolve)), async () => ({ moments: [crime] })]
    const id = await save(1)
    await start(id)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect((await start(id)).status).toBe(409)
    expect((await call<{ reading: ReadingState }>('DELETE', '/wrapped/reading')).body.reading.state).toBe('stopped')
    expect(asked[0].signal.aborted).toBe(true)
    await start(id)
    answer({ moments: [crime, crime] })
    await reaches('done')
    expect(await total('crime')).toBe(1)
  })

  it('waits for a chronicle that is being written', async () => {
    let done!: () => void
    free = new Promise((resolve) => (done = resolve))
    writing = true
    await start(await save(1))
    await reaches('waiting')
    expect(asked).toHaveLength(0)
    done()
    await reaches('done')
  })

  it('hands what was found and corrected to the other chronicle of a session when one is deleted, and leaves nothing behind', async () => {
    answers = [async () => ({ moments: [crime] })]
    const first = await save(1)
    await start(first)
    await reaches('done')
    await call('PUT', `/wrapped/facts/${first}?campaign=Harbour+Run`, { kind: 'attendance', hero: 'PC-Alpha', there: true })
    const again = await save(1)
    await call('DELETE', `/library/${first}`)
    expect(await total('crime')).toBe(1)
    expect((await tally()).heroes[0].attendance[0]).toMatchObject({ byHand: true, state: 'here' })
    expect(await foundFiles()).toEqual([`${again}.json`])
    await call('DELETE', `/library/${again}`)
    const left = (await fs.readdir(path.join(WORK, 'session-facts'), { recursive: true })).filter((f) => f.includes(again) || f.includes(first))
    expect(left).toEqual([])
  })

  it('never reads a session twice, and keeps what it found when the AI declines the next time', async () => {
    const declining = (much: LookedIn) => async () => ({ looked: Object.fromEntries([...MOMENT_KINDS, 'w1'].map((k) => [k, much])) })
    answers = [async () => ({ ...(await declining('some')()), moments: [crime] }), declining('none'), async () => ({ moments: [crime, { ...crime, at: 3, from: 3, to: 3 }] })]
    const id = await save(1)
    await start(id)
    await reaches('done')
    expect(await start(id)).toMatchObject({ status: 409, body: { error: 'These sessions have been read already.' } })
    expect((await tally()).reading.declined).toMatchObject([{ session: id, whole: false }])
    await again(id)
    await reaches('done')
    expect(await total('crime')).toBe(1)
    expect((await tally()).reading.declined).toMatchObject([{ whole: false }])
    await again(id)
    await reaches('done')
    expect(await total('crime')).toBe(2)
    expect((await tally()).reading.declined).toEqual([])
    expect((await again(id)).status).toBe(409)
    expect(asked).toHaveLength(3)
  })

  it('leaves out a session deleted meanwhile, and holds back what would change the words of the rest', async () => {
    const waiting: (() => void)[] = []
    answers = [() => new Promise((resolve) => waiting.push(() => resolve({ moments: [crime] })))]
    const [first, second] = [await save(1), await save(2)]
    await start(first, second)
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    expect((await call('POST', '/wrapped/recordings', { campaign: 'Harbour Run' })).status).toBe(409)
    await call('DELETE', `/library/${first}`)
    await call('DELETE', `/library/${second}`)
    waiting[0]()
    await reaches('done')
    expect(asked).toHaveLength(1)
    expect(await foundFiles()).toEqual([])
  })

  it('keeps what it found in a session that was moved to another campaign meanwhile', async () => {
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise((resolve) => (answer = resolve))]
    const id = await save(1)
    await start(id)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect((await call('PUT', `/library/${id}`, { campaign: 'Other Road' })).status).toBe(200)
    answer({ moments: [crime] })
    await reaches('done')
    const there = (await call<WrappedView>('GET', '/wrapped?campaign=Other+Road')).body.tally!
    expect(there.happened.find((h) => h.id === 'crime')!.total).toBe(1)
  })

  it('keeps an answer about a hero going down when the next reading points at the line beside it', async () => {
    const down = { what: 'down', at: 1, from: 1, to: 1, who: ['PC-Alpha'], result: 'fight' }
    answers = [async () => ({ looked: Object.fromEntries(MOMENT_KINDS.map((k) => [k, 'some'])), moments: [down] }), async () => ({ moments: [{ ...down, at: 2, from: 2, to: 2 }] })]
    const id = await save(1)
    await start(id)
    await reaches('done')
    const [asks] = (await tally()).downs
    await call('PUT', `/wrapped/facts/${id}?campaign=Harbour+Run`, { kind: 'down', id: asks.id, place: 'fight' })
    await again(id)
    await reaches('done')
    expect((await tally()).downs).toMatchObject([{ id: asks.id, check: false }])
  })

  it('stops when Campaign Wrapped is switched off, and does not begin while it is', async () => {
    answers = [async () => (await turnOn(false), {}), async () => ({})]
    const ids = [await save(1), await save(2)]
    await start(...ids)
    await reaches('stopped')
    expect(asked).toHaveLength(1)
    expect((await start(ids[1])).status).toBe(409)
  })

  it('can still be stopped after a start that was called off', async () => {
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise((resolve) => (answer = resolve))]
    const id = await save(1)
    let lend!: () => void
    lending = new Promise((resolve) => (lend = resolve))
    const first = start(id)
    await vi.waitFor(() => expect(lent.letters).toBeGreaterThan(0))
    await call('DELETE', '/wrapped/reading')
    lending = Promise.resolve()
    await start(id)
    lend()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect((await first).status).toBe(409)
    expect((await start(id)).status).toBe(409)
    expect((await call<{ reading: ReadingState }>('DELETE', '/wrapped/reading')).body.reading.state).toBe('stopped')
    answer({})
  })

  it("asks for a counter without the player's name in it", async () => {
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'counter', counter: { id: 'w1', name: 'Player 1 falls asleep', wordings: ['x'], hero: null, happens: true } })
    await start(await save(1))
    await reaches('done')
    expect(asked[0].wanted.counters).toEqual([{ id: 'w1', name: 'PC-Alpha falls asleep' }])
  })

  it('says what is missing before anything is sent', async () => {
    const { RunRefused } = await import('../../server-runs/index.js')
    const id = await save(1)
    refuse = new RunRefused(409, 'No cloud API key configured. Add one in the Settings tab.')
    expect(await start(id)).toMatchObject({ status: 409, body: { error: 'No cloud API key configured. Add one in the Settings tab.' } })
    refuse = null
    expect((await start(id)).status).toBe(202)
    await reaches('done')
    expect((await start('never-saved')).status).toBe(400)
  })

  it.each([[{}], [{ campaign: 'a', sessions: [] }], [{ campaign: 'a', sessions: ['../settings'] }], [{ campaign: 'a', sessions: ['x'], browser: 'no' }]])('refuses %j', async (body) => {
    expect((await call('POST', '/wrapped/reading', body)).status).toBe(400)
  })
})

describe('a session read by itself once its chronicle is saved', () => {
  const charged: number[] = []
  const after = (chronicleId: string, leftOut = false) => reader.after({ chronicleId, leftOut, browser: { provider_settings: { x: 2 } }, spentUsd: 0.4, charge: (usd) => void charged.push(usd) })
  beforeEach(() => void (charged.length = 0))
  /** Long enough for what should not happen to happen. */
  const aWhile = () => new Promise((resolve) => setTimeout(resolve, 60))
  /** A chronicle is being written until the answer is called. */
  const holdFree = () => {
    let go!: () => void
    writing = true
    free = new Promise((resolve) => {
      go = () => {
        writing = false
        resolve()
      }
    })
    return go
  }
  const holdLending = () => {
    let go!: () => void
    lending = new Promise((resolve) => (go = resolve))
    return go
  }

  it('is read with the AI of its run, and what that costs is counted with it', async () => {
    await turnOn(true, true, ['openrouter'], 0.2)
    answers = [async () => ({ moments: [crime] }) as Partial<Found>]
    await after(await save(1))
    await reaches('done')
    expect(await total('crime')).toBe(1)
    expect(lent).toMatchObject({ browser: { provider_settings: { x: 2 } }, after: { spentUsd: 0.4, yes: { paidBy: ['openrouter'], usd: 0.2 } } })
    await vi.waitFor(() => expect(charged).toEqual([0.01]))
  })

  it.each([[true, null], [true, false], [false, true]])('is not, with Campaign Wrapped %s and the answer %s', async (on, reads) => {
    await turnOn(on, reads)
    await after(await save(1))
    expect(asked).toEqual([])
    expect(reader.now()).toBeNull()
  })

  it('is not read twice, nor without a hero to find crimes for: the page offers it', async () => {
    await turnOn(true, true)
    const id = await save(1)
    await after(id)
    await reaches('done')
    await after(id)
    await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers: [] }))
    const nameless = await save(2, { originalTranscript: '[guest] We go.' })
    await after(nameless)
    await after('gone')
    expect(asked).toHaveLength(1)
    expect((await tally()).reading.toRead.map((s) => s.session)).toEqual([nameless])
  })

  it('leaves its chronicle as it was when it fails, says why and is offered again', async () => {
    await turnOn(true, true)
    const id = await save(1)
    const chronicle = async () => (await call('GET', `/library/${id}`)).body
    const before = await chronicle()
    answers = [async () => Promise.reject(new Error('The AI is not there.'))]
    await after(id)
    await reaches('failed')
    expect((await reading())!.message).toContain('The AI is not there.')
    expect(await chronicle()).toEqual(before)
    expect((await tally()).reading.toRead.map((s) => s.session)).toEqual([id])
    refuse = new Error('Your spending limit is used up.')
    await after(id)
    expect(await reading()).toMatchObject({ state: 'failed', campaign: 'Harbour Run', message: expect.stringContaining('limit') })
  })

  it('leaves the question to the page when it would cost more than the yes was for', async () => {
    const { RunRefused } = await import('../../server-runs/index.js')
    await turnOn(true, true)
    const id = await save(1)
    refuse = new RunRefused(409, 'More than you said yes to.', true)
    await after(id)
    // Once the user has answered, no message of it is left behind.
    expect(await reading()).toBeNull()
    expect((await tally()).reading.toRead.map((s) => s.session)).toEqual([id])
  })

  it('says it waits for a chronicle only while one is being written', async () => {
    await turnOn(true, true)
    const seen: string[] = []
    const lend = holdLending()
    const preparing = after(await save(1))
    await vi.waitFor(() => expect(lent.after).toBeDefined())
    seen.push((await reading())!.state)
    lend()
    await preparing
    await reaches('done')
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise<Partial<Found>>((resolve) => (answer = resolve))]
    // Between a chronicle and what was free a moment ago: no pass through "waiting".
    let looked!: () => void
    free = new Promise((resolve) => (looked = resolve))
    await start(await save(2))
    seen.push((await reading())!.state)
    looked()
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    answer({})
    await reaches('done')
    expect(seen).toEqual(['starting', 'reading'])
  })

  it('says which model read when the chosen one is no longer offered', async () => {
    replaced = { from: 'old-model', to: 'new-model' }
    await start(await save(1))
    await reaches('done')
    expect(await reading()).toMatchObject({ replaced: { from: 'old-model', to: 'new-model' } })
  })

  const about = async (id: string) => (await call<SessionReading>('GET', `/wrapped/reading/session/${id}`)).body

  it('says where the session stands: read next, being read, and what was found', async () => {
    await turnOn(true, true)
    const id = await save(1)
    // How much would be read, which its price goes by.
    expect(await about(id)).toMatchObject({ state: 'unread', why: null, letters: (await tally()).reading.toRead[0].letters })
    const go = holdFree()
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise<Partial<Found>>((resolve) => (answer = resolve))]
    void after(id)
    await vi.waitFor(async () => expect(await about(id)).toMatchObject({ state: 'waiting' }))
    go()
    await vi.waitFor(async () => expect(await about(id)).toMatchObject({ state: 'reading' }))
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    answer({ moments: [crime, { ...crime, at: 0, what: 'promise' }] })
    await reaches('done')
    expect(await about(id)).toEqual({ state: 'read', usd: 0.01, found: [{ what: 'crime', count: 1 }, { what: 'promise', count: 1 }], whole: true })
    expect((await call('GET', '/wrapped/reading/session/never-saved')).status).toBe(404)
  })

  it('says that a session was read before when its words have changed since', async () => {
    await turnOn(true, true)
    answers = [async () => ({ moments: [crime] })]
    await start(await save(1))
    await reaches('done')
    const copy = await save(1, { originalTranscript: [...LINES, '[DM] Another ending.'].join('\n') })
    expect(await about(copy)).toMatchObject({ state: 'unread', why: null, again: true })
    expect(await about(await save(2))).toMatchObject({ why: null, again: false })
  })

  it('looks a waiting session up once, and answers from memory after that', async () => {
    await turnOn(true, true)
    const id = await save(1)
    const go = holdFree()
    void after(id)
    await vi.waitFor(async () => expect(await about(id)).toEqual({ state: 'waiting' }))
    // Nothing of the library can be read now.
    const library = path.join(WORK, 'library')
    await fs.rename(library, `${library}-away`)
    expect(await about(id)).toEqual({ state: 'waiting' })
    await fs.rename(`${library}-away`, library)
    let answer!: (found: Partial<Found>) => void
    answers = [() => new Promise<Partial<Found>>((resolve) => (answer = resolve))]
    go()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await fs.rename(library, `${library}-away`)
    expect(await about(id)).toEqual({ state: 'reading' })
    await fs.rename(`${library}-away`, library)
    answer({})
    await reaches('done')
    expect(await about(id)).toMatchObject({ state: 'read' })
  })

  it('says why a session was not read', async () => {
    const { RunRefused } = await import('../../server-runs/index.js')
    await turnOn(true, false)
    const [free, asks, fails, stopped, silent, declined] = [await save(1), await save(2), await save(3), await save(4), await save(5, { originalTranscript: '' }), await save(6)]
    const why = async (id: string) => { const now = await about(id); return now.state === 'unread' ? now.why : now.state }
    expect(await why(free)).toBe('free')
    await turnOn(true, true)
    expect(await why(silent)).toBe('no-words')
    refuse = new RunRefused(409, 'More than you said yes to.', true)
    await after(asks)
    expect(await why(asks)).toBe('asks')
    // Said yes to the new price since: that question is answered.
    await turnOn(true, true, ['openrouter'], 0.35)
    expect(await why(asks)).toBeNull()
    refuse = null
    answers = [async () => Promise.reject(new Error('The AI is not there.')), () => new Promise(() => {}), async () => ({ looked: Object.fromEntries(MOMENT_KINDS.map((k) => [k, 'none' as LookedIn])) })]
    await after(fails)
    await reaches('failed')
    expect(await about(fails)).toMatchObject({ why: 'failed', message: expect.stringContaining('The AI is not there.'), usd: 0.01 })
    await after(stopped)
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    await call('DELETE', '/wrapped/reading')
    // The part it was in is paid for, though it was never done.
    expect(await about(stopped)).toMatchObject({ why: 'stopped', usd: 0.02 })
    await after(declined)
    await reaches('done')
    expect(await why(declined)).toBe('declined')
    // A yes to the page, and the reason of before is gone.
    answers = [async () => ({})]
    await start(asks)
    await vi.waitFor(async () => expect(await why(asks)).toBe('read'))
  })

  it('reads no session the user kept the AI away from, and remembers which', async () => {
    await turnOn(true, true)
    const [kept, other] = [await save(1), await save(2)]
    await after(kept, true)
    expect(asked).toEqual([])
    expect(await about(kept)).toMatchObject({ why: 'left-out' })
    expect((await tally()).reading.toRead.map(({ session, leftOut }) => [session, leftOut]).sort()).toEqual([[kept, true], [other, false]].sort())
    // A correction to that session takes nothing of it away.
    await call('PUT', `/wrapped/facts/${kept}?campaign=Harbour+Run`, { kind: 'attendance', hero: 'PC-Alpha', there: true })
    expect(await about(kept)).toMatchObject({ why: 'left-out' })
    // It is read like any other at a press.
    await start(kept)
    await vi.waitFor(async () => expect(await about(kept)).toMatchObject({ state: 'read' }))
  })

  it('reads the session once the user says who its heroes are', async () => {
    await turnOn(true, true)
    await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers: [] }))
    const id = await save(1, { originalTranscript: '[DM] The lantern hangs there.\n[PC-Beta] Mine.\n[PC-Alpha (Player 1)] I take it, and run off with it.' })
    await after(id)
    expect(await about(id)).toMatchObject({ why: 'no-heroes' })
    expect((await tally()).reading).toMatchObject({ noHeroes: true, heard: ['PC-Alpha (Player 1)', 'PC-Beta'] })
    for (const heroes of [{}, { '[x]': '' }, ['PC-Alpha'], 'PC-Alpha']) expect((await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'heroes', heroes })).status).toBe(400)
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'heroes', heroes: { 'PC-Alpha (Player 1)': 'PC-Alpha', 'PC-Beta': 'PC-Beta' } })
    await reaches('done')
    expect(asked.map((a) => a.heroes)).toEqual([expect.arrayContaining(['PC-Alpha', 'PC-Beta'])])
    expect((await tally()).reading).toMatchObject({ noHeroes: false, heard: [] })
    // One that turned out to be nobody's hero is a voice again.
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'heroes', heroes: { 'PC-Beta': null } })
    const { heroes, unlisted, list } = await tally()
    expect([heroes.map((h) => h.name), unlisted, list.heroes]).toEqual([['PC-Alpha'], ['PC-Beta'], { 'PC-Alpha (Player 1)': 'PC-Alpha' }])
  })

  it('says at once that one was stopped while a chronicle was being written', async () => {
    await turnOn(true, true)
    const id = await save(1)
    const go = holdFree()
    void after(id)
    await vi.waitFor(async () => expect(await about(id)).toEqual({ state: 'waiting' }))
    await call('DELETE', '/wrapped/reading')
    expect(await about(id)).toMatchObject({ state: 'unread', why: 'stopped' })
    go()
    await aWhile()
    expect(asked).toEqual([])
  })

  it('waits for a reading that is under way, and Stop ends the waiting ones too', async () => {
    await turnOn(true, true)
    let answer!: (found: Partial<Found>) => void
    const held = () => new Promise<Partial<Found>>((resolve) => (answer = resolve))
    const ids = [await save(1), await save(2), await save(3)]
    answers = [held, held]
    await start(ids[0])
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await after(ids[1])
    expect(asked).toHaveLength(1)
    answer({})
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    await after(ids[2])
    await call('DELETE', '/wrapped/reading')
    answer({})
    await aWhile()
    expect(asked).toHaveLength(2)
  })

  it('ends when reading by itself is switched off, and one the user began goes on', async () => {
    await turnOn(true, true)
    const [one, other] = [await save(1), await save(2)]
    const lend = holdLending()
    const byItself = after(one)
    await vi.waitFor(() => expect(lent.after).toBeDefined())
    let go = holdFree()
    lend()
    await byItself
    await reaches('waiting')
    await turnOn(true, false)
    go()
    await reaches('stopped')
    expect(asked).toEqual([])
    go = holdFree()
    await start(other)
    go()
    await reaches('done')
    expect(asked).toHaveLength(1)
  })

  it('goes by the settings as they are once no chronicle is being written', async () => {
    await turnOn(true, true)
    const id = await save(1)
    const go = holdFree()
    const waiting = after(id)
    await reaches('waiting')
    expect(lent.after).toBeUndefined()
    await turnOn(true, false)
    go()
    await waiting
    expect(lent.after).toBeUndefined()
    expect(await reading()).toBeNull()
  })

  it('stays stopped when Stop is pressed before it has begun, and calls that no failure', async () => {
    await turnOn(true, true)
    const [one, other] = [await save(1), await save(2)]
    const lend = holdLending()
    const preparing = after(one)
    await vi.waitFor(() => expect(lent.after).toBeDefined())
    await call('DELETE', '/wrapped/reading')
    lend()
    await preparing
    expect((await reading())!.state).toBe('stopped')
    // While it is still being looked up.
    const lookedUp = after(other)
    await call('DELETE', '/wrapped/reading')
    await lookedUp
    // And while another chronicle is being written.
    const go = holdFree()
    const waiting = after(other)
    await reaches('waiting')
    expect(await reading()).toMatchObject({ campaign: 'Harbour Run', sessions: { done: 0, total: 1 } })
    await call('DELETE', '/wrapped/reading')
    await reaches('stopped')
    go()
    await waiting
    await aWhile()
    expect(asked).toEqual([])
    expect((await reading())!.state).toBe('stopped')
  })

  it('has its turn after one of the user that could not begin', async () => {
    await turnOn(true, true)
    const [one, other] = [await save(1), await save(2)]
    let fail!: () => void
    lending = new Promise((_, reject) => (fail = () => reject(new Error('Not connected.'))))
    const users = start(one)
    await vi.waitFor(() => expect(lent.letters).toBeGreaterThan(0))
    await after(other)
    expect(lent.after).toBeUndefined()
    lending = Promise.resolve()
    fail()
    expect((await users).status).toBeGreaterThanOrEqual(400)
    await reaches('done')
    expect(lent.after).toMatchObject({ spentUsd: 0.4 })
  })

  it.each([[true, 'With its chronicle, the session reached your spending limit.'], [false, 'It reached the limit of $0.50 for one reading.']])('says whose limit it reached (own: %s)', async (own, message) => {
    await turnOn(true, true)
    ownLimit = own
    answers = [() => Promise.reject(Object.assign(new Error('cap'), { isRunSpendCap: true }))]
    await after(await save(1))
    await reaches('failed')
    expect((await reading())!.message).toBe(message)
  })
})
