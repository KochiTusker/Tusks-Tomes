/** @vitest-environment jsdom */
// Begin with server runs on: one run a press, and the form is cleared only of
// what was handed over.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { DEFAULT_OUTPUT_SELECTION, initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import type { ServerSide } from '../components/RefinementTool'
import type { RefinementActions } from './useRefinementState'
import { useStartOnServer } from './useStartOnServer'

vi.mock('@/features/providers', () => ({ estimateCalibration: () => ({ factor: 1.5 }) }))
vi.mock('../lib/refinementRun', () => ({ reportSessionWarnings: vi.fn() }))
afterEach(() => vi.clearAllMocks())

const typed: RefinementState = { ...initialRefinementState, rawTranscript: 'PC-Alpha speaks.' }

function setup() {
  const reset = vi.fn()
  let settle = { done: () => {}, fail: (_: Error) => {} }
  const start = vi.fn(() => new Promise<void>((done, fail) => (settle = { done, fail })))
  const hook = renderHook(
    ({ state }: { state: RefinementState }) =>
      useStartOnServer({
        state,
        actions: { clearPage: reset } as unknown as RefinementActions,
        server: { start } as unknown as ServerSide,
        session: null,
        outputs: DEFAULT_OUTPUT_SELECTION,
        campaign: 'Campaign-Alpha',
        sessionNumber: 4,
      }),
    { initialProps: { state: typed } },
  )
  return { hook, reset, start, settle: () => settle }
}

describe('useStartOnServer', () => {
  it('hands the session over once however often it is pressed, then clears the form', async () => {
    const { hook, reset, start, settle } = setup()
    act(() => {
      void hook.result.current!.begin()
      void hook.result.current!.begin()
    })
    expect(start).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ transcript: 'PC-Alpha speaks.', sessionNumber: 4, estimateFactor: 1.5 }))
    expect(hook.result.current!.cannotBegin).toBe(true)
    await act(async () => settle().done())
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('leaves alone another session put in the box meanwhile', async () => {
    const { hook, reset, settle } = setup()
    act(() => void hook.result.current!.begin())
    hook.rerender({ state: { ...typed, rawTranscript: 'PC-Beta speaks.' } })
    await act(async () => settle().done())
    expect(reset).not.toHaveBeenCalled()
  })

  it('keeps the form and says why when refused', async () => {
    const { hook, reset, settle } = setup()
    act(() => void hook.result.current!.begin())
    await act(async () => settle().fail(new Error('Add your OpenRouter API key.')))
    expect(hook.result.current!.problem).toBe('Add your OpenRouter API key.')
    expect(reset).not.toHaveBeenCalled()
  })
})
