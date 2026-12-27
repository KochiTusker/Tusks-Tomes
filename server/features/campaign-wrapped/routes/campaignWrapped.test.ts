import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { WrappedView } from '../../../../shared/contracts/campaignTally'

let WORK: string
let server: Server
let base: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'campaign-wrapped-test-'))
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    const dir = (name: string) => () => path.join(WORK, name)
    return { ...actual, configDir: dir('config'), sessionFactsDir: dir('session-facts'), sessionRollsDir: dir('session-rolls'), chronicleLibraryDir: dir('library'), sessionsRoot: dir('sessions'), speakersFile: dir('speakers.json') }
  })
  vi.doMock('../../../platform/loreRoot.js', async () => ({
    ...(await vi.importActual<object>('../../../platform/loreRoot.js')),
    resolveLoreRoot: async () => ({ root: null }),
  }))
  const { campaignWrappedRouter } = await import('./campaignWrapped.js')
  const { chronicleLibraryRouter } = await import('../../library/index.js')
  await fs.writeFile(path.join(WORK, 'speakers.json'), JSON.stringify({ version: 1, speakers: [{ discordUserId: '1', playerName: 'Player 1', characterName: 'PC-Alpha' }] }))
  const app = express()
  app.use('/wrapped', campaignWrappedRouter({ busy: () => false, heroesKnown: async () => {} }))
  app.use('/library', express.json(), chronicleLibraryRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  vi.doUnmock('../../../platform/appData.js')
  vi.doUnmock('../../../platform/loreRoot.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function call(method: string, url: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, text: await res.text() }
}
const view = async (query = '') => JSON.parse((await call('GET', `/wrapped?${query}`)).text) as WrappedView
const get = async (query: string) => (await view(query)).tally!
const change = (campaign: string, body: unknown) => call('PUT', `/wrapped/list?${new URLSearchParams({ campaign })}`, body)
const save = async (campaign: string, sessionNumber: number, more = {}): Promise<string> =>
  JSON.parse((await call('POST', '/library', { campaign, sessionNumber, chronicle: 'Text', originalTranscript: `[PC-Alpha (Player 1)] The lantern, session ${sessionNumber}.`, ...more })).text).id
const LANTERN = { kind: 'counter', counter: { id: 'w1', name: 'lantern', wordings: ['lantern'], hero: null } }

/** A transcribed recording of three to four hours, still in Tomes. */
async function recording(id: string, talk: string[]) {
  const dir = path.join(WORK, 'sessions', id)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, sessionId: id, startedAt: '2027-01-01', participants: [], processing: { transcribedAt: '2027-01-01', sbvPath: 'session.sbv' } }))
  await fs.writeFile(path.join(dir, 'session.sbv'), talk.map((l, i) => `3:${String(i).padStart(2, '0')}:00.000,3:${String(i).padStart(2, '0')}:30.000\n${l}`).join('\n\n'))
}

