// The queue and what may be done to a run, with the engine stood in for: each
// stretch of work here is a promise the test ends as it likes. What a run
// sends and writes is in engineering/tests/serverRuns.wire.test.ts.
import { promises as fs, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostedRun, HostParts } from './engineHost.js'
import { ServerRuns, haltFor, type FinishedChronicle } from './serverRuns.js'

type Stretch = {
  job: HostedRun
  signal: AbortSignal
  moved: () => void
  finish: (at: 'questions' | 'done') => void
  fail: (err: unknown) => void
}
const engine = vi.hoisted(() => ({
  stretches: [] as unknown[],
  notReady: null as string | null,
  /** Holds a Start or Resume in its preparation. */
  preparing: null as Promise<void> | null,
  notesGone: false,
  writers: undefined as string | undefined,
}))
const stretches = engine.stretches as Stretch[]

vi.mock('./engineHost.js', () => {
  class NotReady extends Error {}
  return {
    NotReady,
    prepareRun: async (_parts: unknown, job: HostedRun, { limitInSettings, writers }: { limitInSettings: number; writers?: string }) => {
      await engine.preparing
      engine.writers = writers
      if (engine.notReady) throw new NotReady(engine.notReady)
      job.saved.metered = true
      job.saved.limitFromSettings = limitInSettings > 0
      job.saved.limitUsd = limitInSettings || 0.5
    },
    allowForOutputs: async (_parts: unknown, job: HostedRun) => {
      if (engine.notesGone) throw new Error('The notes folder is missing.')
      if (job.saved.progress.outputSelection.condensed) job.saved.limitUsd = 0.9
    },
    carryOn: (_parts: unknown, job: HostedRun, { signal, moved }: { signal: AbortSignal; moved: () => void }) =>
      new Promise((finish, fail) => void engine.stretches.push({ job, signal, moved, finish, fail })),
  }
})

let dir: string
let settings: Record<string, unknown>
let library: Record<string, object>
let lines: string[]
const servers: ServerRuns[] = []

const newServer = () => {
  const runs = new ServerRuns(dir, {
    api: (async (url: string) => {
      if (!url.startsWith('/api/chronicle-library/')) return Response.json(settings)
      const entry = library[url.split('/').pop()!]
      return entry ? Response.json(entry) : Response.json({ error: 'no' }, { status: 404 })
    }) as unknown as typeof fetch,
  } as HostParts)
  servers.push(runs)
  return runs
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'tomes-runs-'))
  settings = { serverRuns: true, runSpendCapUsd: 0 }
  library = { c1: { id: 'c1', campaign: 'Campaign-Alpha', sessionNumber: 4, chronicle: 'A tale.', groundedTranscript: 'PC-Alpha: We go.' } }
  lines = []
  stretches.length = 0
  engine.notReady = null
  engine.preparing = null
  engine.notesGone = false
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
})
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  // A run's last save may still be landing in it.
  await Promise.all(servers.splice(0).map((runs) => runs.close()))
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const request = (transcript: string) => ({ transcript, campaign: 'Campaign-Alpha', sessionNumber: 4 })
const stretch = (n: number) => vi.waitFor(() => stretches[n] ?? Promise.reject(new Error(`no stretch ${n}`)))
const stateOf = async (runs: ServerRuns, id: string) => (await runs.detail(id)).state
const reaches = (runs: ServerRuns, id: string, state: string) =>
  vi.waitFor(async () => expect(await stateOf(runs, id)).toBe(state))
const question = { id: 'q1', kind: 'dm_question', question: 'Who?', evidence: '', options: [] }

/** Take a run to where the DM is asked something. */
async function toQuestions(runs: ServerRuns, id: string, at: Stretch, more: object[] = []) {
  Object.assign(at.job.saved.progress, { status: 'awaiting_dm', dmQuestions: [question, ...more] })
  at.finish('questions')
  await reaches(runs, id, 'waiting-for-answers')
}

