// The Wrappeds the user made: made once, kept as they were, changed one thing
// at a time, and worded by an AI that is stood in for.
import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardWords, MadeSummary, MadeWrapped, Worded } from '../../../../shared/contracts/madeWrapped'
import { tell } from '../../../../shared/wrapped/tell'

let WORK: string
let server: Server
let base: string
/** What the AI answers. */
let answer: (made: MadeWrapped) => Promise<Record<string, CardWords>>
let refuse: Error | null
let asked: number
/** The cards it was asked about, those it refuses, and on which AI. */
let about: string[]
let refused: string[]
let onAi: unknown

const settings = (more: object) => fs.writeFile(path.join(WORK, 'config', 'settings.json'), JSON.stringify({ campaignWrapped: true, ...more }))

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'made-wrapped-test-'))
  await fs.mkdir(path.join(WORK, 'config'))
  answer = async () => ({})
  refuse = null
  asked = 0
  about = []
  refused = []
  onAi = null
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<object>('../../../platform/appData.js')
    const dir = (name: string) => () => path.join(WORK, name)
    return { ...actual, configDir: dir('config'), settingsFile: dir('config/settings.json'), sessionFactsDir: dir('session-facts'), sessionRollsDir: dir('session-rolls'), chronicleLibraryDir: dir('library'), sessionsRoot: dir('sessions'), speakersFile: dir('speakers.json') }
  })
  vi.doMock('../../../platform/loreRoot.js', async () => ({ ...(await vi.importActual<object>('../../../platform/loreRoot.js')), resolveLoreRoot: async () => ({ root: null }) }))
  vi.doMock('../../../../shared/engine/pipeline/wordCards.js', async () => ({
    ...(await vi.importActual<object>('../../../../shared/engine/pipeline/wordCards.js')),
    wordCards: async ({ made, cards }: { made: MadeWrapped; cards: { card: { id: string } }[] }) => {
      asked += 1
      about = cards.map((t) => t.card.id)
      return { words: await answer(made), cards: 4, refused }
    },
  }))
  const { campaignWrappedRouter, handOver, madeRouter } = await import('../index.js')
  const { chronicleLibraryRouter, whenDeleting } = await import('../../library/index.js')
  whenDeleting(handOver)
  await settings({})
  await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers: [1, 2].map((n) => ({ discordUserId: `${n}`, playerName: `Player ${n}`, characterName: ['PC-Alpha', 'PC-Beta'][n - 1] })) }))
  const runs = {
    aside: async (_browser: unknown, _letters: number, other: unknown) => {
      onAi = other
      if (refuse) throw refuse
      return { session: null, limitUsd: 0.5, spentUsd: () => 0.02, ask: <T>(work: () => Promise<T>) => work() }
    },
  }
  const app = express()
  app.use('/wrapped/made', madeRouter(runs as unknown as Parameters<typeof madeRouter>[0]))
  app.use('/wrapped', campaignWrappedRouter({ busy: () => false, heroesKnown: async () => {} }))
  app.use('/library', express.json(), chronicleLibraryRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  for (const m of ['../../../platform/appData.js', '../../../platform/loreRoot.js', '../../../../shared/engine/pipeline/wordCards.js']) vi.doUnmock(m)
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function call<T = { error?: string }>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as T }
}
const save = async (sessionNumber: number, more = {}): Promise<string> =>
  (await call<{ id: string }>('POST', '/library', {
    campaign: 'Harbour Run', sessionNumber, chronicle: 'Text',
    originalTranscript: `[PC-Alpha (Player 1)] The lantern, session ${sessionNumber}.\n[PC-Beta (Player 2)] The lantern! Damn it, ${sessionNumber}.\n[PC-Beta (Player 2)] That lantern again.`,
    extras: { jests: [`PC-Beta bows to a lantern in ${sessionNumber}.`] },
    ...more,
  })).body.id
