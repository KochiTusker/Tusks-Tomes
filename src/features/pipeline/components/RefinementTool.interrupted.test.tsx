// @vitest-environment jsdom

// The screen a run lands on when its page closed or reloaded mid-run. The run
// state in localStorage still holds every finished output, so the screen
// offers to continue from the first step that has none instead of starting
// again. Mounted through the same harness as the app snapshots, with the
// pipeline's phase functions replaced so no provider is called.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import {
  installScenario,
  mountApp,
  settle,
  type Scenario,
} from '@/platform/__ui_golden__/harness'
import {
  DEFAULT_OUTPUT_SELECTION,
  initialRefinementState,
  type RefinementState,
} from '@shared/engine/pipeline/types'
import { INTERRUPTED_RUN_MESSAGE } from '../lib/refinementRun'

vi.mock('sonner', async () => (await import('@/platform/__ui_golden__/sonnerMock')).sonnerMock)

// The harness resets the module graph for each scenario, which would re-run a
// mock factory and orphan the spies this file holds. Sharing them through
// globalThis keeps one set across every graph.
const phases = vi.hoisted(() => {
  type Spy = ReturnType<typeof vi.fn>
  const g = globalThis as unknown as { __interruptedPhases?: Record<string, Spy> }
  g.__interruptedPhases ??= {
    runPhase2: vi.fn(async (a: { groundedTranscript: string }) => ({ questions: [], groundedTranscript: a.groundedTranscript, fixes: [] })),
    runPhase3: vi.fn(async () => 'Fresh chronicle.'),
    runPhase4: vi.fn(async () => ({ jests: [], gore: [], quotes: [] })),
    runPhase5Polish: vi.fn(async (a: { chronicle: string }) => a.chronicle),
    runPhase6: vi.fn(async () => ({ narrative: 'Short.', bulletPoints: ['One.'] })),
  }
  return g.__interruptedPhases
})

vi.mock('@shared/engine/pipeline/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/engine/pipeline/pipeline')>()),
  runPhase2: phases.runPhase2,
  runPhase3: phases.runPhase3,
  runPhase4: phases.runPhase4,
  runPhase5Polish: phases.runPhase5Polish,
  runPhase6: phases.runPhase6,
}))

type Mounted = Awaited<ReturnType<typeof mountApp>>

let scenario: Scenario
let app: Mounted | null = null

beforeEach(() => {
  for (const spy of Object.values(phases)) spy.mockClear()
})

afterEach(() => {
  app?.unmount()
  app = null
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** Mount with an interrupted run already persisted, as a reload leaves it. */
async function bootInterrupted(
  overrides: Partial<RefinementState>,
  routes: Scenario['routes'] = {},
  look?: 'desk',
): Promise<void> {
  scenario = installScenario({ audio: false, populated: true })
  Object.assign(scenario.routes, routes)
  // A save answers with an id, so the auto-save on completion can be counted.
  scenario.routes['POST /api/chronicle-library'] = { body: { id: 'saved-1' } }
  scenario.routes['PUT /api/chronicle-library/saved-0'] = { body: { id: 'saved-0' } }
  const stored: RefinementState = {
    ...initialRefinementState,
    rawTranscript: 'PC-Alpha: We reach Place-Delta.\nDM: The gates stand open.',
    ...overrides,
  }
  localStorage.setItem('refinement_state', JSON.stringify(stored))
  if (look) localStorage.setItem('look', look)
  app = await mountApp(scenario)
}

function buttonNames(): string[] {
  return screen.getAllByRole('button').map((b) => (b.textContent ?? '').trim())
}

function continueButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: /^Continue from / })
}

function savesMade(): string[] {
  return scenario.calls
    .filter((c) => c.path.startsWith('/api/chronicle-library') && c.method !== 'GET')
    .map((c) => `${c.method} ${c.path}`)
}

const running = (currentPhase: RefinementState['currentPhase']): Partial<RefinementState> => ({
  status: currentPhase ?? 'idle',
  currentPhase,
})

