// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import type { RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
import type { RefinementActions } from './useRefinementState'
import { useRefusalRepair } from './useRefusalRepair'
import { pageHeld } from '../lib/pageHold'

const repairRefusal = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<object> => ({ ok: false, reason: 'still refused' })))
const updateChronicle = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}))
vi.mock('@/features/library', () => ({ updateChronicle }))
vi.mock('@/features/pipeline/lib/repair', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/pipeline/lib/repair')>()),
  repairRefusal,
}))

beforeEach(() => vi.clearAllMocks())
const TARGET = { id: 'gemini-free', label: 'Gemini', provider: 'gemini', geminiTier: 'free', pays: '' } as const
const REC = { id: 'r1', phase: 'phase3_chronicle', marker: '[gap]', repaired: false } as unknown as RefusalRecord

it('repairs under the campaign and session the run goes by, not what an earlier run left in the state', async () => {
  const state = { ...initialRefinementState, campaign: 'Campaign-Earlier', sessionNumber: 7, refusals: [REC] }
  const { result } = renderHook(() =>
    useRefusalRepair({
      actions: {} as RefinementActions,
      kb: [],
      campaign: 'Campaign-Alpha',
      sessionNumber: 3,
      stateRef: { current: state },
    }),
  )
  await act(() => result.current(REC, { target: TARGET }))
  expect(repairRefusal.mock.calls[0][1]).toMatchObject({ campaign: 'Campaign-Alpha', sessionNumber: 3 })
})

/** Chronicle A, with a repair of it that ends when told to. */
function repairOfA() {
  const a: RefinementState = { ...initialRefinementState, status: 'done', chronicle: 'A begins. [gap]', savedChronicleId: 'lib-a', refusals: [REC] }
  const stateRef = { current: a }
  const actions = { completePhase3: vi.fn(), setRefusals: vi.fn() }
  let end = () => {}
  repairRefusal.mockImplementationOnce(() => new Promise((done) => (end = () => done({ ok: true, kind: 'prose', text: 'A ends.' }))))
  const { result } = renderHook(() =>
    useRefusalRepair({ actions: actions as unknown as RefinementActions, kb: [], campaign: 'Campaign-Alpha', sessionNumber: 3, stateRef }),
  )
  return { a, stateRef, actions, repair: () => result.current(REC, { target: TARGET }), end: () => end() }
}

it('repairs only its own library entry when another chronicle took the page meanwhile', async () => {
  const { stateRef, actions, repair, end } = repairOfA()
  const going = repair()
  stateRef.current = { ...initialRefinementState, status: 'done', chronicle: 'B, whole.', savedChronicleId: 'lib-b' }
  end()
  expect(await going).toEqual({ ok: true })
  expect(actions.completePhase3).not.toHaveBeenCalled()
  expect(actions.setRefusals).not.toHaveBeenCalled()
  expect(updateChronicle).toHaveBeenCalledTimes(1)
  expect(updateChronicle.mock.calls[0]).toMatchObject(['lib-a', { chronicle: expect.stringMatching(/^A begins\.\s+A ends\.$/), refusals: [{ id: 'r1', repaired: true }] }])
  // "Repair all" would go on to its next one.
  expect(await repair()).toMatchObject({ ok: false })
  expect(repairRefusal).toHaveBeenCalledTimes(1)
})

it('keeps its chronicle on the page while it runs, and an edit made meanwhile', async () => {
  const { a, stateRef, actions, repair, end } = repairOfA()
  const going = repair()
  expect(pageHeld()).toBe(true)
  stateRef.current = { ...a, chronicle: 'A begins anew. [gap]' }
  end()
  await going
  expect(pageHeld()).toBe(false)
  expect(actions.completePhase3).toHaveBeenCalledWith(expect.stringMatching(/^A begins anew\.\s+A ends\.$/))
})

it('files a corrected part as the AI wrote it, and counts the lines it seems to have left out', async () => {
  const part = { ...REC, phase: 'phase1_ground', sourceSpan: 'We open the door.\nThe barmaid winks at Karl.\nThe room is empty.' }
  const written = 'We open the door.\nThe room is empty.'
  repairRefusal.mockResolvedValueOnce({ ok: true, kind: 'prose', text: written })
  const state = { ...initialRefinementState, status: 'done' as const, groundedTranscript: part.sourceSpan, refusals: [part] }
  const actions = { completePhase1: vi.fn(), setMissingLines: vi.fn(), setRefusals: vi.fn() }
  const { result } = renderHook(() =>
    useRefusalRepair({ actions: actions as unknown as RefinementActions, kb: [], campaign: '', sessionNumber: 1, stateRef: { current: state } }),
  )
  await act(() => result.current(part, { target: TARGET }))
  expect(actions.completePhase1).toHaveBeenCalledWith(written)
  expect(actions.setMissingLines.mock.calls[0][0](2)).toBe(3)
})
