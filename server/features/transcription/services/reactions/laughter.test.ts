import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { tagTableLaughs } from './laughter.js'

// ----- marking the transcript -----

const cue = (from: string, to: string, text: string) => `0:00:${from}.000,0:00:${to}.000\n${text}\n`

describe('tagTableLaughs', () => {
  const sbv = [cue('01', '03', '[PC-Alpha] The mule is in charge.'), cue('04', '05', '[PC-Beta] Since when?'), cue('30', '31', '[PC-Alpha] Onward.')].join('\n')
  const laugh = (startMs: number, people = 2, lengthMs = 1_000) => ({
    startMs,
    endMs: startMs + lengthMs,
    userIds: Array.from({ length: people }, (_, i) => `p${i}`),
  })

  it('marks the last line said before the laugh, once', () => {
    const tagged = tagTableLaughs(sbv, [laugh(5_500), laugh(6_500)])
    expect(tagged).toBe(sbv.replace('Since when?', 'Since when? [table laughed]'))
  })

  it('leaves out a laugh long after the last line, or before the first', () => {
    expect(tagTableLaughs(sbv, [laugh(500), laugh(25_000)])).toBe(sbv)
    expect(tagTableLaughs(sbv, [])).toBe(sbv)
  })

  it('keeps the laughs most people joined when there are too many', () => {
    const long = Array.from({ length: 40 }, (_, i) => `0:${String(i).padStart(2, '0')}:00.000,0:${String(i).padStart(2, '0')}:02.000\n[PC-Alpha] line ${i}\n`).join('\n')
    const laughs = Array.from({ length: 40 }, (_, i) => laugh(i * 60_000 + 3_000, i >= 30 ? 4 : 2, i))
    const marked = tagTableLaughs(long, laughs).split('\n').filter((l) => l.includes('[table laughed]'))
    expect(marked).toHaveLength(20)
    for (let i = 30; i < 40; i++) expect(marked).toContain(`[PC-Alpha] line ${i} [table laughed]`)
  })
})

// ----- a session, with a stand-in for the Python listener -----

const SESSION = 'session-alpha'
// Answers like scripts/whisper/laughter.py, and counts its runs.
const LISTENER = `
const fs = require('node:fs')
require('node:readline').createInterface({ input: process.stdin }).once('line', (line) => {
  const request = JSON.parse(line)
  fs.appendFileSync(__dirname + '/runs', 'x')
  const say = (e) => fs.writeSync(1, JSON.stringify(e) + '\\n')
  if (fs.existsSync(__dirname + '/slow')) { process.stdin.on('end', () => process.exit(1)).resume(); return }
  if (fs.existsSync(__dirname + '/broken')) { say({ kind: 'error', error: 'stand-in failure' }); process.exit(1) }
  say({ kind: 'progress', done: 1, total: request.tracks.length })
  say({ kind: 'result', heard: [...new Set(request.tracks.map((t) => t.person))],
    laughs: request.tracks.map((t) => ({ person: t.person, startMs: t.startMs + 5500, endMs: t.startMs + 6500, score: 0.5 })) })
  process.exit(0)
})
`