describe('interrupted run screen', () => {
  it('beside Start again, says what reading it for Campaign Wrapped adds', async () => {
    const settings = { serverRuns: true, campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['gemini', 'openrouter'], wrappedReadsUsd: 9 }
    const routes = { 'GET /api/settings': { body: settings } }
    await bootInterrupted(running('phase1_ground'), routes)
    expect(screen.getByTestId('who-pays').textContent).toMatch(/Reading it for Campaign Wrapped afterwards costs less than a cent more\./)
    app?.unmount()
    await bootInterrupted({ ...running('phase1_ground'), skipWrapped: true }, routes)
    expect(screen.getByTestId('who-pays').textContent).not.toMatch(/Campaign Wrapped/)
  })

  it('Phase 1 unfinished: names the interruption and offers only Start again and Reset', async () => {
    await bootInterrupted({ ...running('phase1_ground'), currentChunkIndex: 3, totalChunks: 9 })
    expect(screen.getByText('Run interrupted')).toBeTruthy()
    expect(screen.getByText(INTERRUPTED_RUN_MESSAGE)).toBeTruthy()
    expect(buttonNames()).toContain('Start again from Phase 1')
    expect(buttonNames()).toContain('Reset')
    expect(continueButton()).toBeNull()
  })

  it('a failure that is not an interruption never offers Continue', async () => {
    await bootInterrupted({
      status: 'error',
      lastError: 'provider said no',
      currentPhase: 'phase3_chronicle',
      groundedTranscript: 'Grounded.',
    })
    expect(screen.getByText('Pipeline error')).toBeTruthy()
    expect(buttonNames()).toContain('Retry from Phase 1')
    expect(continueButton()).toBeNull()
  })

  describe('Phase 1 finished, Phase 2 not', () => {
    const state = { ...running('phase2_audit'), groundedTranscript: 'Grounded session text.' }

    it('offers Continue from the Audit step beside Start again and Reset', async () => {
      await bootInterrupted(state)
      expect(continueButton()?.textContent?.trim()).toBe('Continue from the Audit step')
      expect(buttonNames()).toContain('Start again from Phase 1')
      expect(buttonNames()).toContain('Reset')
    })

    it('runs Phase 2 on the saved grounded transcript, then asks the questions', async () => {
      phases.runPhase2.mockResolvedValueOnce({
        questions: [{ id: 'q1', question: 'Who is Person-Beta?' }],
        groundedTranscript: 'Grounded session text.',
        fixes: [],
      })
      await bootInterrupted(state)
      await app!.user.click(continueButton()!)
      await settle(scenario)

      expect(phases.runPhase2).toHaveBeenCalledTimes(1)
      expect(phases.runPhase2.mock.calls[0][0]).toMatchObject({
        groundedTranscript: 'Grounded session text.',
        rawTranscript: 'PC-Alpha: We reach Place-Delta.\nDM: The gates stand open.',
      })
      expect(phases.runPhase3).not.toHaveBeenCalled()
      expect(screen.getByText('Who is Person-Beta?')).toBeTruthy()
    })
  })

  describe('outputs chosen, later phases partly finished', () => {
    const base = {
      groundedTranscript: 'Grounded.',
      dmAnswers: { q1: 'A rival.' },
      dmQuestions: [{ id: 'q1', question: 'Who is Person-Beta?' }],
      outputSelection: { ...DEFAULT_OUTPUT_SELECTION, chronicle: true, extras: true, condensed: false },
    }

    it('died in the Chronicle step: runs Chronicle and Extras, nothing earlier', async () => {
      await bootInterrupted({ ...base, ...running('phase3_chronicle') })
      expect(continueButton()?.textContent?.trim()).toBe('Continue from the Chronicle step')
      await app!.user.click(continueButton()!)
      await settle(scenario)

      expect(phases.runPhase2).not.toHaveBeenCalled()
      expect(phases.runPhase3).toHaveBeenCalledTimes(1)
      expect(phases.runPhase3.mock.calls[0][0]).toMatchObject({
        groundedTranscript: 'Grounded.',
        dmAnswers: { q1: 'A rival.' },
      })
      expect(phases.runPhase4).toHaveBeenCalledTimes(1)
      expect(phases.runPhase6).not.toHaveBeenCalled()
    })

    it('chronicle already written: skips it and runs only Extras', async () => {
      await bootInterrupted({
        ...base,
        ...running('phase4_extras'),
        chronicle: 'The party arrived at dusk.',
      })
      expect(continueButton()?.textContent?.trim()).toBe('Continue from the Extras step')
      await app!.user.click(continueButton()!)
      await settle(scenario)

      expect(phases.runPhase3).not.toHaveBeenCalled()
      expect(phases.runPhase5Polish).not.toHaveBeenCalled()
      expect(phases.runPhase4).toHaveBeenCalledTimes(1)
    })

    it('died in Polish: polishes the saved chronicle without writing it again', async () => {
      await bootInterrupted({
        ...base,
        ...running('phase5_polish'),
        chronicle: 'The party arrived at dusk.',
      })
      expect(continueButton()?.textContent?.trim()).toBe('Continue from the Polish step')
      await app!.user.click(continueButton()!)
      await settle(scenario)

      expect(phases.runPhase3).not.toHaveBeenCalled()
      expect(phases.runPhase5Polish).toHaveBeenCalledTimes(1)
      expect(phases.runPhase5Polish.mock.calls[0][0]).toMatchObject({
        chronicle: 'The party arrived at dusk.',
      })
      expect(phases.runPhase4).toHaveBeenCalledTimes(1)
    })
  })
})

