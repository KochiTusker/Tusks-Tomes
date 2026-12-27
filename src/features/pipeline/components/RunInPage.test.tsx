/** @vitest-environment jsdom */
// The Desk look's cards for a chronicle this page writes itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { DMQuestion } from '@shared/engine/pipeline/types'
import { CHECKPOINT_SCHEMA_VERSION } from '@shared/engine/pipeline/runCheckpoint'
import { stepsOf } from '../lib/steps'
import { OutputPicker } from './OutputPicker'
import { ResumeRunBanner } from './ResumeRunBanner'
import { RunAsks, RunAtWork, RunStopped } from './RunInPage'
import { RunSpendCard } from './RunSpendCard'

const steps = (at: Parameters<typeof stepsOf>[0]['at'], over: Partial<Parameters<typeof stepsOf>[0]> = {}) =>
  stepsOf({ at, ...over }).map((s) => `${s.name}: ${s.state}`)
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the steps', () => {
  const outputs = { chronicle: true, extras: true, condensed: true, condensePercentage: 20 }

  it('leave what is written open until it is chosen', () => {
    expect(steps('phase2_audit')).toEqual([
      'Grounding names in your lore: done',
      'Checking for questions: now',
      'Your answers: to-come',
      'Writing what you choose: to-come',
    ])
  })

  it('are past the choice once something is written, though what was chosen is not known', () => {
    expect(steps('phase3_chronicle').slice(2)).toEqual(['Your answers: done', 'Writing the chronicle: now'])
  })

  it('come in the order a run takes them, with no step nobody asked for', () => {
    expect(steps('phase4_extras', { outputs, polishes: true }).slice(3)).toEqual([
      'Writing the chronicle: done',
      'Polishing the chronicle: done',
      'Collecting quotes and moments: now',
      'Condensing the chronicle: to-come',
    ])
    expect(steps('phase4_extras', { outputs: { ...outputs, chronicle: false, condensePercentage: 0 } }).slice(3)).toEqual([
      'Collecting quotes and moments: now',
    ])
  })

  it('are all to come before the first, and always hold the one it is in', () => {
    expect(steps(null).every((s) => s.endsWith('to-come'))).toBe(true)
    expect(steps('phase5_polish', { outputs })).toContain('Polishing the chronicle: now')
    expect(steps('saving', { outputs }).slice(3)).toEqual([
      'Writing the chronicle: done',
      'Collecting quotes and moments: done',
      'Condensing the chronicle: done',
      'Saving it to your library: now',
    ])
  })
})