describe('/api/campaign-wrapped', () => {
  it('lists campaigns by the name they have in Tomes, a reforge counted once', async () => {
    await save('harbour  run', 1)
    await new Promise((r) => setTimeout(r, 5))
    await save('Harbour Run', 1)
    await save('Harbour Run', 2)
    expect((await view()).campaigns).toEqual([{ name: 'harbour  run', sessions: 2 }])
  })

  it('has nothing to add up before the first session, and shows another campaign once the one asked for has gone', async () => {
    expect(await view()).toEqual({ campaigns: [], tally: null })
    await save('Harbour Run', 1)
    expect((await get('campaign=Gone')).campaign).toBe('Harbour Run')
  })

  it('answers a change with the page as it stands after it', async () => {
    const id = await save('Harbour Run', 1)
    const listed = JSON.parse((await change('Harbour Run', LANTERN)).text) as WrappedView
    expect(listed.tally!.counters[0]).toMatchObject({ id: 'w1', total: 1 })
    const corrected = JSON.parse((await call('PUT', `/wrapped/facts/${id}?campaign=Harbour+Run`, { kind: 'moment', id: listed.tally!.counters[0].moments[0].id, counts: false })).text) as WrappedView
    expect(corrected).toEqual(await view('campaign=Harbour+Run'))
    expect(corrected.tally!.counters[0].total).toBe(0)
  })

  it('goes on with what was tracked under an earlier id of the campaign, once', async () => {
    const lists = path.join(WORK, 'session-facts', 'lists')
    const word = (id: string) => ({ id, name: id, wordings: [id], hero: null })
    const list = (...words: string[]) => JSON.stringify({ version: 1, sources: 'both', off: words.slice(1), counters: words.map(word), heroes: {} })
    await fs.mkdir(lists, { recursive: true })
    await fs.mkdir(path.join(WORK, 'config'), { recursive: true })
    await fs.writeFile(path.join(WORK, 'config', 'campaigns.json'), JSON.stringify({ version: 1, currentId: null, places: {}, campaigns: [{ id: 'here', name: 'Harbour Run', createdAt: '', home: 'shared', earlierIds: ['there'] }] }))
    await fs.writeFile(path.join(lists, 'there.json'), list('lantern', 'dragon'))
    const id = await save('Harbour Run', 1)
    // A session that came back carries the other id, and is this campaign's.
    const file = path.join(WORK, 'library', `${id}.json`)
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('"here"', '"there"'))
    expect(JSON.parse((await call('GET', `/library/${id}`)).text).campaignId).toBe('here')
    const counted = async () => (await get('campaign=Harbour%20Run')).list
    expect((await counted()).counters.map((c) => c.id)).toEqual(['lantern', 'dragon'])
    await fs.writeFile(path.join(lists, 'here.json'), list('torch'))
    expect(await counted()).toMatchObject({ counters: [{ id: 'torch' }, { id: 'lantern' }, { id: 'dragon' }], off: ['dragon'] })
    expect((await call('PUT', '/wrapped/list?campaign=Harbour%20Run', { kind: 'remove', id: 'lantern' })).status).toBe(200)
    expect((await counted()).counters.map((c) => c.id)).toEqual(['torch', 'dragon'])
    expect(await fs.readFile(path.join(lists, 'there.json'), 'utf8')).toBe(list('lantern', 'dragon'))
    // What the table wants no joke about goes along too.
    await fs.writeFile(path.join(lists, 'here.json'), JSON.stringify({ ...JSON.parse(list('torch')), never: ['spiders'] }))
    await fs.writeFile(path.join(lists, 'there.json'), JSON.stringify({ ...JSON.parse(list('dragon')), never: ['drowning'], notJokes: ['right then'] }))
    expect(await counted()).toMatchObject({ never: ['spiders', 'drowning'], notJokes: ['right then'] })
    await fs.writeFile(path.join(lists, 'here.json'), JSON.stringify({ ...JSON.parse(list('torch', 'dragon')), off: ['dragon'], joined: ['there'] }))
    // Another computer had joined one of its own, and removed a word of it since.
    await fs.writeFile(path.join(WORK, 'config', 'campaigns.json'), JSON.stringify({ version: 1, currentId: null, places: {}, campaigns: [{ id: 'here', name: 'Harbour Run', createdAt: '', home: 'shared', earlierIds: ['there', 'older', 'third'] }] }))
    await fs.writeFile(path.join(lists, 'older.json'), list('removed-there'))
    await fs.writeFile(path.join(lists, 'third.json'), JSON.stringify({ ...JSON.parse(list('bell')), joined: ['older'] }))
    expect((await counted()).counters.map((c) => c.id)).toEqual(['torch', 'dragon', 'bell'])
    // Two that had each joined the other: one of them counts.
    await fs.writeFile(path.join(lists, 'older.json'), JSON.stringify({ ...JSON.parse(list('drum')), joined: ['third'] }))
    expect((await counted()).counters.map((c) => c.id)).toEqual(['torch', 'dragon', 'drum'])
  })

  it('lets a list that is over the limit be changed, and not grow', async () => {
    const lists = path.join(WORK, 'session-facts', 'lists')
    const counter = (n: number) => ({ id: `w${n}`, name: `w${n}`, wordings: Array.from({ length: 250 }, (_, i) => `w${n} ${i}`), hero: null })
    await fs.mkdir(lists, { recursive: true })
    await fs.mkdir(path.join(WORK, 'config'), { recursive: true })
    await fs.writeFile(path.join(WORK, 'config', 'campaigns.json'), JSON.stringify({ version: 1, currentId: null, places: {}, campaigns: [{ id: 'here', name: 'Harbour Run', createdAt: '', home: 'shared' }] }))
    await fs.writeFile(path.join(lists, 'here.json'), JSON.stringify({ version: 1, sources: 'both', off: [], counters: Array.from({ length: 120 }, (_, n) => counter(n)), heroes: {} }))
    const change = async (c: object) => (await call('PUT', '/wrapped/list?campaign=Harbour%20Run', c)).status
    expect(await change({ kind: 'track', id: 'w1', on: false })).toBe(200)
    expect(await change({ kind: 'remove', id: 'w2' })).toBe(200)
    expect(await change({ kind: 'counter', counter: { id: 'more', name: 'more', wordings: ['more'], hero: null } })).toBe(400)
    expect(await change({ kind: 'wording', id: 'w3', wording: 'one more', on: true })).toBe(400)
  })

  it('keeps a list for each campaign and counts what is on it', async () => {
    await save('Harbour Run', 1)
    await save('Other', 1)
    expect((await change('Harbour Run', LANTERN)).status).toBe(200)
    expect((await get('campaign=harbour%20run')).counters).toMatchObject([{ id: 'w1', total: 1 }, { id: 'swearing' }])
    expect((await get('campaign=Other')).counters).toHaveLength(1)
    expect((await call('GET', '/wrapped/csv?campaign=Harbour%20Run')).text).toContain(',lantern,PC-Alpha,1,,')
  })

  it('goes by the lasting id of a campaign, and offers the open one first', async () => {
    const id = await save('Harbour Run', 1)
    await save('Other', 1)
    const { changeCampaigns, findCampaign } = await import('../../../platform/campaigns.js')
    const harbour = (await findCampaign({ campaign: 'Harbour Run' }))!
    await changeCampaigns((all) => void (all.currentId = harbour.id))
    // A record whose typed name is another's still belongs to its id.
    const file = path.join(WORK, 'library', `${id}.json`)
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), campaign: 'Typed otherwise' }))
    expect((await view()).campaigns).toEqual([{ name: 'Harbour Run', sessions: 1 }, { name: 'Other', sessions: 1 }])
    await change('Harbour Run', LANTERN)
    expect((await get('campaign=Harbour%20Run')).sessions).toMatchObject([{ id }])
    expect(await fs.readdir(path.join(WORK, 'session-facts', 'lists'))).toEqual([`${harbour.id}.json`])
  })

  it('takes words added in two tabs, and more than a list starts with', async () => {
    await save('Harbour Run', 1)
    const add = (wording: string) => change('Harbour Run', { kind: 'wording', id: 'swearing', wording, on: true })
    await Promise.all(['frak', 'gods', 'blast', 'drat', 'heck', 'zounds'].map(add))
    expect((await get('campaign=Harbour%20Run')).list.counters[0].wordings).toEqual(expect.arrayContaining(['frak', 'gods', 'blast', 'drat', 'heck', 'zounds']))
  })

  it('moves a list from before its campaign had an id to that id with the next change', async () => {
    await save('Harbour Run', 1)
    await change('Harbour Run', LANTERN)
    const lists = path.join(WORK, 'session-facts', 'lists')
    const [byId] = await fs.readdir(lists)
    const old = `${createHash('sha256').update('harbour run').digest('hex').slice(0, 32)}.json`
    await fs.rename(path.join(lists, byId), path.join(lists, old))
    expect((await get('campaign=Harbour%20Run')).counters[0].id).toBe('w1')
    await change('Harbour Run', { kind: 'track', id: 'hours', on: false })
    expect((await fs.readdir(lists)).sort()).toEqual([byId, old].sort())
    expect(JSON.parse(await fs.readFile(path.join(lists, byId), 'utf8'))).toMatchObject({ off: ['hours'], counters: [{ id: 'w1' }, { id: 'swearing' }] })
  })

  it('says when a chronicle or a dice file could not be read, and does not call that a folder out of reach', async () => {
    const id = await save('Harbour Run', 1)
    const file = (await fs.readdir(WORK, { recursive: true })).find((f) => f.endsWith(`${id}.json`))!
    await fs.writeFile(path.join(WORK, path.dirname(file), 'half.json'), '{ half a fi')
    await fs.mkdir(path.join(WORK, 'session-rolls'), { recursive: true })
    await fs.writeFile(path.join(WORK, 'session-rolls', `${'a'.repeat(32)}.json`), '{ half a fi')
    expect(await get('campaign=Harbour%20Run')).toMatchObject({ unread: 2, outOfReach: false })
  })

  it('keeps a correction through a reforge, a deleted copy and a move to another campaign, and can take it back', async () => {
    const first = await save('Harbour Run', 1)
    const again = await save('Harbour Run', 1)
    for (const campaign of ['Harbour Run', 'Other']) await change(campaign, LANTERN)
    const [moment] = (await get('campaign=Harbour%20Run')).counters[0].moments
    const answer = (counts: boolean, id = again) => call('PUT', `/wrapped/facts/${id}`, { kind: 'moment', id: moment.id, counts })
    expect((await answer(false)).status).toBe(200)
    const total = async (campaign: string) => (await get(`campaign=${campaign}`)).counters[0].total
    expect(await total('Harbour Run')).toBe(0)
    await call('DELETE', `/library/${again}`)
    expect(await total('Harbour Run')).toBe(0)
    await call('PUT', `/library/${first}`, { campaign: 'Other' })
    expect([await total('Harbour Run'), await total('Other')]).toEqual([0, 0])
    await answer(true, first)
    expect(await total('Other')).toBe(1)
  })

  it('gives an older session its first transcript and length from the recording, and changes nothing it had', async () => {
    const talk = Array.from({ length: 60 }, (_, i) => `[PC-Alpha (Player 1)] Then ${i} we carried barrel ${i * 7} up to Oldname and back across the yard.`)
    const old = { originalTranscript: undefined, groundedTranscript: talk.join('\n').replaceAll('Oldname', 'Newname') }
    const other = talk.map((l) => l.replace('barrel', 'one crate and').replace('across', 'around'))
    const id = await save('Harbour Run', 1, old)
    const known = await save('Harbour Run', 2, { ...old, groundedTranscript: other.join('\n'), playedMinutes: 30 })
    await save('Harbour Run', 3, { originalTranscript: undefined, groundedTranscript: '[PC-Alpha (Player 1)] Nobody recorded this one at all, sorry about that.' })
    await recording('rec-1', talk)
    await recording('rec-2', other)

    const answer = await call('POST', '/wrapped/recordings', { campaign: 'Harbour Run' })
    expect(JSON.parse(answer.text)).toEqual({ found: 2, missing: 1 })
    const [first, second] = await Promise.all([id, known].map(async (x) => JSON.parse((await call('GET', `/library/${x}`)).text)))
    expect(first).toMatchObject({ chronicle: 'Text', groundedTranscript: old.groundedTranscript, recordedMinutes: 240 })
    expect(first.originalTranscript).toContain('up to Oldname')
    expect(first.originalTranscript).not.toContain('3:00:00')
    expect(second.playedMinutes).toBe(30)
    expect((await get('campaign=Harbour%20Run')).sessions.map((s) => [s.minutes, s.recorded, s.words])).toEqual([[240, true, 'original'], [30, false, 'original'], [null, false, 'corrected']])
    expect(JSON.parse((await call('POST', '/wrapped/recordings', { campaign: 'Harbour Run' })).text)).toEqual({ found: 0, missing: 1 })
  })

  it('keeps no delete waiting for work of its own, where it has nothing to hand over', async () => {
    const id = await save('Harbour Run', 1)
    const { inTurn } = await import('../services/campaignSessions.js')
    let done = () => {}
    void inTurn(() => new Promise<void>((resolve) => { done = resolve }))
    expect((await call('DELETE', `/library/${id}`)).status).toBe(200)
    done()
  })

  it('takes changes to a list from two tabs, and keeps a copy of a list it cannot read', async () => {
    await save('Harbour Run', 1)
    const alter = (c: object) => change('Harbour Run', c)
    await Promise.all([alter(LANTERN), alter({ kind: 'track', id: 'hours', on: false }), alter({ kind: 'sources', sources: 'transcripts' })])
    expect((await get('campaign=Harbour%20Run')).list).toMatchObject({ sources: 'transcripts', off: ['hours'], counters: [{ id: 'w1' }, { id: 'swearing' }] })

    const lists = path.join(WORK, 'session-facts', 'lists')
    const [file] = (await fs.readdir(lists)).filter((f) => f.endsWith('.json'))
    await fs.writeFile(path.join(lists, file), '{ half a fi')
    expect((await get('campaign=Harbour%20Run')).unread).toBe(1)
    await alter(LANTERN)
    expect((await get('campaign=Harbour%20Run')).unread).toBe(0)
    const [kept] = (await fs.readdir(lists)).filter((f) => f.includes('.damaged-'))
    expect(await fs.readFile(path.join(lists, kept), 'utf8')).toBe('{ half a fi')
  })

  it('leaves the words of a session the user has answered about', async () => {
    const talk = Array.from({ length: 60 }, (_, i) => `[PC-Alpha (Player 1)] Then ${i} we carried barrel ${i * 7} with a lantern across the yard to Oldname.`)
    const id = await save('Harbour Run', 1, { originalTranscript: undefined, groundedTranscript: talk.join('\n').replaceAll('Oldname', 'Newname') })
    await change('Harbour Run', LANTERN)
    const before = (await get('campaign=Harbour%20Run')).counters[0]
    await call('PUT', `/wrapped/facts/${id}`, { kind: 'moment', id: before.moments[0].id, counts: false })
    await recording('rec-1', talk)
    await call('POST', '/wrapped/recordings', { campaign: 'Harbour Run' })
    const after = await get('campaign=Harbour%20Run')
    expect([after.counters[0].total, after.sessions[0].minutes]).toEqual([before.total - 1, 240])
  })

  it('loses no answer when two arrive together', async () => {
    const id = await save('Harbour Run', 1)
    await Promise.all(['PC-Alpha', 'PC-Beta', 'PC-Gamma'].map((hero) => call('PUT', `/wrapped/facts/${id}`, { kind: 'attendance', hero, there: false })))
    const file = JSON.parse(await fs.readFile(path.join(WORK, 'session-facts', `${id}.json`), 'utf8'))
    expect(Object.keys(file.attendance).sort()).toEqual(['PC-Alpha', 'PC-Beta', 'PC-Gamma'])
  })

  it.each([
    ['GET', '/wrapped/csv', undefined, 400],
    ['PUT', '/wrapped/list', { kind: 'track', id: 'hours', on: false }, 400],
    ['GET', '/wrapped?campaign=a&range=numbers&from=5&to=2', undefined, 400],
    ['GET', '/wrapped?campaign=a&range=dates&from=2027-02-31&to=2027-03-01', undefined, 400],
    ['GET', '/wrapped/csv?campaign=a&range=last&count=0', undefined, 400],
    ['PUT', '/wrapped/list?campaign=a', { kind: 'sources', sources: 'elsewhere' }, 400],
    ['PUT', '/wrapped/list?campaign=a', { kind: 'counter', counter: { id: 'x', name: 'x', wordings: [], hero: null } }, 400],
    ['POST', '/wrapped/recordings', {}, 400],
    ['PUT', '/wrapped/facts/..%2Fsettings', { kind: 'moment', id: 'x', counts: false }, 400],
    ['PUT', '/wrapped/facts/never-saved', { kind: 'moment', id: 'x', counts: false }, 404],
    ['PUT', '/wrapped/facts/never-saved', { kind: 'down', id: 'x', place: 'the moon' }, 400],
  ])('refuses %s %s', async (method, url, body, status) => {
    expect((await call(method, url, body)).status).toBe(status)
  })
})