describe('starting', () => {
  it('refuses while the setting is off, and keeps nothing', async () => {
    settings.serverRuns = false
    await expect(newServer().start(request('Text A'))).rejects.toMatchObject({ status: 409 })
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('refuses a run that has no key, in the words that say which', async () => {
    engine.notReady = 'Add your OpenRouter API key in Settings, then try again. This run uses it.'
    const runs = newServer()
    await expect(runs.start(request('Text A'))).rejects.toMatchObject({ status: 409, message: engine.notReady })
    expect(await runs.list()).toEqual([])
  })

  it('checks the run against the AIs the page showed', async () => {
    await newServer().start({ ...request('Text A'), writers: 'claudeCode paid' })
    expect(engine.writers).toBe('claudeCode paid')
    await expect(newServer().start({ ...request('Text B'), writers: 7 as unknown as string })).rejects.toMatchObject({ status: 400 })
  })

  it.each([
    [{ chronicle: false, extras: false, condensed: false }],
    [{ chronicle: false, extras: true, condensed: true }],
    [{ chronicle: false, extras: true, quickRecap: true }],
    [{ chronicle: true, condensePercentage: 900 }],
  ])('refuses outputs that make no sense: %j', async (outputs) => {
    await expect(newServer().start({ ...request('Text A'), outputs })).rejects.toMatchObject({ status: 400 })
  })

  it('writes no condensed version with its slider at 0%, and keeps the quick recap', async () => {
    const outputs = { chronicle: true, extras: false, condensed: true, condensePercentage: 0, quickRecap: true }
    const runs = newServer()
    const { id } = await runs.start({ ...request('Text A'), outputs })
    expect((await runs.detail(id)).run.outputSelection).toEqual({ ...outputs, condensed: false })
    ;(await stretch(0)).finish('done')
    await reaches(runs, id, 'done')
  })

  it('keeps when the session was played, and nothing that is no date', async () => {
    const runs = newServer()
    const played = { playedOn: '2026-11-13', playedFrom: 'evening' }
    const { id } = await runs.start({ ...request('Text A'), played })
    expect((await runs.detail(id)).run.played).toEqual({ playedOn: '2026-11-13' })
    ;(await stretch(0)).finish('done')
    await reaches(runs, id, 'done')
  })

  it('takes a second Start on the same text as the same run, even at the same moment', async () => {
    const runs = newServer()
    const [a, b] = await Promise.all([runs.start(request('Text A')), runs.start(request('Text A'))])
    const c = await runs.start(request('Text A'))
    expect([b.id, c.id]).toEqual([a.id, a.id])
    expect(await runs.list()).toHaveLength(1)

    ;(await stretch(0)).finish('done')
    await reaches(runs, a.id, 'done')
    expect((await runs.start(request('Text A'))).id).not.toBe(a.id)
  })

  it('does not begin a text again that is here part done, until that run is stopped', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await runs.pause(a.id)
    await expect(runs.start(request('Text A'))).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Press Resume') as string })
    await runs.stop(a.id)
    expect((await runs.start(request('Text A'))).id).not.toBe(a.id)
  })

  it.each([0, -1, 'two', Number.NaN])('refuses an estimate factor of %s', async (estimateFactor) => {
    const run = { ...request('Text A'), estimateFactor } as Parameters<ServerRuns['start']>[0]
    await expect(newServer().start(run)).rejects.toMatchObject({ status: 400 })
  })

  it('says the disk is full instead of starting', async () => {
    const runs = newServer()
    vi.spyOn(fs, 'mkdir').mockRejectedValue(Object.assign(new Error('no space'), { code: 'ENOSPC' }))
    await expect(runs.start(request('Text A'))).rejects.toMatchObject({ status: 507 })
    expect(await runs.list()).toEqual([])
    expect(stretches).toHaveLength(0)
  })
})

describe('adding to a chronicle in the library', () => {
  const add = { kind: 'extras', chronicleId: 'c1' } as const

  it('works from what the library has, whether or not whole chronicles are written here', async () => {
    settings.serverRuns = false
    const runs = newServer()
    const { id } = await runs.startFollowUp({ kind: 'condensed', chronicleId: 'c1', condensePercentage: 30 })
    expect(await runs.detail(id)).toMatchObject({
      kind: 'condensed',
      chronicleId: 'c1',
      campaign: 'Campaign-Alpha',
      sessionNumber: 4,
      run: {
        chronicle: 'A tale.',
        savedChronicleId: 'c1',
        outputSelection: { chronicle: false, extras: false, condensed: true, condensePercentage: 30, quickRecap: false },
      },
    })
  })

  it('is one job however often it is pressed, and another for another chronicle or another thing', async () => {
    library.c2 = library.c1
    const runs = newServer()
    const { id } = await runs.startFollowUp(add)
    expect((await runs.startFollowUp(add)).id).toBe(id)
    await runs.startFollowUp({ ...add, chronicleId: 'c2' })
    await runs.startFollowUp({ ...add, kind: 'quickRecap' })
    expect(await runs.list()).toHaveLength(3)
    await runs.pause(id)
    await expect(runs.startFollowUp(add)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Press Resume') as string })
    expect((await runs.resume(id, {})).state).toBe('queued')
  })

  it('waits its turn behind a chronicle, and takes no other outputs', async () => {
    const runs = newServer()
    await runs.start(request('Text A'))
    const { id, state } = await runs.startFollowUp(add)
    expect(state).toBe('queued')
    await expect(runs.chooseOutputs(id, { chronicle: true })).rejects.toMatchObject({ status: 409 })
    ;(await stretch(0)).finish('done')
    expect((await stretch(1)).job.saved.id).toBe(id)
  })

  it('is still there after a restart, for Resume', async () => {
    const before = newServer()
    const { id } = await before.startFollowUp(add)
    await stretch(0)
    await before.close()
    const after = newServer()
    expect(await after.detail(id)).toMatchObject({ kind: 'extras', chronicleId: 'c1', state: 'interrupted' })
    expect((await after.resume(id, {})).state).toMatch(/queued|running/)
  })

  it('queued before a restart, goes on when it is asked for again', async () => {
    const before = newServer()
    await before.start(request('Text A'))
    const { id } = await before.startFollowUp(add)
    await before.close()
    const after = newServer()
    expect(await after.detail(id)).toMatchObject({ state: 'queued', held: true })
    expect(await after.startFollowUp(add)).toMatchObject({ id, held: false })
    expect((await stretch(1)).job.saved.id).toBe(id)
  })

  it('queued before a restart and begun again, is checked against the AIs the page showed', async () => {
    const before = newServer()
    await before.start(request('Text A'))
    const { id } = await before.start({ ...request('Text B'), writers: 'claudeCode paid' })
    await before.close()
    const after = newServer()
    engine.notReady = 'The AI that would write this has changed.'
    const again = { ...request('Text B'), writers: 'codex paid' }
    await expect(after.start(again)).rejects.toMatchObject({ status: 409, message: engine.notReady })
    expect(engine.writers).toBe('codex paid')
    expect(await after.detail(id)).toMatchObject({ state: 'queued', held: true })
  })

  it('queued before a restart and asked for at another length, is made at that one', async () => {
    const before = newServer()
    await before.start(request('Text A'))
    await before.startFollowUp({ kind: 'condensed', chronicleId: 'c1', condensePercentage: 50 })
    await before.close()
    const after = newServer()
    const { id } = await after.startFollowUp({ kind: 'condensed', chronicleId: 'c1', condensePercentage: 10 })
    expect((await after.detail(id)).run.outputSelection.condensePercentage).toBe(10)
  })

  it('is kept as a kind of run that an older Tomes leaves alone', async () => {
    const runs = newServer()
    const { id } = await runs.startFollowUp(add)
    const chronicle = await runs.start(request('Text A'))
    const version = async (run: string) => (JSON.parse(await fs.readFile(path.join(dir, run, 'run.json'), 'utf8')) as { version: number }).version
    expect([await version(id), await version(chronicle.id)]).toEqual([2, 1])
  })

  it('refuses a chronicle that is gone, one with no transcript to quote, and a length that is none', async () => {
    library.c3 = { id: 'c3', chronicle: 'A tale.' }
    const runs = newServer()
    await expect(runs.startFollowUp({ ...add, chronicleId: 'c9' })).rejects.toMatchObject({ status: 404 })
    await expect(runs.startFollowUp({ ...add, chronicleId: '../c1' })).rejects.toMatchObject({ status: 400 })
    await expect(runs.startFollowUp({ ...add, chronicleId: 'c3' })).rejects.toMatchObject({ status: 409 })
    await expect(runs.startFollowUp({ ...add, kind: 'condensed', condensePercentage: 0 })).rejects.toMatchObject({ status: 400 })
    expect((await runs.startFollowUp({ ...add, kind: 'condensed', chronicleId: 'c3' })).state).toMatch(/queued|running/)
  })
})

describe('the queue', () => {
  it('works on one run at a time, in the order they were started', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const b = await runs.start(request('Text B'))
    const c = await runs.start(request('Text C'))
    expect(await stateOf(runs, a.id)).toBe('running')
    expect([await stateOf(runs, b.id), await stateOf(runs, c.id)]).toEqual(['queued', 'queued'])
    ;(await stretch(0)).finish('done')
    expect((await stretch(1)).job.saved.id).toBe(b.id)
    expect(await stateOf(runs, c.id)).toBe('queued')
  })

  it('lets the next run past one that waits for the DM, and takes its answers up after', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const b = await runs.start(request('Text B'))
    await toQuestions(runs, a.id, await stretch(0))
    expect((await runs.detail(a.id)).questions).toBe(1)
    const second = await stretch(1)
    expect(second.job.saved.id).toBe(b.id)

    await expect(runs.answer(a.id, { answers: { q1: 7 } })).rejects.toMatchObject({ status: 400 })
    expect((await runs.answer(a.id, { answers: { q1: 'PC-Alpha', other: 'ignored' } })).state).toBe('queued')
    await expect(runs.answer(a.id, { answers: {} })).rejects.toMatchObject({ status: 409 })
    second.finish('done')
    const { saved } = (await stretch(2)).job
    expect(saved.id).toBe(a.id)
    expect(saved.progress).toMatchObject({ dmAnswers: { q1: 'PC-Alpha' }, status: 'awaiting_outputs' })
  })
})