const count = (name: string, id: string) => call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'counter', counter: { id, name, wordings: [name], hero: null } })
const make = (query = '') => call<MadeWrapped>('POST', `/wrapped/made?campaign=Harbour+Run${query}`)
const list = async () => (await call<{ made: MadeSummary[] }>('GET', '/wrapped/made?campaign=Harbour+Run')).body.made
const get = (id: string) => call<MadeWrapped>('GET', `/wrapped/made/${id}`)
const change = (id: string, body: unknown) => call<MadeWrapped>('PUT', `/wrapped/made/${id}`, body)
const word = (id: string, other?: unknown) => call<Worded & { error?: string }>('POST', `/wrapped/made/${id}/words`, { browser: {}, other })
const jokeOf = (made: MadeWrapped) => tell(made).find((t) => t.card.kind === 'joke')!

async function madeOne(): Promise<MadeWrapped> {
  await save(1)
  await save(2)
  await count('lantern', 'w1')
  return (await make()).body
}

describe('/api/campaign-wrapped/made', () => {
  it('makes one of the sessions that were asked for, in the tone of the humour setting', async () => {
    await settings({ humour: { level: 'dark', ideas: ['dry-wit'], notes: 'The feud with a lighthouse' } })
    await save(1)
    await save(2)
    await save(3)
    await count('lantern', 'w1')
    const { status, body } = await make('&range=numbers&from=1&to=2')
    expect(status).toBe(200)
    expect(body).toMatchObject({ campaign: 'Harbour Run', covers: 'Sessions 1 to 2', tone: 'dark', humour: { level: 'dark', from: 'setting', ideas: ['dry-wit'], words: ['feud', 'lighthouse'] }, heroes: ['PC-Alpha', 'PC-Beta'], out: [] })
    expect(body.sessions).toHaveLength(2)
    expect(jokeOf(body).headline).toBe('“lantern”, 4 times')
    expect(await list()).toEqual([{ id: body.id, covers: body.covers, madeAt: body.madeAt }])
    expect(JSON.stringify(body)).not.toMatch(/Player \d/)
  })

  it('stays as it was when a session is deleted, and goes only when it is deleted itself', async () => {
    const made = await madeOne()
    for (const id of made.sessions) await call('DELETE', `/library/${id}`)
    expect((await get(made.id)).body).toEqual(made)
    await call('DELETE', `/wrapped/made/${made.id}`)
    expect((await get(made.id)).status).toBe(404)
    expect(await list()).toEqual([])
  })

  it('is still listed when its campaign goes on under another id, as after a restore', async () => {
    const made = await madeOne()
    const file = path.join(WORK, 'config', 'campaigns.json')
    const campaigns = JSON.parse(await fs.readFile(file, 'utf8'))
    const { id } = campaigns.campaigns[0]
    campaigns.campaigns[0] = { ...campaigns.campaigns[0], id: 'from-the-backup', earlierIds: [id] }
    await fs.writeFile(file, JSON.stringify(campaigns))
    expect(made.campaignId).toBe(id)
    expect((await list()).map((m) => m.id)).toEqual([made.id])
  })

  it("waits with a file whose humour can't be read, and changes nothing in it", async () => {
    const { id, ...made } = await madeOne()
    const file = path.join(WORK, 'session-facts/made', `${id}.json`)
    await fs.writeFile(file, JSON.stringify({ ...made, id, humour: { ...made.humour, words: [3] } }))
    expect((await get(id)).status).toBe(409)
  })

  it('keeps which lines were dropped, never the last, and takes back the joke an AI made of them', async () => {
    const quotes = [{ speaker: 'PC-Alpha, PC-Beta', line: 'x', exchange: [{ speaker: 'PC-Alpha', line: 'Is it dead?' }, { speaker: 'PC-Beta', line: 'It is now.' }] }]
    await save(1, { extras: { quotes } })
    await count('lantern', 'w1')
    const { body: made } = await make()
    const of = (m: MadeWrapped) => tell(m).find((t) => t.card.kind === 'quote')!
    const { id: card } = of(made).card
    answer = async () => ({ [card]: { headline: '{line}', under: 'Checked, {who}.' } })
    expect(of((await word(made.id)).body.made).by).toBe('ai')
    const { body } = await change(made.id, { kind: 'piece', card, piece: 0, on: false })
    expect([body.dropped, of(body).by, of(body).body]).toMatchObject([{ [card]: [0] }, 'tomes', { lines: [{ text: 'It is now.' }] }])
    expect((await change(made.id, { kind: 'piece', card, piece: 1, on: false })).status).toBe(400)
    expect((await change(made.id, { kind: 'piece', card, piece: 7, on: false })).status).toBe(404)
    expect((await change(made.id, { kind: 'piece', card, piece: 0, on: true })).body.dropped).toEqual({})
  })

  it('asks another AI about the refused cards alone, only when the user picks one', async () => {
    const made = await madeOne()
    const { id: card } = jokeOf(made).card
    refused = [card]
    expect((await word(made.id)).body.made.refused).toEqual({ cheeky: [card] })
    expect(onAi).toBeUndefined()
    expect(about.length).toBeGreaterThan(1)
    refused = []
    answer = async () => ({ [card]: { headline: '{what}, {count}', under: 'Again.' } })
    const other = { provider: 'openrouter', model: 'a/model' }
    const { body } = await word(made.id, other)
    expect([onAi, about, body.made.refused, jokeOf(body.made).by]).toEqual([other, [card], { cheeky: [] }, 'ai'])
    expect((await word(made.id, other)).status).toBe(400)
    for (const odd of [{ provider: 'nobody' }, { provider: 'gemini' }, { provider: 'openrouter', model: 7 }, 'openrouter']) expect((await word(made.id, odd)).status).toBe(400)
    expect(asked).toBe(2)
  })

  it('keeps every change, and words for each tone', async () => {
    const made = await madeOne()
    const { id: card } = jokeOf(made).card
    await change(made.id, { kind: 'words', card, words: { headline: '4 times, and still funny', under: '' } })
    await change(made.id, { kind: 'show', card, on: false })
    await change(made.id, { kind: 'tone', tone: 'filthy' })
    const { body } = await change(made.id, { kind: 'out', hero: 'PC-Alpha', out: true })
    expect(body).toMatchObject({ tone: 'filthy', out: ['PC-Alpha'], show: { [card]: false }, words: { cheeky: { [card]: { headline: '{count}, and still funny', by: 'you' } } } })
    expect(jokeOf(body).by).toBe('tomes')
    expect((await get(made.id)).body).toEqual(body)
    await change(made.id, { kind: 'tone', tone: 'cheeky' })
    expect((await change(made.id, { kind: 'words', card, words: null })).body.words.cheeky).toEqual({})
  })

  it('has two changes at once both kept', async () => {
    const made = await madeOne()
    await Promise.all(made.cards.map((c) => change(made.id, { kind: 'show', card: c.id, on: true })))
    expect(Object.keys((await get(made.id)).body.show)).toHaveLength(made.cards.length)
  })

  it.each([
    [{ kind: 'tone', tone: 'rude' }, 400], [{ kind: 'show', card: 'open-0' }, 400], [{ kind: 'words', card: 'open-0', words: { headline: ' ', under: '' } }, 400],
    [{ kind: 'words', card: 'open-0', words: { headline: 'x'.repeat(141), under: '' } }, 400], [{ kind: 'show', card: 'nothing', on: true }, 404], [{}, 400],
  ])('refuses %j', async (body, status) => {
    expect((await change((await madeOne()).id, body)).status).toBe(status)
  })

  it('says why it makes none', async () => {
    expect((await make()).body).toMatchObject({ error: expect.stringContaining('no saved sessions') })
    await save(1, { originalTranscript: 'words without a name', extras: undefined })
    expect((await make('&range=numbers&from=5&to=6')).body).toMatchObject({ error: 'There is no session in that range.' })
    expect((await make()).body).toMatchObject({ error: expect.stringContaining('too little') })
    expect((await make('&range=last')).status).toBe(400)
    expect((await get('..%2Fsecret')).status).toBe(400)
  })

  it('says which part is too long, when a topic is', async () => {
    const res = await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'never', topics: ['spider'.repeat(200)] })
    expect([res.status, res.body.error]).toEqual([400, expect.stringContaining('one of the words is too long')])
  })

  it('makes none while it cannot tell what never to joke about', async () => {
    await save(1)
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'never', topics: ['lantern'] })
    const lists = path.join(WORK, 'session-facts', 'lists')
    for (const file of await fs.readdir(lists)) await fs.writeFile(path.join(lists, file), '{"broken')
    const { status, body } = (await make()) as { status: number; body: { error?: string } }
    expect(status).toBe(409)
    expect(body.error).toContain('never to joke about')
    expect(await list()).toEqual([])
  })

  it('says so when a card in the file is not one', async () => {
    const { id } = await madeOne()
    const file = path.join(WORK, 'session-facts', 'made', `${id}.json`)
    const saved = JSON.parse(await fs.readFile(file, 'utf8'))
    delete saved.cards[1].body
    await fs.writeFile(file, JSON.stringify(saved))
    expect((await get(id)).status).toBe(409)
  })

  it('does not take a file it cannot read for one that was deleted', async () => {
    const made = await madeOne()
    await fs.writeFile(path.join(WORK, 'session-facts', 'made', `${made.id}.json`), '{"version":1')
    expect((await get(made.id)).status).toBe(409)
    expect((await change(made.id, { kind: 'tone', tone: 'dark' })).status).toBe(409)
    expect(await list()).toEqual([])
  })
})

