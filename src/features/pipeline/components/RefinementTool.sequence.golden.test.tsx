// @vitest-environment jsdom

// Golden of the run sequence RefinementTool drives today, pinned before any
// of it moves to the server (decision 0009, step 0). A server host has to
// reproduce exactly this: which phase runs when and with what inputs, which
// states the run passes through (as saved in `refinement_state`), what the
// app asks the server for along the way, and what a Halt writes to the
// checkpoint. The phase functions are replaced, so no provider is called;
// what they send is pinned by the pipeline goldens and the server-parity
// tests in ../lib/.
//
// Mounted through the same harness as the app snapshots. Placeholder tokens
// only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { toastLog } from '@/platform/__ui_golden__/sonnerMock'
import { installScenario, mountApp, settle, type Scenario } from '@/platform/__ui_golden__/harness'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'

vi.mock('sonner', async () => (await import('@/platform/__ui_golden__/sonnerMock')).sonnerMock)

type PhaseArgs = Record<string, unknown> & {
  callbacks?: { onEvent?: (e: unknown) => void; signal?: AbortSignal }
}

// One log shared across module graphs (the harness resets modules per mount).
const log = vi.hoisted(() => {
  const g = globalThis as unknown as { __sequenceLog?: { lines: string[]; states: string[]; holdPhase3: boolean; failIn: string; resumeInputs: boolean } }
  g.__sequenceLog ??= { lines: [], states: [], holdPhase3: false, failIn: '', resumeInputs: false }
  return g.__sequenceLog
})

const brief = (v: string | undefined) => (v && v.length > 400 ? `${v.slice(0, 40)}… (${v.length} characters)` : v)

/** The inputs a phase was called with: every argument's name, and the
 *  values that carry the run from one phase to the next. Functions and the
 *  per-run objects (session, lore) are named, not printed. */
function describeArgs(a: PhaseArgs): string {
  const carried = ['rawTranscript', 'groundedTranscript', 'dmAnswers', 'chronicle', 'thinkingOn', 'targetWordCount']
  // What a resumed step is primed with, and whose campaign it writes under.
  if (log.resumeInputs) carried.push('startChunkIndex', 'priorPartial', 'priorExtras', 'chunkSizeChars', 'inputSnapshot', 'campaign', 'sessionNumber', 'funnyMoments', 'model')
  const shown = carried
    .filter((k) => k in a)
    .map((k) => `${k}=${brief(JSON.stringify(a[k]))}`)
  return `keys[${Object.keys(a).sort().join(',')}] ${shown.join(' ')}`
}

function phase<T>(name: string, id: string, result: (a: PhaseArgs) => T) {
  return async (a: PhaseArgs): Promise<T> => {
    log.lines.push(`call ${name} ${describeArgs(a)}`)
    const emit = a.callbacks?.onEvent
    emit?.({ type: 'phase_start', phase: id, totalChunks: 1 })
    // A real phase answers after a network round trip, never on the same
    // turn as the click; the screen renders each state in between, and has
    // its own answers (Settings, say) long before.
    let quiet = 0
    while (quiet < 2) {
      await new Promise((r) => setTimeout(r, 10))
      quiet = scenario.inflight.n === 0 ? quiet + 1 : 0
    }
    if (name === 'runPhase3' && log.holdPhase3) {
      // Wait for Halt: reject the way an aborted provider call does.
      await new Promise((_, reject) => {
        a.callbacks?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
    }
    if (name === log.failIn) {
      emit?.({ type: 'chunk_done', phase: id, index: 0, totalChunks: 2, partial: 'First part.' })
      await new Promise((r) => setTimeout(r, 20))
      throw new Error('provider said no')
    }
    const out = result(a)
    emit?.({ type: 'chunk_done', phase: id, index: 0, totalChunks: 1, partial: typeof out === 'string' ? out : '' })
    emit?.({ type: 'phase_complete', phase: id })
    return out
  }
}

vi.mock('@shared/engine/pipeline/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/engine/pipeline/pipeline')>()),
  runPhase1: phase('runPhase1', 'phase1_ground', () => 'Grounded: PC-Alpha reaches Place-Delta.'),
  runPhase2: phase('runPhase2', 'phase2_audit', (a) => ({
    questions: [{ id: 'q1', question: 'Who guards Place-Delta?' }],
    groundedTranscript: a.groundedTranscript,
    fixes: [],
  })),
  runPhase3: phase('runPhase3', 'phase3_chronicle', () => 'The party reached Place-Delta at dusk.'),
  runPhase5Polish: phase('runPhase5Polish', 'phase5_polish', (a) => `${String(a.chronicle)} Polished.`),
  runPhase4: phase('runPhase4', 'phase4_extras', () => ({ jests: ['A jest.'], gore: [], quotes: [] })),
  runPhase6: phase('runPhase6', 'phase6_condense', () => ({ narrative: 'Short.', bulletPoints: ['One.'] })),
}))

