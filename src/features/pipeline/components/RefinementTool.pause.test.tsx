// @vitest-environment jsdom

// What a failed run keeps, and what a resumed one goes by. A failure on a
// fresh run is saved as a paused run from the moment there is finished work,
// and a run that was resumed is condensed, shown and filed under the length,
// campaign and session saved with it, whatever the page shows by then. Mounted through the
// same harness as the app snapshots, with the pipeline's phase functions
// replaced so no provider is called. Placeholder tokens only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { installScenario, mountApp, settle, type Scenario } from '@/platform/__ui_golden__/harness'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import type { RunCheckpoint } from '@shared/engine/pipeline/runCheckpoint'

vi.mock('sonner', async () => (await import('@/platform/__ui_golden__/sonnerMock')).sonnerMock)

type Args = Record<string, unknown> & { callbacks: { onEvent: (e: unknown) => void } }

// Shared across module graphs: the harness resets modules per mount.
const run = vi.hoisted(() => {
  const g = globalThis as unknown as {
    __pauseRun?: { calls: Array<{ name: string; args: Record<string, unknown> }>; failAt: Record<string, number>; instant: boolean; spent: boolean }
  }
  g.__pauseRun ??= { calls: [], failAt: {}, instant: false, spent: false }
  return g.__pauseRun
})

const CHUNKS = 3
const SNAPSHOT = { phase1Chunks: ['one', 'two', 'three'], chunkSizeChars: 10, detachAttached: false, speakersByMarker: {} }

/** A phase of three chunks that fails on the chunk `run.failAt` names. */
function phase<T>(name: string, id: string, result: (a: Args) => T) {
  return async (a: Args): Promise<T> => {
    run.calls.push({ name, args: a })
    const tick = () => new Promise((r) => setTimeout(r, 20))
    const start = (a.startChunkIndex as number | undefined) ?? 0
    if (name === 'runPhase1' && !a.inputSnapshot) (a.onInputSnapshot as (s: unknown) => void)(SNAPSHOT)
    a.callbacks.onEvent({ type: 'phase_start', phase: id, totalChunks: CHUNKS, startChunkIndex: start })
    const done: string[] = a.priorPartial ? [String(a.priorPartial)] : []
    for (let i = start; i < CHUNKS; i += 1) {
      if (!run.instant) await tick()
      if (run.failAt[name] === i) {
        throw run.spent
          ? Object.assign(new Error('This run reached its spending limit.'), { isRunSpendCap: true })
          : new Error('The AI service is unavailable (503).')
      }
      done.push(`${id} chunk ${i + 1}.`)
      a.callbacks.onEvent({ type: 'chunk_done', phase: id, index: i, totalChunks: CHUNKS, partial: done.join(' ') })
      if (!run.instant) await tick()
    }
    a.callbacks.onEvent({ type: 'phase_complete', phase: id })
    return result(a)
  }
}

const CHRONICLE = Array.from({ length: 200 }, () => 'word').join(' ')

vi.mock('@shared/engine/pipeline/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/engine/pipeline/pipeline')>()),
  runPhase1: phase('runPhase1', 'phase1_ground', () => 'Grounded: PC-Alpha reaches Place-Delta.'),
  runPhase2: phase('runPhase2', 'phase2_audit', (a) => ({
    questions: [{ id: 'q1', question: 'Who guards Place-Delta?' }],
    groundedTranscript: a.groundedTranscript,
    fixes: [],
  })),
  runPhase3: phase('runPhase3', 'phase3_chronicle', () => CHRONICLE),
  // A pass-through as on a cloud model, unless a test has it fail like a local one.
  runPhase5Polish: async (a: Args) =>
    run.failAt.runPhase5Polish === undefined ? a.chronicle : phase('runPhase5Polish', 'phase5_polish', () => a.chronicle)(a),
  runPhase4: phase('runPhase4', 'phase4_extras', () => ({ jests: ['A jest.'], gore: [], quotes: [] })),
  runPhase6: phase('runPhase6', 'phase6_condense', () => ({ narrative: 'Short.', bulletPoints: ['One.'] })),
}))

const RAW = 'PC-Alpha: We reach Place-Delta.\nDM: The gates stand open.'
const RUN_ID = 'run-1770120000000-i'

let scenario: Scenario
let app: Awaited<ReturnType<typeof mountApp>> | null = null