describe('what never gets on a card, or into a list', () => {
  it('refuses words that are sexual about a child, and says why', async () => {
    const made = await madeOne()
    const refused = await call('PUT', `/wrapped/made/${made.id}`, { kind: 'words', card: jokeOf(made).card.id, words: { headline: 'He had sex with a child', under: '' } })
    expect(refused).toMatchObject({ status: 400, body: { error: expect.stringContaining('Choose other words') } })
    expect((await get(made.id)).body).toEqual(made)
  })

  it("keeps a player's name out of what is never joked about, where an AI would read it", async () => {
    await save(1)
    await save(2)
    await count('lantern', 'w1')
    await call('PUT', '/wrapped/list?campaign=Harbour+Run', { kind: 'never', topics: ['Player 1', 'Player 1’s boat'] })
    expect((await make()).body.never).toEqual(['PC-Alpha', 'PC-Alpha’s boat'])
  })

  it('lists none that would open another, and deletes one with its copies', async () => {
    const made = await madeOne()
    const dir = path.join(WORK, 'session-facts', 'made')
    await change(made.id, { kind: 'tone', tone: 'dark' })
    await fs.copyFile(path.join(dir, `${made.id}.json`), path.join(dir, `${made.id} (from backup).json`))
    expect(await list()).toHaveLength(1)
    expect((await fs.readdir(path.join(dir, '.backups'))).length).toBeGreaterThan(0)
    await call('DELETE', `/wrapped/made/${made.id}`)
    expect(await fs.readdir(path.join(dir, '.backups'))).toEqual([])
  })
})