let scenario: Scenario
let app: Awaited<ReturnType<typeof mountApp>> | null = null

beforeEach(() => {
  log.lines.length = 0
  log.states.length = 0
  log.holdPhase3 = false
  log.failIn = ''
  log.resumeInputs = false
  toastLog.length = 0
})

afterEach(() => {
  app?.unmount()
  app = null
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** Record each status and phase the saved run state enters, and which outputs
 *  it holds on entry. The moments between two phases (idle with no phase, or
 *  an output landing just before the next phase starts) are left out: how many
 *  of them get saved depends on how React batches renders, not on the run. */
function watchRunState(): void {
  const setItem = Storage.prototype.setItem
  let last = ''
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k === 'refinement_state') {
      const s = JSON.parse(v) as RefinementState
      const holds = (['groundedTranscript', 'dmQuestions', 'dmAnswers', 'chronicle', 'extras', 'condensed', 'savedChronicleId'] as const)
        .filter((f) => {
          const x = s[f]
          return x !== null && x !== undefined && x !== '' && !(typeof x === 'object' && Object.keys(x).length === 0)
        })
      const at = `${s.status} phase=${s.currentPhase}`
      if (at !== last && !(s.status === 'idle' && s.currentPhase === null)) {
        log.states.push(`state ${at} holds[${holds.join(',')}]`)
        last = at
      }
    }
    return setItem.call(this, k, v)
  })
}

/** Requests the run made, in order, with consecutive repeats folded. */
function requests(from: number): string[] {
  const out: string[] = []
  for (const c of scenario.calls.slice(from)) {
    const line = `${c.method} ${c.path}`
    if (out[out.length - 1] !== line) out.push(line)
  }
  return out
}

async function boot(prepare?: () => void): Promise<number> {
  scenario = installScenario({ audio: false, populated: true })
  scenario.routes['POST /api/chronicle-library'] = { body: { id: 'saved-1' } }
  scenario.routes['PUT /api/chronicle-library/saved-1'] = { body: { id: 'saved-1' } }
  scenario.routes['GET /api/runs'] = { body: { runs: [] } }
  // Run ids are made from the frozen clock and a random part, fixed below so
  // it does not depend on how many other draws came first.
  scenario.routes['PUT /api/runs/run-1770120000000-i'] = { body: { ok: true } }
  scenario.routes['DELETE /api/runs/run-1770120000000-i'] = { body: { ok: true } }
  const stored: RefinementState = {
    ...initialRefinementState,
    rawTranscript: 'PC-Alpha: We reach Place-Delta.\nDM: The gates stand open.',
  }
  localStorage.setItem('refinement_state', JSON.stringify(stored))
  prepare?.()
  app = await mountApp(scenario)
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  watchRunState()
  return scenario.calls.length
}

async function start(): Promise<void> {
  await app!.user.click(await screen.findByRole('button', { name: /Begin the Chronicle/ }))
  await settle(scenario)
}

describe('RefinementTool run sequence (golden)', () => {
  it('a full run: ground, audit, the DM question, every output, then save', async () => {
    const before = await boot()
    await start()
    await app!.user.type(await screen.findByPlaceholderText('Your answer (or leave blank to skip)'), 'NPC-Gamma.')
    await app!.user.click(await screen.findByRole('button', { name: 'Continue to chronicle' }))
    await settle(scenario)
    await app!.user.click(await screen.findByRole('checkbox', { name: 'Generate condensed chronicle' }))
    await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
    await settle(scenario)

    expect(log.lines).toMatchSnapshot('phase calls')
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(JSON.parse(localStorage.getItem('refinement_state')!).status).toBe('done')
    expect(scenario.unmatched).toEqual([])
  })

  it('Halt in the Chronicle step writes the checkpoint a resume reads', async () => {
    log.holdPhase3 = true
    const before = await boot()
    await start()
    await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
    await settle(scenario)
    await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
    await settle(scenario)
    await app!.user.click(await screen.findByRole('button', { name: /Halt pipeline/ }))
    await settle(scenario)

    const checkpoints = scenario.calls.filter((c) => c.method === 'PUT' && c.path.startsWith('/api/runs/'))
    expect(checkpoints).toHaveLength(1)
    expect(log.lines).toMatchSnapshot('phase calls')
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(checkpoints[0].body).toMatchSnapshot('checkpoint')
    expect(scenario.unmatched).toEqual([])
  })
})

/** A run paused in `phase`, as the checkpoint on disk holds it. Its campaign
 *  and session differ from the page's, as when the user has moved on. */