beforeEach(() => {
  run.calls.length = 0
  run.failAt = {}
  run.instant = false
  run.spent = false
})

afterEach(() => {
  app?.unmount()
  app = null
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function boot(checkpoint?: RunCheckpoint, page: Partial<RefinementState> = { rawTranscript: RAW }, showing?: () => void): Promise<void> {
  scenario = installScenario({ audio: false, populated: true })
  const id = checkpoint?.runId ?? RUN_ID
  scenario.routes['POST /api/chronicle-library'] = { body: { id: 'saved-1' } }
  scenario.routes['PUT /api/chronicle-library/saved-1'] = { body: { id: 'saved-1' } }
  scenario.routes['GET /api/runs'] = { body: { runs: checkpoint ? [summary(checkpoint)] : [] } }
  scenario.routes[`PUT /api/runs/${id}`] = { body: { ok: true } }
  scenario.routes[`DELETE /api/runs/${id}`] = { body: { ok: true } }
  if (checkpoint) scenario.routes[`GET /api/runs/${id}`] = { body: checkpoint }
  localStorage.setItem('refinement_state', JSON.stringify({ ...initialRefinementState, ...page }))
  showing?.()
  app = await mountApp(scenario)
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
}

const summary = (c: RunCheckpoint) => ({
  runId: c.runId, schemaVersion: c.schemaVersion, createdAt: c.createdAt, pausedAt: c.pausedAt,
  pausedReason: c.pausedReason, progress: c.progress,
  campaign: c.refinementState.campaign, sessionNumber: c.refinementState.sessionNumber,
})

/** The paused run the page last saved, as the server got it. */
function paused(): RunCheckpoint | undefined {
  const puts = scenario.calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/api/runs/'))
  const body = puts.at(-1)?.body
  return (typeof body === 'string' ? JSON.parse(body) : body) as RunCheckpoint | undefined
}

const callsTo = (name: string) => run.calls.filter((c) => c.name === name).map((c) => c.args)
const saved = () => JSON.parse(localStorage.getItem('refinement_state')!) as RefinementState

async function begin(): Promise<void> {
  await app!.user.click(await screen.findByRole('button', { name: /Begin the Chronicle/ }))
  await settle(scenario)
  await vi.waitFor(() => expect(['error', 'awaiting_dm']).toContain(saved().status), { timeout: 5000 })
  await settle(scenario)
}

async function resume(until: RefinementState['status'][]): Promise<void> {
  await app!.user.click((await screen.findAllByRole('button', { name: /^Resume/ }))[0])
  await settle(scenario)
  await vi.waitFor(() => expect(until).toContain(saved().status), { timeout: 5000 })
  await settle(scenario)
}

/** A run paused under its own campaign, session and condense length, none of
 *  them what the page shows. */
function checkpointAt(phase: 1 | 2 | 3 | 4 | 6, state: Partial<RefinementState> = {}): RunCheckpoint {
  const ids = { 1: 'phase1_ground', 2: 'phase2_audit', 3: 'phase3_chronicle', 4: 'phase4_extras', 6: 'phase6_condense' } as const
  const chunkIndex = phase === 6 ? 0 : 1
  return {
    schemaVersion: 2, runId: 'run-paused', createdAt: '2026-01-01T00:00:00.000Z', pausedAt: '2026-01-01T00:00:00.000Z',
    pausedReason: 'error', routing: { version: 3, lastSelectedProvider: null }, safetyMultiplier: 1,
    refinementState: {
      ...initialRefinementState,
      campaign: 'Campaign-Saved', sessionNumber: 7, rawTranscript: RAW,
      groundedTranscript: phase > 1 ? 'Grounded: PC-Alpha reaches Place-Delta.' : '',
      chronicle: phase > 3 ? CHRONICLE : '',
      outputSelection: { chronicle: true, extras: phase === 4, condensed: true, condensePercentage: 50 },
      status: ids[phase], currentPhase: ids[phase], currentChunkIndex: chunkIndex, totalChunks: CHUNKS,
      partialOutput: phase === 4 || phase === 6 ? '' : 'First part.',
      ...state,
    },
    progress: { phase, chunkIndex, totalChunks: CHUNKS },
    ...(phase === 1 ? { inputSnapshot: SNAPSHOT, runFingerprint: 'fp-saved' } : {}),
  }
}

describe('a failure on a fresh run', () => {
  it('part-way through Grounding pauses the run with the finished chunks', async () => {
    run.failAt = { runPhase1: 2 }
    await boot()
    await begin()
    expect(saved().status).toBe('error')
    expect(paused()).toMatchObject({
      pausedReason: 'error',
      progress: { phase: 1, chunkIndex: 2, totalChunks: CHUNKS },
      refinementState: { partialOutput: 'phase1_ground chunk 1. phase1_ground chunk 2.' },
      inputSnapshot: SNAPSHOT,
    })
  })

  it('at the first chunk of the Audit pauses the run with the grounded transcript', async () => {
    run.failAt = { runPhase2: 0 }
    await boot()
    await begin()
    expect(paused()).toMatchObject({
      progress: { phase: 2, chunkIndex: 0 },
      refinementState: { groundedTranscript: 'Grounded: PC-Alpha reaches Place-Delta.' },
    })
  })

  it('at the first chunk of the Chronicle still pauses the run', async () => {
    run.failAt = { runPhase3: 0 }
    await boot()
    await begin()
    await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
    await settle(scenario)
    await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
    await vi.waitFor(() => expect(saved().status).toBe('error'), { timeout: 5000 })
    await settle(scenario)
    expect(paused()).toMatchObject({ progress: { phase: 3, chunkIndex: 0 } })
  })

  // Every step that can stop, by a failure or by the spending limit, at its
  // first chunk or part-way. The run is picked up as the page itself saved it,
  // never from a checkpoint written for the test.
  const STEPS = ['runPhase1', 'runPhase2', 'runPhase3', 'runPhase5Polish', 'runPhase4', 'runPhase6']
  const toTheEnd = async () => {
    for (let i = 0; i < 6 && saved().status !== 'done' && saved().status !== 'error'; i += 1) {
      const { status } = saved()
      if (status === 'awaiting_dm') await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
      else if (status === 'awaiting_outputs') {
        for (const name of [/extras/i, /condensed/i]) {
          const box = screen.getByRole('checkbox', { name }) as HTMLInputElement
          if (!box.checked) await app!.user.click(box)
        }
        await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
      }
      await vi.waitFor(() => expect(['done', 'error', 'awaiting_dm', 'awaiting_outputs'].filter((s) => s !== status)).toContain(saved().status), { timeout: 5000 })
      await settle(scenario)
    }
  }

  it.each(
    STEPS.flatMap((step) => [0, 1].flatMap((chunk) => [false, true].map((spent) => [step, chunk, spent ? 'the spending limit' : 'a failure'] as const)))
      // The first call of a run has nothing behind it to keep, unless the limit stopped it.
      .filter(([step, chunk, why]) => !(step === 'runPhase1' && chunk === 0 && why === 'a failure')),
  )('stopped in %s at chunk index %i by %s can be finished without paying for a finished step again', async (step, chunk, why) => {
    run.spent = why === 'the spending limit'
    run.failAt = { [step]: chunk }
    await boot()
    await begin()
    await toTheEnd()
    expect(saved().status).toBe('error')
    const before = STEPS.slice(0, STEPS.indexOf(step))
    const checkpoint = paused()
    const page = saved()
    app!.unmount()

    run.calls.length = 0
    run.failAt = {}
    await boot(checkpoint, page)
    if (step === 'runPhase5Polish') {
      expect(checkpoint).toBeUndefined()
      await app!.user.click(await screen.findByRole('button', { name: /Continue from the Polish step/ }))
      await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    } else {
      await resume(['awaiting_dm', 'done', 'error'])
    }
    await toTheEnd()
    expect(saved().status).toBe('done')
    if (checkpoint) {
      await vi.waitFor(() => expect(scenario.calls.some((c) => c.method === 'DELETE' && c.path === `/api/runs/${checkpoint.runId}`), 'the paused run is cleared').toBe(true))
    }
    const called = run.calls.map((c) => c.name)
    for (const name of before) expect(called, `${name} had finished`).not.toContain(name)
    expect(saved()).toMatchObject({ chronicle: expect.stringContaining('word'), condensed: { narrative: 'Short.' }, extras: { jests: ['A jest.'] } })
  })

  it('in the same instant the step before finished keeps all of that step', async () => {
    // The spending limit does this: the last grounding call crosses it, and
    // the audit is refused before the page has drawn anything new.
    run.failAt = { runPhase2: 0 }
    run.instant = true
    await boot()
    await begin()
    expect(paused()).toMatchObject({
      progress: { phase: 2, chunkIndex: 0 },
      refinementState: { groundedTranscript: 'Grounded: PC-Alpha reaches Place-Delta.', partialOutput: '' },
    })
  })

  it('before anything is finished saves nothing', async () => {
    run.failAt = { runPhase1: 0 }
    await boot()
    await begin()
    expect(saved().status).toBe('error')
    expect(paused()).toBeUndefined()
  })
})

describe('a resumed run', () => {
  it('carries on in Grounding from the saved chunk, and keeps its chunks if it fails again', async () => {
    run.failAt = { runPhase1: 2 }
    await boot(checkpointAt(1), {})
    await resume(['error'])
    expect(callsTo('runPhase1')[0]).toMatchObject({ startChunkIndex: 1, priorPartial: 'First part.', inputSnapshot: SNAPSHOT })
    expect(paused()).toMatchObject({
      progress: { phase: 1, chunkIndex: 2 },
      refinementState: { campaign: 'Campaign-Saved', sessionNumber: 7, partialOutput: 'First part. phase1_ground chunk 2.' },
      inputSnapshot: SNAPSHOT,
      runFingerprint: 'fp-saved',
    })
  })

  it('that cannot start keeps the chunks it was saved with', async () => {
    const checkpoint = checkpointAt(1)
    await boot(checkpoint, {})
    scenario.routes['GET /api/profiles'] = { status: 500, body: { error: 'unreadable' } }
    await resume(['error'])
    expect(run.calls).toEqual([])
    expect(paused() ?? checkpoint).toMatchObject({
      progress: { phase: 1, chunkIndex: 1 },
      inputSnapshot: SNAPSHOT,
      runFingerprint: 'fp-saved',
    })
  })

  it('stopped in the Audit runs the audit again without grounding again', async () => {
    await boot(checkpointAt(2), {})
    await resume(['awaiting_dm', 'error'])
    expect(saved().status).toBe('awaiting_dm')
    expect(callsTo('runPhase1')).toEqual([])
    expect(callsTo('runPhase2')[0]).toMatchObject({ rawTranscript: RAW, groundedTranscript: 'Grounded: PC-Alpha reaches Place-Delta.' })
  })

  const SAVED = { campaign: 'Campaign-Saved', sessionNumber: 7, targetWordCount: 100 }

  it.each([3, 4, 6] as const)('from Phase %i condenses with the saved length, campaign and session', async (from) => {
    await boot(checkpointAt(from), {})
    await resume(['done', 'error'])
    expect(saved().status).toBe('done')
    expect(callsTo('runPhase6')).toHaveLength(1)
    expect(callsTo('runPhase6')[0]).toMatchObject(SAVED)
  })

  it('does so after a reload too, from Continue', async () => {
    const inExtras = checkpointAt(4, { extras: { jests: ['A jest.'], gore: [], quotes: [] } }).refinementState
    await boot(undefined, { ...inExtras, ownIdentity: true })
    await app!.user.click(await screen.findByRole('button', { name: /Continue from the Condense step/ }))
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    expect(callsTo('runPhase6')[0]).toMatchObject(SAVED)
  })

  it('writes the chronicle under them too when Continue starts it after a reload', async () => {
    await boot(undefined, { ...checkpointAt(3, { chronicle: '' }).refinementState, ownIdentity: true })
    await app!.user.click(await screen.findByRole('button', { name: /Continue from the Chronicle step/ }))
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    expect(callsTo('runPhase3')[0]).toMatchObject({ campaign: 'Campaign-Saved', sessionNumber: 7 })
    expect(callsTo('runPhase6')[0]).toMatchObject(SAVED)
  })

  /** What the finished run was filed as: its Saved Chronicles entry, and the
   *  file written in the Output folder. */
  const filed = () =>
    ['/api/chronicle-library', '/api/chronicle/save'].map((path) => {
      const posts = scenario.calls.filter((c) => c.method === 'POST' && c.path === path)
      return posts.map(({ body }) => (typeof body === 'string' ? JSON.parse(body) : body) as { campaign: string; sessionNumber: number })
        .map(({ campaign, sessionNumber }) => `${campaign} ${sessionNumber}`)
    })
  // The run's own heading; Saved Chronicles lists its entries further down.
  const title = () => screen.getAllByText(/ — Session \d+$/)[0].textContent
  const PAGE = { campaign: 'Campaign-Page', sessionNumber: 9 }
  const showOnPage = () => {
    localStorage.setItem('campaign', JSON.stringify(PAGE.campaign))
    localStorage.setItem('sessionNumber', JSON.stringify(PAGE.sessionNumber))
  }

  const pickOutputs = async () => {
    await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
    await settle(scenario)
    await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
  }

  it.each([3, 4, 6] as const)('from Phase %i is filed and shown under the saved campaign and session', async (from) => {
    await boot(checkpointAt(from), {}, showOnPage)
    await resume(['done', 'error'])
    expect(title()).toBe('Campaign-Saved — Session 7')
    const [library, files] = filed()
    expect(library).toEqual(['Campaign-Saved 7'])
    expect(new Set(files)).toEqual(new Set(['Campaign-Saved 7']))
  })

  it.each([1, 2] as const)('from Phase %i keeps them through the questions and the output picker', async (from) => {
    await boot(checkpointAt(from), {}, showOnPage)
    await resume(['awaiting_dm', 'error'])
    await pickOutputs()
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    await settle(scenario)
    expect(callsTo('runPhase3')[0]).toMatchObject({ campaign: 'Campaign-Saved', sessionNumber: 7 })
    expect(title()).toBe('Campaign-Saved — Session 7')
    const [library, files] = filed()
    expect(library).toEqual(['Campaign-Saved 7'])
    expect(new Set(files)).toEqual(new Set(['Campaign-Saved 7']))
  })

  it('stopped in the Condense step writes only the shorter version it did not have', async () => {
    const checkpoint = checkpointAt(6, { condensed: { narrative: 'Kept.', bulletPoints: [] } })
    checkpoint.refinementState.outputSelection = { ...checkpoint.refinementState.outputSelection, quickRecap: true }
    await boot(checkpoint, {})
    await resume(['done', 'error'])
    expect(callsTo('runPhase6').map((a) => a.format)).toEqual(['quickRecap'])
    expect(saved().condensed).toMatchObject({ narrative: 'Kept.', quickRecap: { narrative: 'Short.' } })
    await vi.waitFor(() => expect(scenario.calls.some((c) => c.method === 'DELETE' && c.path === '/api/runs/run-paused')).toBe(true))
  })

  it('saved with no campaign name takes the one on the page', async () => {
    await boot(checkpointAt(3, { campaign: '', sessionNumber: 1 }), {}, showOnPage)
    await resume(['done', 'error'])
    expect(callsTo('runPhase6')[0]).toMatchObject(PAGE)
    expect(title()).toBe('Campaign-Page — Session 9')
    expect(filed()[0]).toEqual(['Campaign-Page 9'])
  })

  it('followed by a fresh run leaves that one to the page', async () => {
    await boot(undefined, { ...checkpointAt(3).refinementState, status: 'error', ownIdentity: true }, showOnPage)
    await app!.user.click(await screen.findByRole('button', { name: /^Retry/ }))
    await settle(scenario)
    await vi.waitFor(() => expect(saved().status).toBe('awaiting_dm'), { timeout: 5000 })
    await pickOutputs()
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    await settle(scenario)
    expect(callsTo('runPhase3')[0]).toMatchObject(PAGE)
    expect(title()).toBe('Campaign-Page — Session 9')
    expect(filed()[0]).toEqual(['Campaign-Page 9'])
  })

  it('stopped again after the questions is saved under them again', async () => {
    run.failAt = { runPhase3: 1 }
    await boot(checkpointAt(1), {}, showOnPage)
    await resume(['awaiting_dm', 'error'])
    await pickOutputs()
    await vi.waitFor(() => expect(saved().status).toBe('error'), { timeout: 5000 })
    await settle(scenario)
    expect(paused()).toMatchObject({
      progress: { phase: 3, chunkIndex: 1 },
      refinementState: { campaign: 'Campaign-Saved', sessionNumber: 7 },
    })
  })

  const type = async (campaign: string, session: number) => {
    const box = screen.getByLabelText('Campaign')
    await app!.user.clear(box)
    if (campaign) await app!.user.type(box, campaign)
    fireEvent.change(screen.getByLabelText(/Session/), { target: { value: String(session) } })
    await settle(scenario)
  }

  it('that finished, or any other finished run, is not filed again as the next session is typed', async () => {
    await boot(undefined, undefined, showOnPage)
    await begin()
    await pickOutputs()
    // Typed while the run is going: it is about the next session too.
    await type('Campaign-Next', 10)
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    await settle(scenario)
    expect(title()).toBe('Campaign-Page — Session 9')
    const before = filed()
    expect(new Set(before.flat())).toEqual(new Set(['Campaign-Page 9']))
    await type('Campaign-Other', 11)
    expect(filed()).toEqual(before)

    // Filing it under the typed name is one deliberate step.
    await app!.user.click(screen.getByRole('button', { name: 'File as Campaign-Other — Session 11' }))
    await settle(scenario)
    expect(title()).toBe('Campaign-Other — Session 11')
    expect(filed()[1]).toEqual([...before[1], 'Campaign-Other 11'])
    const put = scenario.calls.filter((c) => c.method === 'PUT' && c.path === '/api/chronicle-library/saved-1').at(-1)!
    expect(typeof put.body === 'string' ? JSON.parse(put.body) : put.body).toMatchObject({ campaign: 'Campaign-Other', sessionNumber: 11 })
    expect(screen.queryByRole('button', { name: /^File as/ })).toBeNull()
  })

  it('finished with no campaign name waits for one to be filed under', async () => {
    const done = { ...checkpointAt(6).refinementState, campaign: '', status: 'done' as const, currentPhase: null }
    await boot(undefined, done, () => localStorage.setItem('campaign', '""'))
    await type('Campaign-Late', 4)
    expect(filed()[1]).toEqual([])
    await app!.user.click(screen.getByRole('button', { name: 'File as Campaign-Late — Session 4' }))
    await vi.waitFor(() => expect(filed()[1]).toEqual(['Campaign-Late 4']))
  })

  it('and a chronicle put on screen by a reforge are both filed as their own session', async () => {
    await boot(undefined, {}, showOnPage)
    const { emitReforgeComplete } = await import('@/platform/lib/appEvents')
    act(() =>
      emitReforgeComplete({
        campaign: 'Campaign-Saved', sessionNumber: 7, chronicle: CHRONICLE, extras: null, condensed: null,
        groundedTranscript: '', dmQuestions: [], dmAnswers: {}, savedChronicleId: 'saved-1', savedFileVariant: 'reforge-1',
      }),
    )
    await vi.waitFor(() => expect(filed()[1]).toEqual(['Campaign-Saved 7']))
    expect(title()).toBe('Campaign-Saved — Session 7')
    // Its own file, so the chronicle it was reforged from keeps its one.
    const post = scenario.calls.find((c) => c.path === '/api/chronicle/save')!
    expect(typeof post.body === 'string' ? JSON.parse(post.body) : post.body).toMatchObject({ variant: 'reforge-1' })
  })

  it('stays while an edit is open on it, when a reforge of another ends', async () => {
    const done = { ...checkpointAt(6).refinementState, status: 'done' as const, currentPhase: null, savedChronicleId: 'saved-1' }
    await boot(undefined, done)
    await app!.user.click(await screen.findByRole('button', { name: 'Edit' }))
    const { emitReforgeComplete } = await import('@/platform/lib/appEvents')
    act(() =>
      emitReforgeComplete({
        campaign: 'Campaign-Other', sessionNumber: 11, chronicle: 'Another tale.', extras: null, condensed: null,
        groundedTranscript: '', dmQuestions: [], dmAnswers: {}, savedChronicleId: 'saved-2',
      }),
    )
    await settle(scenario)
    // Saving would otherwise put this text in the other chronicle's entry.
    expect(saved()).toMatchObject({ savedChronicleId: 'saved-1', chronicle: done.chronicle })
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it('that was never resumed condenses with the campaign and session on the page', async () => {
    await boot(undefined, checkpointAt(4, { extras: { jests: ['A jest.'], gore: [], quotes: [] } }).refinementState)
    await app!.user.click(await screen.findByRole('button', { name: /Continue from the Condense step/ }))
    await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
    const sent = callsTo('runPhase6')[0]
    expect(sent.campaign).not.toBe('Campaign-Saved')
    expect(sent.sessionNumber).not.toBe(7)
  })
})

it('a run is saved with the day of its own session, whatever is loaded while it goes on', async () => {
  const load = (playedOn: string) =>
    act(async () => void window.dispatchEvent(new CustomEvent('sbts:load-transcript', { detail: { text: RAW, played: { playedOn } } })))
  await boot(undefined, { rawTranscript: RAW, played: { playedOn: '2026-11-13' } })
  await begin()
  await load('2026-11-20')
  await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
  await settle(scenario)
  await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
  await vi.waitFor(() => expect(saved().status).toBe('done'), { timeout: 5000 })
  await settle(scenario)
  const { body } = scenario.calls.find((c) => c.method === 'POST' && c.path === '/api/chronicle-library')!
  expect(typeof body === 'string' ? JSON.parse(body) : body).toMatchObject({ playedOn: '2026-11-13' })
  expect(saved()).toMatchObject({ rawTranscript: RAW, waitingTranscript: RAW, waitingPlayed: { playedOn: '2026-11-20' } })
})

it('a page that comes back never sends its older outputs over what the library was given meanwhile', async () => {
  await boot(undefined, {
    ...checkpointAt(6, { condensed: { narrative: 'Short.', bulletPoints: [] } }).refinementState,
    status: 'done', currentPhase: null, savedChronicleId: 'saved-1',
  })
  const puts = scenario.calls.filter((c) => c.method === 'PUT' && c.path === '/api/chronicle-library/saved-1')
  for (const { body } of puts) expect(typeof body === 'string' ? JSON.parse(body) : body).not.toHaveProperty('condensed')
})

it('Start over asks first when the library has no copy, as with quotes taken without a chronicle', async () => {
  const extras = { jests: ['A jest.'], gore: [], quotes: [] } as unknown as NonNullable<RefinementState['extras']>
  await boot(undefined, { status: 'done', rawTranscript: RAW, extras })
  await app!.user.click(await screen.findByRole('button', { name: 'Start over' }))
  expect(saved()).toMatchObject({ status: 'done', extras })
  await app!.user.click(screen.getByRole('button', { name: 'Keep it' }))
  expect(saved()).toMatchObject({ status: 'done', extras })
  await app!.user.click(screen.getByRole('button', { name: 'Start over' }))
  await app!.user.click(screen.getByRole('button', { name: 'Delete and start over' }))
  await settle(scenario)
  expect(saved()).toMatchObject({ status: 'idle', extras: null })
})

it('a transcript waiting behind a finished chronicle keeps its own day when Start over lets it in', async () => {
  const cut = {
    id: 'r1', phase: 'phase3_chronicle', chunkIndex: 0, totalChunks: 1, sourceSpan: 'one', refusedText: 'No.', marker: '',
    repaired: false,
  } as unknown as NonNullable<RefinementState['refusals']>[number]
  const done = { status: 'done' as const, rawTranscript: RAW, chronicle: CHRONICLE, savedChronicleId: 'saved-1', refusals: [cut] }
  await boot(undefined, { ...done, played: { playedOn: '2026-11-13' } }, () => localStorage.setItem('look', 'desk'))
  await act(
    async () =>
      void window.dispatchEvent(new CustomEvent('sbts:load-transcript', { detail: { text: 'PC-Beta: Onward.', played: { playedOn: '2026-11-20' } } })),
  )
  expect(saved().status).toBe('done')
  await app!.user.click(await screen.findByRole('button', { name: 'Add the next session' }))
  await settle(scenario)
  expect(saved()).toMatchObject({ status: 'idle', rawTranscript: 'PC-Beta: Onward.', played: { playedOn: '2026-11-20' } })
})

it('a paused run cannot be resumed beside one that is still reading the notes', async () => {
  await boot(checkpointAt(3))
  const answer = globalThis.fetch
  let notesRead = () => {}
  const reading = new Promise<void>((resolve) => { notesRead = resolve })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/lore/documents')) await reading
    return answer(url, init)
  })
  await app!.user.click(await screen.findByRole('button', { name: /Begin the Chronicle/ }))
  const resumes = await screen.findAllByRole<HTMLButtonElement>('button', { name: /^Resume/ })
  await vi.waitFor(() => expect(resumes.every((b) => b.disabled)).toBe(true))
  expect(run.calls).toEqual([])
  notesRead()
  await vi.waitFor(() => expect(saved().status).toBe('awaiting_dm'), { timeout: 5000 })
  await settle(scenario)
  expect(run.calls.map((c) => c.name)).toEqual(['runPhase1', 'runPhase2'])
})