describe('steering a run', () => {
  it('takes what the table finds funny as it is when the answers are given', async () => {
    settings.humour = { level: 'family', ideas: [], notes: '' }
    const runs = newServer()
    const { id } = await runs.start(request('Text A'))
    await toQuestions(runs, id, await stretch(0))
    Object.assign(settings, { humour: { level: 'filthy', ideas: [], notes: '' }, retrieveVaultKb: true })
    await runs.answer(id, {})
    const { job } = await stretch(1)
    expect(job.saved.settings).toEqual({ serverRuns: true, runSpendCapUsd: 0, humour: settings.humour })
  })

  it('pauses at once though its AI call never answers, and the next run starts', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const b = await runs.start(request('Text B'))
    const first = await stretch(0)
    expect(await runs.pause(a.id)).toMatchObject({ state: 'paused', reason: 'user' })
    expect(first.signal.aborted).toBe(true)
    expect((await stretch(1)).job.saved.id).toBe(b.id)

    // What the old call does later changes nothing.
    first.finish('done')
    await new Promise((r) => setTimeout(r, 20))
    expect(await stateOf(runs, a.id)).toBe('paused')

    expect((await runs.resume(a.id, {})).state).toBe('queued')
    await expect(runs.resume(b.id, {})).rejects.toMatchObject({ status: 409 })
  })

  it('stops a run in any unfinished state, and Resume takes it back to its questions', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await toQuestions(runs, a.id, await stretch(0))
    await expect(runs.pause(a.id)).rejects.toMatchObject({ status: 409 })
    expect((await runs.stop(a.id)).state).toBe('stopped')
    await expect(runs.stop(a.id)).rejects.toMatchObject({ status: 409 })
    expect((await runs.resume(a.id, {})).state).toBe('waiting-for-answers')
    expect(stretches).toHaveLength(1)
  })

  it('heeds a Stop pressed while Resume is still being prepared', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await stretch(0)
    await runs.stop(a.id)
    let prepared!: () => void
    engine.preparing = new Promise((resolve) => (prepared = resolve))
    const resume = runs.resume(a.id, {})
    await new Promise((r) => setTimeout(r, 20))
    expect((await runs.stop(a.id)).state).toBe('stopped')
    prepared()
    await expect(resume).rejects.toMatchObject({ status: 409 })
    expect(await stateOf(runs, a.id)).toBe('stopped')
    expect(stretches).toHaveLength(1)
  })

  it('starts nothing once Tomes is closing', async () => {
    const runs = newServer()
    let prepared!: () => void
    engine.preparing = new Promise((resolve) => (prepared = resolve))
    const start = runs.start(request('Text A'))
    await new Promise((r) => setTimeout(r, 20))
    await runs.close()
    prepared()
    expect((await start).state).toBe('queued')
    expect(stretches).toHaveLength(0)
  })

  it('lets nothing begin that waits for the runs once Tomes is closing', async () => {
    const runs = newServer()
    const free = vi.fn()
    await runs.start(request('Text A'))
    await stretch(0)
    void runs.whenFree().then(free)
    await runs.close()
    await new Promise((r) => setTimeout(r, 20))
    expect(free).not.toHaveBeenCalled()
  })

  it('changes the outputs until the writing begins', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await runs.chooseOutputs(a.id, { chronicle: true, extras: false, condensed: false })
    const { saved } = (await stretch(0)).job
    expect(saved.progress.outputSelection).toMatchObject({ chronicle: true, extras: false, condensed: false })
    // More was ticked, so the limit allows for more.
    expect((await runs.chooseOutputs(a.id, { chronicle: true, extras: false, condensed: true })).limitUsd).toBe(0.9)
    saved.progress.status = 'awaiting_outputs'
    await expect(runs.chooseOutputs(a.id, { chronicle: true })).rejects.toMatchObject({ status: 409 })
    saved.progress.status = 'idle'
    saved.progress.currentPhase = 'phase3_chronicle'
    await expect(runs.chooseOutputs(a.id, { chronicle: true })).rejects.toMatchObject({ status: 409 })
  })

  it('keeps the outputs chosen, and the limit, when the notes cannot be read', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    engine.notesGone = true
    const kept = await runs.chooseOutputs(a.id, { chronicle: true, extras: false, condensed: true })
    expect(kept.limitUsd).toBe(0.5)
    expect((await stretch(0)).job.saved.progress.outputSelection).toMatchObject({ condensed: true })
  })

  it('resumes with the spending limit in Settings now', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    expect(a.limitUsd).toBe(0.5)
    ;(await stretch(0)).fail(Object.assign(new Error('Spending limit reached'), { isRunSpendCap: true }))
    await reaches(runs, a.id, 'paused')
    expect(await runs.detail(a.id)).toMatchObject({
      reason: 'spending-limit',
      message: expect.stringContaining('Settings has no spending limit') as string,
    })
    settings.runSpendCapUsd = 3
    expect((await runs.resume(a.id, {})).limitUsd).toBe(3)
  })

  it('starts and resumes nothing on a settings file that cannot be read, and keeps the limit', async () => {
    settings.runSpendCapUsd = 0.05
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    ;(await stretch(0)).fail(Object.assign(new Error('Spending limit reached'), { isRunSpendCap: true }))
    await reaches(runs, a.id, 'paused')
    settings = { serverRuns: false, runSpendCapUsd: 0, settingsProblem: 'damaged' }
    const refused = { status: 409, message: expect.stringContaining("settings file can't be read") as string }
    await expect(runs.resume(a.id, {})).rejects.toMatchObject(refused)
    await expect(runs.start(request('Text B'))).rejects.toMatchObject(refused)
    const [kept] = await runs.list()
    expect(kept).toMatchObject({ state: 'paused', limitUsd: 0.05 })
  })

  it('pauses a run that has gone silent for an hour', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const minutes = (n: number) => vi.advanceTimersByTime(n * 60_000)
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const { moved } = await stretch(0)
    minutes(50)
    moved()
    minutes(50)
    // A night with the lid closed is not silence.
    vi.setSystemTime(Date.now() + 8 * 3_600_000)
    minutes(1)
    expect(await stateOf(runs, a.id)).toBe('running')
    minutes(10)
    expect(await stateOf(runs, a.id)).toBe('paused')
    expect((await runs.detail(a.id)).message).toContain('did not answer for an hour')
  })

  it('pauses before the next paid call when a part cannot be saved', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const { job, signal } = await stretch(0)
    await job.onDisk()
    const full = vi.spyOn(fs, 'mkdir').mockRejectedValue(Object.assign(new Error('no space'), { code: 'ENOSPC' }))
    job.changed()
    await expect(job.onDisk()).rejects.toThrow('no space')
    expect(signal.aborted).toBe(true)
    expect(await runs.detail(a.id)).toMatchObject({ state: 'paused', reason: 'disk-full' })
    // With space again, it is kept and goes on.
    full.mockRestore()
    expect((await runs.resume(a.id, {})).state).toBe('running')
  })
})