function pausedRun(phase: 1 | 3 | 4, state: Partial<RefinementState>, extra: object = {}) {
  return {
    schemaVersion: 2,
    runId: 'run-paused',
    createdAt: '2026-02-01T12:00:00.000Z',
    pausedAt: '2026-02-01T13:00:00.000Z',
    pausedReason: 'user',
    routing: { version: 3, lastSelectedProvider: 'openrouter' },
    safetyMultiplier: 2,
    refinementState: {
      ...initialRefinementState,
      campaign: 'Campaign-Paused',
      sessionNumber: 7,
      rawTranscript: 'PC-Alpha: We reach Place-Delta.\nDM: The gates stand open.',
      funnyMoments: 'The door joke.',
      outputSelection: { chronicle: true, extras: true, condensed: true, condensePercentage: 40 },
      ...state,
    },
    progress: { phase, chunkIndex: 2, totalChunks: 4 },
    ...extra,
  }
}

async function resume(checkpoint: ReturnType<typeof pausedRun>): Promise<number> {
  log.resumeInputs = true
  const before = await boot(() => {
    const { runId, schemaVersion, createdAt, pausedAt, pausedReason, progress } = checkpoint
    const { campaign, sessionNumber } = checkpoint.refinementState
    scenario.routes['GET /api/runs'] = {
      body: { runs: [{ runId, schemaVersion, createdAt, pausedAt, pausedReason, progress, campaign, sessionNumber }] },
    }
    scenario.routes['GET /api/runs/run-paused'] = { body: checkpoint }
    scenario.routes['POST /api/chronicle/save'] = { body: { ok: true, path: 'chronicle.docx' } }
    scenario.routes['PUT /api/runs/run-paused'] = { body: { ok: true } }
    scenario.routes['DELETE /api/runs/run-paused'] = { body: { ok: true } }
    localStorage.setItem('campaign', JSON.stringify('Campaign-Now'))
    localStorage.setItem('sessionNumber', JSON.stringify(9))
  })
  await app!.user.click(await screen.findByRole('button', { name: /^Resume$/ }))
  await settle(scenario)
  return before
}

describe('RefinementTool resumed and failed runs (golden)', () => {
  it('resumes grounding at the saved chunk, then audits', async () => {
    const before = await resume(pausedRun(1, { partialOutput: 'Parts one and two.' }, {
      runFingerprint: 'an-older-glossary',
      inputSnapshot: { phase1Chunks: ['a', 'b', 'c', 'd'], chunkSizeChars: 10, detachAttached: false, speakersByMarker: {} },
    }))
    expect(log.lines).toMatchSnapshot('phase calls')
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(toastLog).toMatchSnapshot('toasts')
    expect(scenario.unmatched).toEqual([])
  })

  it('resumes the chronicle at the saved chunk, then every chosen output', async () => {
    const before = await resume(pausedRun(3, {
      groundedTranscript: 'Grounded.',
      partialOutput: 'Chapter one.',
      dmAnswers: { q1: 'NPC-Gamma.' },
    }))
    expect(log.lines).toMatchSnapshot('phase calls')
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(toastLog).toMatchSnapshot('toasts')
    expect(scenario.unmatched).toEqual([])
  })

  it('resumes extras with the lists so far, then condenses', async () => {
    const before = await resume(pausedRun(4, {
      groundedTranscript: 'Grounded.',
      // Long enough that the Condense target shows which percentage was used.
      chronicle: 'word '.repeat(4000).trim(),
      partialOutput: JSON.stringify({ jests: ['An early jest.'], gore: [], quotes: [] }),
    }))
    expect(log.lines).toMatchSnapshot('phase calls')
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(toastLog).toMatchSnapshot('toasts')
    expect(scenario.unmatched).toEqual([])
  })

  it.each(['runPhase1', 'runPhase4'])('a provider failure part-way through %s', async (failIn) => {
    log.failIn = failIn
    const before = await boot(() => {
      scenario.routes['POST /api/diagnose/bundle'] = { body: { ok: true, debounced: true } }
    })
    await start()
    if (failIn !== 'runPhase1') {
      await app!.user.click(await screen.findByRole('button', { name: 'Skip all' }))
      await settle(scenario)
      await app!.user.click(await screen.findByRole('button', { name: /Run with selection/ }))
      await settle(scenario)
    }
    await screen.findByText('Pipeline error')
    await settle(scenario)
    expect(log.states).toMatchSnapshot('saved run states')
    expect(requests(before)).toMatchSnapshot('requests')
    expect(toastLog).toMatchSnapshot('toasts')
    expect(scenario.unmatched).toEqual([])
  })
})