describe('continued run and the saved library', () => {
  const finishedChronicle = {
    groundedTranscript: 'Grounded.',
    outputSelection: { ...DEFAULT_OUTPUT_SELECTION, chronicle: true, extras: true, condensed: false },
    ...running('phase4_extras'),
    chronicle: 'The party arrived at dusk.',
  }

  it('saves one new entry when the interrupted run never saved', async () => {
    await bootInterrupted(finishedChronicle)
    await app!.user.click(continueButton()!)
    await settle(scenario)
    expect(savesMade()).toEqual(['POST /api/chronicle-library'])
    expect(JSON.parse(localStorage.getItem('refinement_state')!).savedChronicleId).toBe('saved-1')
  })

  it('updates the entry it already had instead of creating a second', async () => {
    await bootInterrupted({ ...finishedChronicle, savedChronicleId: 'saved-0' })
    await app!.user.click(continueButton()!)
    await settle(scenario)
    expect(savesMade().some((s) => s.startsWith('POST'))).toBe(false)
    expect(savesMade()).toHaveLength(1)
  })

  it('saves a chronicle whose page went while its short version was being written', async () => {
    await bootInterrupted({ ...finishedChronicle, ...running('phase6_condense') })
    await settle(scenario)
    expect(savesMade()).toEqual(['POST /api/chronicle-library'])
    expect(JSON.parse(localStorage.getItem('refinement_state')!).status).toBe('done')
  })

  it('says in the Desk look that the short version is still being written, and offers no second one', async () => {
    let written = (_: object) => {}
    phases.runPhase6.mockImplementationOnce((a: { callbacks: { onEvent: (e: object) => void } }) => {
      a.callbacks.onEvent({ type: 'phase_start', phase: 'phase6_condense', totalChunks: 1 })
      return new Promise((resolve) => (written = resolve))
    })
    const outputSelection = { ...DEFAULT_OUTPUT_SELECTION, chronicle: true, extras: true, condensed: true }
    await bootInterrupted({ ...finishedChronicle, outputSelection }, {}, 'desk')
    // Home comes first there.
    const { emitSwitchTab } = await import('@/platform/lib/appEvents')
    emitSwitchTab('refinement')
    await settle(scenario)
    await app!.user.click(continueButton()!)
    await settle(scenario)
    expect(screen.getByRole('list', { name: 'Steps' }).querySelector('[aria-current]')?.textContent).toBe('Condensing the chronicle')
    expect(screen.queryByTestId('finished-chronicle')).toBeNull()
    written({ narrative: 'Short.', bulletPoints: [] })
    await settle(scenario)
    expect(screen.getByTestId('finished-chronicle')).toBeTruthy()
    expect(savesMade()[0]).toBe('POST /api/chronicle-library')
  })
})