describe('what comes after a finished chronicle', () => {
  const told: FinishedChronicle[] = []
  const listening = () => {
    told.length = 0
    const runs = newServer()
    runs.whenFinished((chronicle) => void told.push(chronicle))
    return runs
  }
  const finish = async (runs: ServerRuns, id: string, n: number, savedChronicleId?: string) => {
    const at = await stretch(n)
    at.job.saved.progress.savedChronicleId = savedChronicleId
    at.finish('done')
    await reaches(runs, id, 'done')
  }

  it('is told of a new chronicle in the library, with the AI it was written with', async () => {
    const runs = listening()
    const browser = { provider_settings: { model: 'M', auth: 'sign-in' }, guardrails_settings: { on: true } }
    const { id } = await runs.start({ ...request('Text A'), browser })
    expect(told).toEqual([])
    await finish(runs, id, 0, 'c1')
    expect(told).toMatchObject([{ chronicleId: 'c1', leftOut: false, browser, spentUsd: 0 }])
  })

  it('is told which was left out of Campaign Wrapped, and of none that was not saved or only added to', async () => {
    const runs = listening()
    const outputs = { chronicle: true, extras: false, condensed: false, condensePercentage: 25, skipWrapped: true }
    const left = await runs.start({ ...request('Text A'), outputs })
    expect((await runs.detail(left.id)).run.outputSelection).toMatchObject({ skipWrapped: true })
    await finish(runs, left.id, 0, 'c1')
    const unsaved = await runs.start(request('Text B'))
    await finish(runs, unsaved.id, 1)
    const added = await runs.startFollowUp({ chronicleId: 'c1', kind: 'extras' })
    await finish(runs, added.id, 2, 'c1')
    expect(told).toMatchObject([{ chronicleId: 'c1', leftOut: true }])
  })

  it('counts what that costs with the run, also after a restart, and brings no removed run back', async () => {
    const runs = listening()
    const { id } = await runs.start(request('Text A'))
    await finish(runs, id, 0, 'c1')
    told[0].charge(0.25)
    told[0].charge(0)
    expect((await runs.list())[0].spentUsd).toBe(0.25)
    await vi.waitFor(async () => expect((await newServer().list())[0].spentUsd).toBe(0.25))
    await runs.remove(id)
    told[0].charge(1)
    expect(await runs.list()).toEqual([])
  })

  it('holds up neither the next run nor the others who are told, when it goes wrong', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const runs = newServer()
    runs.whenFinished(() => {
      throw new Error('no')
    })
    runs.whenFinished((chronicle) => void told.push(chronicle))
    told.length = 0
    const first = await runs.start(request('Text A'))
    const next = await runs.start(request('Text B'))
    await finish(runs, first.id, 0, 'c1')
    await reaches(runs, next.id, 'running')
    expect(told).toHaveLength(1)
    expect(warn).toHaveBeenCalled()
    await finish(runs, next.id, 1)
  })
})

