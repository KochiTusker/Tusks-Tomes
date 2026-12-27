// @vitest-environment jsdom
// What the page does with something added to a finished chronicle: it asks the
// server, and takes what is written from the library entry, whoever was there
// to see it done. Placeholder tokens only.
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { JobDetail, JobSummary } from '@shared/contracts/jobs'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import type { ServerSide } from '../components/RefinementTool'
import { useFollowUpPhases } from './useFollowUpPhases'
import type { RefinementActions } from './useRefinementState'

const library = vi.hoisted(() => ({ getChronicle: vi.fn(), emitChronicleLibraryChanged: vi.fn() }))
vi.mock('@/features/library', () => ({ ...library, sessionName: (j: { sessionNumber: number }) => `Session ${j.sessionNumber}` }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const extras = { jests: ['A jest.'], gore: [], quotes: [] }
const job = (over: Partial<JobSummary> = {}) =>
  ({ id: 'j1', kind: 'extras', chronicleId: 'c1', state: 'running', held: false, sessionNumber: 4, ...over }) as JobSummary

const actions = { completePhase4: vi.fn(), completePhase6: vi.fn(), setRefusals: vi.fn(), setFallbacks: vi.fn() }
const onTold = vi.fn()
const saveNow = vi.fn()
const asked = {
  startFollowUp: vi.fn(async () => {}),
  read: vi.fn(async () => ({ run: {}, toTell: [] }) as unknown as JobDetail),
  forget: vi.fn(async () => {}),
}

beforeEach(() => {
  vi.clearAllMocks()
  library.getChronicle.mockResolvedValue({ id: 'c1', extras })
})

function mount(followUps: JobSummary[] = [], over: Partial<RefinementState> = {}) {
  const state = { ...initialRefinementState, status: 'done', chronicle: 'A tale.', savedChronicleId: 'c1', ...over } as RefinementState
  const props = (jobs: JobSummary[]) => ({ server: { ...asked, followUps: jobs } as unknown as ServerSide })
  const view = renderHook(
    ({ server }) =>
      useFollowUpPhases({ state, stateRef: { current: state }, actions: actions as unknown as RefinementActions, server, saveNow, onTold }),
    { initialProps: props(followUps) },
  )
  return { ...view, now: (jobs: JobSummary[]) => view.rerender(props(jobs)) }
}

it('asks the server for this chronicle, at the length on its slider', async () => {
  const { result } = mount([], { funnyMoments: 'The fall.' })
  await act(async () => result.current.runCondense())
  expect(asked.startFollowUp).toHaveBeenCalledWith({ kind: 'condensed', chronicleId: 'c1', condensePercentage: 20, funnyMoments: 'The fall.' })
})

it('says why when it cannot be asked for', async () => {
  asked.startFollowUp.mockRejectedValueOnce(new Error('Add your OpenRouter API key.'))
  const { result } = mount()
  await act(async () => result.current.runExtrasOnly())
  expect(toast.error).toHaveBeenCalledWith('Add your OpenRouter API key.')
  expect(result.current.generatingExtras).toBe(false)
})

it('asks for nothing on a chronicle the library does not have, and has it saved', async () => {
  const { result } = mount([], { savedChronicleId: undefined })
  await act(async () => result.current.runExtrasOnly())
  expect(asked.startFollowUp).not.toHaveBeenCalled()
  expect(saveNow).toHaveBeenCalledTimes(1)
  expect(toast.error).toHaveBeenCalled()
})

it('shows one under way for this chronicle only, and not one that is paused', () => {
  const { result, now } = mount([job()])
  expect(result.current.generatingExtras).toBe(true)
  now([job({ chronicleId: 'c2' })])
  expect(result.current.generatingExtras).toBe(false)
  now([job({ state: 'paused' })])
  expect(result.current.generatingExtras).toBe(false)
  now([job({ kind: 'quickRecap' })])
  expect(result.current.condensing).toBe('quickRecap')
})

it('takes what was written with no page open, says so once, and clears the job away', async () => {
  const { now } = mount([job({ state: 'done' })])
  await waitFor(() => expect(asked.forget).toHaveBeenCalledWith('j1'))
  expect(actions.completePhase4).toHaveBeenCalledWith(extras)
  now([job({ state: 'done' })])
  now([])
  await act(async () => {})
  expect(toast.success).toHaveBeenCalledTimes(1)
  expect(actions.completePhase4).toHaveBeenCalledTimes(1)
})

it('leaves the chronicle on the page alone when another one was added to', async () => {
  mount([job({ state: 'done', chronicleId: 'c2', sessionNumber: 9 })])
  await waitFor(() => expect(asked.forget).toHaveBeenCalled())
  expect(actions.completePhase4).not.toHaveBeenCalled()
  expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Session 9: .*library/))
})

it('takes it up too when another tab saw it finish and cleared it away', async () => {
  const { now } = mount([job()])
  now([])
  await waitFor(() => expect(actions.completePhase4).toHaveBeenCalledWith(extras))
  expect(asked.forget).not.toHaveBeenCalled()
})

it('takes it up when another tab clears it away between the list and the reading', async () => {
  asked.read.mockRejectedValueOnce(new Error('There is no such run.'))
  mount([job({ state: 'done' })])
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  expect(actions.completePhase4).toHaveBeenCalledWith(extras)
  expect(toast.error).not.toHaveBeenCalled()
})