describe('at work', () => {
  const run = {
    name: 'Campaign-Alpha, session 4',
    phase: 'phase3_chronicle' as const,
    steps: stepsOf({ at: 'phase3_chronicle' }),
    done: 2,
    total: 8,
    coolingMs: 0,
    latest: '',
    retry: null,
    shortened: null,
    session: null,
  }

  it('says the part, and that the tab must stay open', () => {
    render(<RunAtWork {...run} />)
    expect(screen.getByRole('status').textContent).toBe('Writing the chronicle, part 3 of 8')
    expect(screen.getByText(/Keep this tab open/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('stops, saves what there is, and shows the latest words', () => {
    const onStop = vi.fn()
    const onSaveSoFar = vi.fn()
    render(<RunAtWork {...run} latest="The gate opened. [table laughed]" onStop={onStop} onSaveSoFar={onSaveSoFar} />)
    press('Stop')
    press('Save what there is so far')
    expect(onStop).toHaveBeenCalledOnce()
    expect(onSaveSoFar).toHaveBeenCalledOnce()
    expect(screen.getByText('The gate opened.')).toBeTruthy()
  })

  it('says why it waits: its own pace, or an AI that did not answer', () => {
    const { rerender } = render(<RunAtWork {...run} coolingMs={4200} />)
    expect(screen.getByText(/Waiting 5 seconds before the next request/)).toBeTruthy()
    rerender(
      <RunAtWork {...run} coolingMs={4200} retry={{ phase: 'phase3_chronicle', attempt: 2, maxAttempts: 4, resumeAt: Date.now() + 9000 }} />,
    )
    expect(screen.getByText(/didn't answer.*try 2 of 4/)).toBeTruthy()
    expect(screen.queryByText(/before the next request/)).toBeNull()
  })

  it('says so when test mode cut the transcript', () => {
    render(<RunAtWork {...run} shortened={{ originalChars: 90_000, outputChars: 5_000 }} />)
    expect(screen.getByText(/only the first 5,000 of 90,000 characters/)).toBeTruthy()
  })
})

describe('the questions', () => {
  const questions = [{ id: 'q1', question: 'Who opened the gate?' }] as DMQuestion[]
  const asks = (over: object = {}) => {
    const p = { name: 'Session 4', questions, kept: {}, onDraft: vi.fn(), onGoOn: vi.fn(), ...over }
    render(<RunAsks {...p} />)
    return p
  }

  it('keep what is typed when a box is left, and send it', () => {
    const { onDraft, onGoOn } = asks()
    const box = screen.getByLabelText(/Who opened the gate/)
    fireEvent.change(box, { target: { value: 'PC-Alpha did' } })
    fireEvent.blur(box)
    expect(onDraft).toHaveBeenCalledWith({ q1: 'PC-Alpha did' })
    press('Continue to chronicle')
    expect(onGoOn).toHaveBeenCalledWith({ q1: 'PC-Alpha did' })
  })

  it('open with what was typed before, and Skip all sends none of it', () => {
    const { onGoOn } = asks({ kept: { q1: 'PC-Beta did' } })
    expect(screen.getByLabelText<HTMLTextAreaElement>(/Who opened/).value).toBe('PC-Beta did')
    press('Skip all')
    expect(onGoOn).toHaveBeenCalledWith({})
  })

  it('tell what the session answered without asking it, and send a correction', () => {
    const settled = { id: 'settled-2', question: 'Who holds the key?', settled: { answer: 'PC-Beta', line: '[PC-Beta] I take the key.' } }
    const { onGoOn } = asks({ questions: [...questions, settled] })
    expect(screen.getByText('1 question for the DM')).toBeTruthy()
    fireEvent.click(screen.getByText('Tomes found the answer to one more question in the session'))
    expect(screen.getByText("Tomes' answer: PC-Beta")).toBeTruthy()
    expect(screen.getByText('"[PC-Beta] I take the key."')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Who holds the key?'), { target: { value: 'PC-Alpha' } })
    press('Continue to chronicle')
    expect(onGoOn).toHaveBeenCalledWith({ 'settled-2': 'PC-Alpha' })
  })

  it('still tell it when nothing is left to ask', () => {
    asks({ questions: [{ id: 'settled-1', question: 'Who holds the key?', settled: { answer: 'PC-Beta', line: 'I take it.' } }] })
    expect(screen.getByText('Nothing to ask you')).toBeTruthy()
    expect(screen.getByText(/found the answer to one more question/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Skip all' })).toBeNull()
  })

  it('only go on when there are none', () => {
    const { onGoOn } = asks({ questions: [] })
    expect(screen.queryByRole('button', { name: 'Skip all' })).toBeNull()
    press('Continue to chronicle')
    expect(onGoOn).toHaveBeenCalled()
  })
})

it('picks what to write, with a guess at the requests, and nothing starts with nothing ticked', () => {
  const onConfirm = vi.fn()
  const onBack = vi.fn()
  render(
    <OutputPicker transcript=""
      initial={{ chronicle: true, extras: true, condensed: true, condensePercentage: 0 }}
      onConfirm={onConfirm}
      onBack={onBack}
      estimatedChunks={3}
    />,
  )
  expect(screen.getByText('That is about 6 requests to your AI.')).toBeTruthy()
  press('Start writing')
  expect(onConfirm).toHaveBeenCalledWith({ chronicle: true, extras: true, condensed: false, condensePercentage: 0, quickRecap: false }, '')
  fireEvent.click(screen.getByLabelText('Generate chronicle'))
  fireEvent.click(screen.getByLabelText('Generate extras'))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start writing' }).disabled).toBe(true)
  expect(screen.getByText('Tick at least one thing to go on.')).toBeTruthy()
  press('Back to the questions')
  expect(onBack).toHaveBeenCalled()
})

describe('stopped', () => {
  const stopped = (over: object = {}) => {
    const p = { name: 'Session 4', error: 'The key was refused.', interrupted: false, carryOn: null, busy: false, whoWrites: null, settled: true, onAgain: vi.fn(), onClear: vi.fn(), ...over }
    render(<RunStopped {...p} />)
    return p
  }

  it('carries on, starts again or clears the page', () => {
    const go = vi.fn()
    const p = stopped({ interrupted: true, carryOn: { from: 'the Extras step', go } })
    press('Continue from the Extras step')
    press('Start it again from the beginning')
    press('Clear this page')
    expect([go, p.onAgain, p.onClear].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
    expect(screen.queryByText('The key was refused.')).toBeNull()
  })

  it('says what went wrong, and copies the whole of a long message', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const error = `Refused. ${'x'.repeat(500)}`
    stopped({ error })
    expect(screen.getByText('The whole message')).toBeTruthy()
    press('Copy the message')
    expect(writeText).toHaveBeenCalledWith(error)
  })
})

it('lists what was paused earlier, and does not carry on one an older Tomes saved', async () => {
  const run = (runId: string, over: object = {}) => ({
    runId,
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    campaign: 'Campaign-Alpha',
    sessionNumber: 4,
    pausedAt: new Date().toISOString(),
    pausedReason: 'quota',
    progress: { phase: 3, chunkIndex: 2, totalChunks: 8 },
    ...over,
  })
  vi.stubGlobal('fetch', async () => Response.json({ runs: [run('a'), run('b', { schemaVersion: 0, sessionNumber: 5 })] }))
  const onResume = vi.fn()
  render(<ResumeRunBanner onResume={onResume} />)
  const [first, old] = await screen.findAllByRole('listitem')
  expect(first.textContent).toContain('Campaign-Alpha, session 4Writing the chronicle, part 3 of 8. Paused just now, when your allowance was used up.')
  fireEvent.click(within(first).getByRole('button', { name: 'Resume' }))
  expect(onResume).toHaveBeenCalledWith('a')
  expect(within(old).getByRole<HTMLButtonElement>('button', { name: 'Resume' }).disabled).toBe(true)
  await waitFor(() => expect(within(old).getByText(/older version of Tomes/)).toBeTruthy())
})

describe('what it used', () => {
  const line = (over: object = {}) => ({
    provider: 'openrouter',
    model: 'some/model',
    basis: 'billed',
    calls: 3,
    inputTokens: 120_000,
    cachedInputTokens: 0,
    outputTokens: 9_000,
    thinkingTokens: 0,
    dollars: 0.42,
    ...over,
  })
  const show = (run: object) => {
    localStorage.setItem('run_spend', JSON.stringify({ current: { id: 'r1', startedAt: '2026-12-15T00:00:00Z', estimateUsd: null, ...run }, history: [] }))
    const { container } = render(<RunSpendCard />)
    return container.textContent
  }

  it('is nothing before the first request', () => {
    expect(render(<RunSpendCard />).container.innerHTML).toBe('')
  })

  it('adds up the money, time and tokens', () => {
    const said = show({
      estimateUsd: 2.5,
      lines: [line(), line({ provider: 'gemini', model: 'some-gemini', basis: 'computed', dollars: 1.08, cachedInputTokens: 60_000 })],
      phases: [
        { phase: 'grounding', calls: 2, inputTokens: 1000, cachedInputTokens: 0, outputTokens: 30_000, thinkingTokens: 0, ms: 95_000, dollars: 0 },
        { phase: 'chronicle', calls: 4, inputTokens: 1000, cachedInputTokens: 0, outputTokens: 30_000, thinkingTokens: 0, ms: 5_000, dollars: 0 },
      ],
    })
    expect(said).toContain('Cost$1.50AI working time1m 40sRequests6Tokens read240k (60k reused)Tokens written18k')
    expect(said).toContain('The estimate was $2.50')
    expect(screen.getByTestId('run-spend-phases').querySelectorAll('li')).toHaveLength(2)
  })

  it('says why nothing was charged, never $0', () => {
    const said = show({
      lines: [line({ provider: 'claudeCode', basis: 'subscription', dollars: 0 }), line({ provider: 'gemini', basis: 'free-tier', dollars: 0 })],
    })
    expect(said).toContain('CostNothing charged')
    expect(said).toContain('It was included in your subscription, and on the Gemini free tier.')
    expect(said).not.toContain('$')
  })
})