// A reload forgets the session a run resolved. The steps asked for afterwards
// must still run where the saved settings send them.
describe('phases set to a local model, after a reload', () => {
  const local = { target: 'local', modelId: 'local-model-alpha', baseUrl: 'http://localhost:11434' } as const
  const routing = {
    'GET /api/routing': {
      body: {
        version: 3,
        lastSelectedProvider: 'gemini',
        geminiTier: 'paid',
        perPhase: { phase4: local, phase6: local },
      },
    },
  }
  const targetOf = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.map((c) => (c[0] as { phaseTarget?: unknown }).phaseTarget)

  const waiting: Partial<RefinementState> = {
    status: 'awaiting_outputs',
    groundedTranscript: 'Grounded.',
    outputSelection: { ...DEFAULT_OUTPUT_SELECTION, chronicle: true, extras: true, condensed: true },
  }

  it('runs Extras and Condense locally when picked after a reload', async () => {
    await bootInterrupted(waiting, routing)
    await app!.user.click(screen.getByRole('checkbox', { name: /condensed/i }))
    await app!.user.click(screen.getByRole('button', { name: /Run with selection/ }))
    await settle(scenario)

    expect(targetOf(phases.runPhase4)).toEqual([local])
    expect(targetOf(phases.runPhase6)).toEqual([local])
    expect(targetOf(phases.runPhase3)).toEqual([{ target: 'cloud' }])
  })

  const cloudOnly = { 'GET /api/routing': { body: { ...routing['GET /api/routing'].body, perPhase: {} } } }

  it('the picker follows a routing saved after the audit ran', async () => {
    phases.runPhase2.mockResolvedValueOnce({
      questions: [{ id: 'q1', question: 'Who is Person-Beta?' }],
      groundedTranscript: 'Grounded.',
      fixes: [],
    })
    await bootInterrupted(
      { status: 'phase2_audit', currentPhase: 'phase2_audit', groundedTranscript: 'Grounded.' },
      cloudOnly,
    )
    await app!.user.click(continueButton()!)
    await settle(scenario)

    Object.assign(scenario.routes, routing, { 'PUT /api/routing': { body: {} } })
    const { putRouting } = await import('@/features/routing')
    await putRouting(routing['GET /api/routing'].body as Parameters<typeof putRouting>[0])
    await app!.user.click(screen.getByRole('button', { name: 'Continue to chronicle' }))
    await settle(scenario)
    await app!.user.click(screen.getByRole('button', { name: /Run with selection/ }))
    await settle(scenario)

    expect(targetOf(phases.runPhase4)).toEqual([local])
  })
})

describe('starting again with server runs on', () => {
  it('files the new run under what the page says now, and starts nothing else meanwhile', async () => {
    await bootInterrupted(
      { ...running('phase3_chronicle'), groundedTranscript: 'Grounded.', ownIdentity: true, campaign: 'Campaign-Earlier', sessionNumber: 2 },
      {
        'GET /api/settings': { body: { serverRuns: true } },
        'GET /api/jobs': { body: { jobs: [] } },
      },
    )
    localStorage.setItem('campaign', JSON.stringify('Campaign-Alpha'))
    localStorage.setItem('sessionNumber', JSON.stringify(5))
    app!.unmount()
    app = await mountApp(scenario)
    const sent: unknown[] = []
    const answered = globalThis.fetch
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST' || !String(url).endsWith('/api/jobs')) return answered(url, init)
      sent.push(JSON.parse(String(init.body)))
      return new Promise<Response>(() => {})
    })
    const again = screen.getByRole<HTMLButtonElement>('button', { name: 'Start again from Phase 1' })
    expect(again.disabled).toBe(false)
    await app!.user.click(again)
    expect(sent).toMatchObject([{ campaign: 'Campaign-Alpha', sessionNumber: 5 }])
    expect(again.disabled).toBe(true)
    expect((continueButton() as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('a transcript sent over while a finished chronicle is on the page', () => {
  const next = 'PC-Beta: The next session begins.'
  const saved: Partial<RefinementState> = {
    status: 'done', groundedTranscript: 'Grounded.', chronicle: 'Kept chronicle.', savedChronicleId: 'saved-0', ownIdentity: true, campaign: 'Campaign-Alpha',
  }
  const send = async () => {
    window.dispatchEvent(new CustomEvent('sbts:load-transcript', { detail: { text: next } }))
    await settle(scenario)
  }
  const stored = () => JSON.parse(localStorage.getItem('refinement_state')!) as RefinementState
  const box = () => screen.getByLabelText<HTMLTextAreaElement>('Raw transcript')

  it("leaves the chronicle's own transcript, and is there after a reload and Start over", async () => {
    await bootInterrupted(saved)
    const own = stored().rawTranscript
    await send()
    expect(stored().rawTranscript).toBe(own)
    app!.unmount()
    app = await mountApp(scenario)
    await app.user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(box().value).toBe(next)
  })

  it('is there after a reforge took the page, in the page and in what a reload reads', async () => {
    await bootInterrupted(saved)
    await send()
    const { emitReforgeComplete } = await import('@/platform/lib/appEvents')
    emitReforgeComplete({
      campaign: 'Campaign-Alpha', sessionNumber: 1, chronicle: 'Reforged.', extras: null, condensed: null,
      groundedTranscript: '', dmQuestions: [], dmAnswers: {}, savedChronicleId: 'saved-2',
    })
    expect(stored().waitingTranscript).toBe(next)
    await settle(scenario)
    expect(stored()).toMatchObject({ chronicle: 'Reforged.', waitingTranscript: next })
    await app!.user.click(screen.getByRole('button', { name: 'Start over' }))
    expect(box().value).toBe(next)
  })
})