describe('removing a run', () => {
  it('forgets a stopped or finished one, on disk too and after a restart', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await runs.stop(a.id)
    await runs.remove(a.id)
    const b = await runs.start(request('Text B'))
    ;(await stretch(1)).finish('done')
    await reaches(runs, b.id, 'done')
    await runs.remove(b.id)
    expect(await runs.list()).toEqual([])
    expect(await fs.readdir(dir)).toEqual([])
    expect(await newServer().list()).toEqual([])
  })

  it('refuses one that has not ended, and keeps it', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const b = await runs.start(request('Text B'))
    for (const { id } of [a, b]) await expect(runs.remove(id)).rejects.toMatchObject({ status: 409 })
    await runs.pause(a.id)
    await expect(runs.remove(a.id)).rejects.toMatchObject({ status: 409 })
    expect(await runs.list()).toHaveLength(2)
  })

  it('is not brought back by a call that comes in late', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    const { job } = await stretch(0)
    await runs.stop(a.id)
    await runs.remove(a.id)
    job.changed()
    await new Promise((r) => setTimeout(r, 50))
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('refuses one that Resume is bringing back', async () => {
    const runs = newServer()
    const a = await runs.start(request('Text A'))
    await runs.stop(a.id)
    let ready = () => {}
    engine.preparing = new Promise((done) => (ready = done))
    const resuming = runs.resume(a.id, {})
    await expect(runs.remove(a.id)).rejects.toMatchObject({ status: 409 })
    ready()
    expect((await resuming).state).toBe('running')
  })
})