describe('a transcribed session', () => {
  let work: string
  let laughter: boolean
  let mod: typeof import('./laughter.js')
  const getModel = vi.fn(async () => 'model.onnx')
  const root = () => path.join(work, 'sessions', SESSION)
  const scripts = () => path.join(work, 'repo', 'scripts', 'whisper')
  const runs = () => fs.readFile(path.join(scripts(), 'runs'), 'utf8').then((s) => s.length, () => 0)

  async function saveManifest(transcribedAt: string) {
    const person = (id: string) => ({
      discordUserId: id,
      discordDisplayName: id,
      utterances: [{ utteranceId: 'u1', startedAtMs: 0, endedAtMs: 9_000, durationMs: 9_000, filename: 'track.flac' }],
    })
    await fs.writeFile(
      path.join(root(), 'manifest.json'),
      JSON.stringify({
        sessionId: SESSION,
        startedAt: '2026-01-01T00:00:00.000Z',
        participants: [person('a'), person('b')],
        processing: { sbvPath: 'session.sbv', transcribedAt, errors: [] },
      }),
    )
  }

  beforeEach(async () => {
    work = await fs.mkdtemp(path.join(tmpdir(), 'laughter-test-'))
    laughter = true
    getModel.mockClear()
    vi.resetModules()
    vi.doMock('../../../../platform/appData.js', async () => ({
      ...(await vi.importActual<object>('../../../../platform/appData.js')),
      sessionsRoot: () => path.join(work, 'sessions'),
    }))
    vi.doMock('../../../../platform/repoRoot.js', () => ({ repoRoot: () => path.join(work, 'repo') }))
    vi.doMock('../whisper/bootstrap.js', () => ({ pythonBin: () => process.execPath, whisperInstalled: async () => ({ installed: true }) }))
    vi.doMock('../whisper/engineConfig.js', () => ({ readEngineConfig: async () => ({ laughter }) }))
    await fs.mkdir(scripts(), { recursive: true })
    await fs.writeFile(path.join(scripts(), 'laughter.py'), LISTENER)
    const { audioDir } = await import('../sessions/sessionManifest.js')
    for (const id of ['a', 'b']) {
      await fs.mkdir(audioDir(SESSION, id), { recursive: true })
      await fs.writeFile(path.join(audioDir(SESSION, id), 'track.flac'), 'not read by the stand-in')
    }
    await saveManifest('2026-01-01T01:00:00.000Z')
    vi.doMock('./laughterModel.js', () => ({ ensureLaughterModel: getModel }))
    mod = await import('./laughter.js')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    for (const m of ['../../../../platform/appData.js', '../../../../platform/repoRoot.js', '../whisper/bootstrap.js', '../whisper/engineConfig.js', './laughterModel.js']) vi.doUnmock(m)
    vi.resetModules()
    await fs.rm(work, { recursive: true, force: true })
  })

  it('listens once, saves who laughed when, and reads that until the transcript is redone', async () => {
    expect((await mod.laughterAnswer(SESSION)).state).toBe('none')
    const asks = [mod.laughsForChronicle(SESSION), mod.laughsForChronicle(SESSION)]
    expect(await Promise.all(asks)).toEqual(Array(2).fill([{ startMs: 5_500, endMs: 6_500, userIds: ['a', 'b'] }]))
    expect(await runs()).toBe(1)
    const answer = await mod.laughterAnswer(SESSION)
    expect(answer).toMatchObject({ state: 'ready', report: { listened: ['a', 'b'], oneTrack: false } })
    expect(answer.report?.laughs).toContainEqual({ userId: 'b', startMs: 5_500, endMs: 6_500, score: 0.5 })

    await saveManifest('2026-01-02T01:00:00.000Z')
    await mod.laughsForChronicle(SESSION)
    expect(await runs()).toBe(2)
  })

  it('does nothing while the switch is off, but still shows what was found before', async () => {
    laughter = false
    expect(await mod.laughsForChronicle(SESSION)).toEqual([])
    expect(await runs()).toBe(0)
    expect(await mod.laughterAnswer(SESSION)).toEqual({ state: 'off', report: null })
    expect(getModel).not.toHaveBeenCalled()
    laughter = true
    await mod.laughsForChronicle(SESSION)
    laughter = false
    expect((await mod.laughterAnswer(SESSION)).state).toBe('ready')
    expect(await mod.laughsForChronicle(SESSION)).toEqual([])
  })

  it('hands the transcript over without marks when listening fails or takes too long', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await fs.writeFile(path.join(scripts(), 'broken'), '')
    expect(await mod.laughsForChronicle(SESSION)).toEqual([])
    await fs.rm(path.join(scripts(), 'broken'))
    expect(await mod.laughsForChronicle(SESSION, 0)).toEqual([])
    await vi.waitFor(async () => expect((await mod.laughterAnswer(SESSION)).state).toBe('ready'), 10_000)
    expect(await mod.laughsForChronicle(SESSION)).toHaveLength(1)
  })

  it('stops listening at once when the session or its audio is about to be deleted', async () => {
    await fs.writeFile(path.join(scripts(), 'slow'), '')
    const found = mod.sessionLaughter(SESSION).catch((err: Error) => err.message)
    await vi.waitFor(async () => expect(await runs()).toBe(1), 10_000)
    expect((await mod.laughterAnswer(SESSION)).state).toBe('looking')
    const asked = Date.now()
    await mod.stopListening(SESSION)
    expect(Date.now() - asked).toBeLessThan(4_000)
    expect(await found).toMatch(/listener stopped/)
    await mod.stopListening(SESSION)
  })

  it('stops when it is turned off, and never starts on the session that was waiting', async () => {
    await fs.writeFile(path.join(scripts(), 'slow'), '')
    const first = mod.laughsForChronicle(SESSION)
    await vi.waitFor(async () => expect(await runs()).toBe(1), 10_000)
    await saveManifest('2026-01-04T01:00:00.000Z')
    const waiting = mod.laughsForChronicle(SESSION)
    laughter = false
    await mod.stopAllListening()
    expect(await Promise.all([first, waiting])).toEqual([[], []])
    expect(await runs()).toBe(1)
  })

  it.each([
    ['there is no Python', () => vi.doMock('../whisper/bootstrap.js', () => ({ pythonBin: () => path.join(work, 'gone'), whisperInstalled: async () => ({ installed: true }) }))],
    ['its model cannot be fetched', () => vi.doMock('./laughterModel.js', () => ({ ensureLaughterModel: async () => { throw new Error('offline') } }))],
    ['the session has gone', () => fs.rm(root(), { recursive: true })],
  ])('never throws or rejects after a transcription when %s', async (_what, breakIt) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await breakIt()
    vi.resetModules()
    mod = await import('./laughter.js')
    const rejected = vi.fn()
    process.on('unhandledRejection', rejected)
    expect(mod.warmSessionLaughter(SESSION)).toBeUndefined()
    expect(await mod.laughsForChronicle(SESSION)).toEqual([])
    await new Promise((done) => setTimeout(done, 50))
    process.off('unhandledRejection', rejected)
    expect(rejected).not.toHaveBeenCalled()
  })

  it('listens to a transcript made while the one before it was still being listened to', async () => {
    const slow = path.join(scripts(), 'slow')
    await fs.writeFile(slow, '')
    const first = mod.laughsForChronicle(SESSION)
    await vi.waitFor(async () => expect(await runs()).toBe(1), 10_000)
    await saveManifest('2026-01-03T01:00:00.000Z')
    const second = mod.laughsForChronicle(SESSION)
    await fs.rm(slow)
    await mod.stopListening(SESSION)
    await Promise.all([first, second])
    expect((await mod.laughterAnswer(SESSION)).report?.transcribedAt).toBe('2026-01-03T01:00:00.000Z')
  })

  it('still says it is looking once the listening before a redo has ended', async () => {
    await fs.writeFile(path.join(scripts(), 'slow'), '')
    const first = mod.laughsForChronicle(SESSION)
    await vi.waitFor(async () => expect(await runs()).toBe(1), 10_000)
    await saveManifest('2026-01-05T01:00:00.000Z')
    const second = mod.laughsForChronicle(SESSION)
    await mod.stopListening(SESSION)
    await first
    await vi.waitFor(async () => expect(await runs()).toBe(2), 10_000)
    expect((await mod.laughterAnswer(SESSION)).state).toBe('looking')
    await mod.stopListening(SESSION)
    await second
    expect((await mod.laughterAnswer(SESSION)).state).toBe('none')
  })

  it('does not bring back the folder of a session deleted meanwhile', async () => {
    const found = mod.sessionLaughter(SESSION)
    await vi.waitFor(async () => expect(await runs()).toBe(1), 10_000)
    await mod.stopListening(SESSION)
    await fs.rm(root(), { recursive: true, force: true })
    await found.catch(() => undefined)
    await expect(fs.access(root())).rejects.toThrow()
  })
})