describe('words by an AI', () => {
  it("are kept for the tone they are for, and never replace the user's own", async () => {
    const made = await madeOne()
    const joke = jokeOf(made).card.id
    answer = async ({ cards }) => {
      // The user types while it writes.
      await change(made.id, { kind: 'words', card: joke, words: { headline: 'Mine', under: '' } })
      return Object.fromEntries(cards.map((c) => [c.id, { headline: 'Theirs', under: '' }]))
    }
    const { body } = await word(made.id)
    expect(body).toMatchObject({ worded: made.cards.length, asked: 4, spentUsd: 0.02 })
    expect(body.made.words.cheeky![joke]).toEqual({ headline: 'Mine', under: '', by: 'you' })
    expect(body.made.words.cheeky!['open-0']).toEqual({ headline: 'Theirs', under: '', by: 'ai' })
    expect(Object.keys(body.made.words)).toEqual(['cheeky'])
  })

  it('says plainly what stopped it, and leaves the cards as they were', async () => {
    const made = await madeOne()
    answer = async () => {
      throw Object.assign(new Error('spent'), { isRunSpendCap: true })
    }
    expect(await word(made.id)).toMatchObject({ status: 502, body: { error: 'It reached the limit of $0.50.' } })
    expect((await get(made.id)).body).toEqual(made)
    await settings({ campaignWrapped: false })
    expect((await word(made.id)).status).toBe(409)
    expect(asked).toBe(1)
  })

  it('are asked for once at a time', async () => {
    const made = await madeOne()
    let go = () => {}
    answer = () => new Promise((resolve) => { go = () => resolve({}) })
    const first = word(made.id)
    await vi.waitFor(() => expect(asked).toBe(1))
    expect((await word(made.id)).status).toBe(409)
    go()
    expect((await first).status).toBe(200)
    answer = async () => ({})
    expect((await word(made.id)).status).toBe(200)
  })
})