it('counts only what the DM is asked, and takes a correction to what the session answered', async () => {
  const runs = newServer()
  const { id } = await runs.start(request('Text A'))
  const at = await stretch(0)
  await toQuestions(runs, id, at, [{ id: 'settled-2', question: 'Which bell?', settled: { answer: 'The old one.', line: 'It is the old bell.' } }])
  expect((await runs.list()).find((r) => r.id === id)?.questions).toBe(1)
  await runs.answer(id, { answers: { 'settled-2': 'The new one.' } })
  expect(at.job.saved.progress.dmAnswers).toEqual({ 'settled-2': 'The new one.' })
})

describe('after a restart', () => {
  it('starts nothing by itself: what ran and what was queued wait for Resume', async () => {
    const before = newServer()
    const waiting = await before.start(request('Text A'))
    const running = await before.start(request('Text B'))
    const queued = await before.start(request('Text C'))
    await toQuestions(before, waiting.id, await stretch(0))
    await stretch(1)
    await before.close()
    expect(stretches[1].signal.aborted).toBe(true)

    const after = newServer()
    const list = await after.list()
    const of = (id: string) => list.find((r) => r.id === id)
    expect(of(waiting.id)).toMatchObject({ state: 'waiting-for-answers', questions: 1 })
    expect(of(running.id)).toMatchObject({ state: 'interrupted' })
    expect(of(queued.id)).toMatchObject({ state: 'queued', held: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(stretches).toHaveLength(2)

    // One click each, and in the order clicked.
    expect((await after.resume(queued.id, {})).state).toBe('running')
    expect((await stretch(2)).job.saved).toMatchObject({ id: queued.id, progress: { rawTranscript: 'Text C' } })
    expect((await after.resume(running.id, {})).state).toBe('queued')
  })

  it('takes up runs that were put in the folder while it was going, and leaves its own alone', async () => {
    const before = newServer()
    const a = await before.start(request('Text A'))
    await (await stretch(0)).job.onDisk()
    const other = newServer()
    const b = await other.start(request('Text A, and more'))
    await (await stretch(1)).job.onDisk()
    expect(await stateOf(before, b.id).catch(() => 'not here')).toBe('not here')
    await before.lookAgain()
    expect((await before.list()).map((r) => [r.id, r.state]).sort()).toEqual([[a.id, 'running'], [b.id, 'interrupted']].sort())
  })

  it('takes a run the power went on in the middle of as interrupted', async () => {
    const before = newServer()
    const a = await before.start(request('Text A'))
    await (await stretch(0)).job.onDisk()
    expect(await stateOf(newServer(), a.id)).toBe('interrupted')
  })

  it('leaves a damaged run out, keeps its file, and still lists the others', async () => {
    const before = newServer()
    const good = await before.start(request('Text A'))
    const bad = await before.start(request('Text B'))
    await before.close()
    const file = path.join(dir, bad.id, 'run.json')
    await fs.writeFile(file, '{"version":1,"id":')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await newServer().list()).map((r) => r.id)).toEqual([good.id])
    expect(warn.mock.calls.flat().join()).toContain(bad.id)
    expect(await fs.readFile(file, 'utf8')).toBe('{"version":1,"id":')
  })
})

describe('what is kept and what is told', () => {
  it('keeps the local model sign-in off the disk, and session text out of the list and the log', async () => {
    const runs = newServer()
    const a = await runs.start({
      ...request('PC-Alpha whispers.'),
      browser: { provider_settings: { providerId: 'local', auth: { kind: 'bearer', token: 'local-secret' } } },
    })
    const { job } = await stretch(0)
    expect(job.localAuth).toEqual({ kind: 'bearer', token: 'local-secret' })
    stretches[0].fail(new Error('The model said: PC-Alpha whispers.'))
    await reaches(runs, a.id, 'paused')
    await runs.close()
    const file = await fs.readFile(path.join(dir, a.id, 'run.json'), 'utf8')
    expect(file).toContain('PC-Alpha whispers.')
    expect(file).not.toContain('local-secret')
    expect(JSON.stringify(await runs.list())).not.toContain('whispers')
    expect(lines.join('\n')).toContain('A chronicle run is paused (error)')
    expect(lines.join('\n')).not.toContain('whispers')
  })

  it.each([
    [Object.assign(new Error('Spent'), { isDailyQuotaExhaustion: true, quotaResetsAt: '2030-01-01T05:00:00Z' }), { reason: 'quota', resetsAt: '2030-01-01T05:00:00Z' }],
    [new Error('ENOSPC: no space left on device'), { reason: 'disk-full' }],
    [Object.assign(new Error('The chronicle is written but could not be saved.'), { code: 'ENOSPC' }), { reason: 'disk-full' }],
    [new Error('Requests from referer <empty> are blocked. API_KEY_HTTP_REFERRER_BLOCKED'), { reason: 'error', message: expect.stringContaining('only works from a web page') as string }],
    [new Error('[Phase 3 (Chronicle) — chunk 1/1] 402 Insufficient credits. Add more using https://example.test'), { reason: 'error', message: expect.stringMatching(/^Your OpenRouter account is out of credit/) as string }],
    [new Error('[Phase 5 (Condense) — chunk 2/4]\n400 No.'), { reason: 'error', message: 'While writing the short version, part 2 of 4: 400 No.' }],
    [new Error('[Phase 3 (Chronicle) — chunk 1/1] Connection error.'), { reason: 'error', message: expect.stringMatching(/^Tomes couldn't reach the AI.*internet connection/) as string }],
    [new Error('The reply was empty.'), { reason: 'error', message: 'The reply was empty.' }],
  ])('says why a run paused: %s', (err, halt) => {
    expect(haltFor(err)).toMatchObject(halt)
  })

  it('answers a run it does not have with 404', async () => {
    await expect(newServer().detail('job-alpha')).rejects.toMatchObject({ status: 404 })
  })
})
