/** @vitest-environment jsdom */
// A run the server finished is put on the page, and never over work the page
// still holds.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import type { FallbackRecord } from '@shared/engine/pipeline/refusalDetection'
import type { ServerSide } from '../components/RefinementTool'
import type { RefinementActions } from './useRefinementState'
import { useFinishedServerRun } from './useFinishedServerRun'
import { holdPage } from '../lib/pageHold'

const told = vi.hoisted(() => ({ message: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: told }))
const library = vi.hoisted(() => ({ getChronicle: vi.fn() }))
vi.mock('@/features/library', () => library)
vi.mock('@/features/providers', () => ({ takeUpRunSpend: vi.fn() }))

const finishedRun: RefinementState = { ...initialRefinementState, status: 'done', chronicle: 'The party marched.', savedChronicleId: 'rec-1',
  rawTranscript: 'PC-Beta marches.' }

function setup(state: RefinementState, askedFor: boolean, read = vi.fn(async () => ({ run: finishedRun, spend: null })), watched = false) {
  const actions = { hydrate: vi.fn() }
  const onPassedOver = vi.fn()
  const onTold = vi.fn()
  const server = { finished: { id: 'job-a', askedFor, watched }, read, onShowing: vi.fn(), onPassedOver } as unknown as ServerSide
  const hook = renderHook(
    (p: { state: RefinementState }) =>
      useFinishedServerRun({ state: p.state, actions: actions as unknown as RefinementActions, server, name: 'Session 1', onTold }),
    { initialProps: { state } },
  )
  return { ...hook, actions, read, onPassedOver, onTold }
}
beforeEach(() => void library.getChronicle.mockResolvedValue({ chronicle: '' }))
afterEach(() => vi.clearAllMocks())

describe('useFinishedServerRun', () => {
  it('fills an empty page', async () => {
    const { actions } = setup(initialRefinementState, false)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalledWith({ ...finishedRun, serverRunId: 'job-a' }))
  })

  it('passes on what the run said with nobody there, once it is on the page', async () => {
    const toTell = [{ notice: { type: 'quick_recap', written: false, unknownNames: [] } }]
    const { actions, onTold } = setup(initialRefinementState, false, vi.fn(async () => ({ run: finishedRun, spend: null, toTell })))
    await waitFor(() => expect(onTold).toHaveBeenCalledWith(toTell))
    expect(actions.hydrate).toHaveBeenCalled()
  })

  it('shows it as the library has it now, not as it was first written', async () => {
    library.getChronicle.mockResolvedValue({ id: 'rec-1', campaign: 'Campaign-Alpha', sessionNumber: 4, chronicle: 'The party rested.' })
    const { actions } = setup(initialRefinementState, false)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
    expect(actions.hydrate.mock.calls[0][0]).toMatchObject({ chronicle: 'The party rested.', campaign: 'Campaign-Alpha', sessionNumber: 4, ownIdentity: true })
  })

  it('offers for review only the passages that still stand as the other AI wrote them', async () => {
    const part = (replacementText: string) => ({ phase: 'phase3_chronicle', replacementText }) as unknown as FallbackRecord
    const run = { ...finishedRun, chronicle: 'One. Two.', fallbacks: [part('One.'), part('Two.'), part('A quote.')] }
    library.getChronicle.mockResolvedValue({ id: 'rec-1', campaign: 'Campaign-Alpha', sessionNumber: 4, chronicle: 'One, put right. Two.' })
    const { actions } = setup(initialRefinementState, false, vi.fn(async () => ({ run, spend: null })))
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
    // The last was never in the chronicle: it is from the quotes.
    expect(actions.hydrate.mock.calls[0][0].fallbacks).toEqual([part('Two.'), part('A quote.')])
  })

  it('goes on with the file the chronicle was last saved to, not the one the run remembers', async () => {
    library.getChronicle.mockResolvedValue({ id: 'rec-1', campaign: 'Campaign-Alpha', sessionNumber: 4, chronicle: 'The party rested.', savedFile: 'Session 4.md', savedFileMark: 'mark-2' })
    const { actions } = setup(initialRefinementState, false)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
    expect(actions.hydrate.mock.calls[0][0]).toMatchObject({ savedFile: 'Session 4.md', savedFileMark: 'mark-2' })
  })

  it('says so when the library cannot be read, and opens the run as it was when its entry was deleted', async () => {
    library.getChronicle.mockImplementation(async () => Promise.reject(new Error('GET failed: HTTP 500')))
    const { actions } = setup(initialRefinementState, false)
    await waitFor(() => expect(told.error).toHaveBeenCalled())
    expect(actions.hydrate).not.toHaveBeenCalled()
    library.getChronicle.mockImplementation(async () => Promise.reject(Object.assign(new Error('not found'), { status: 404 })))
    const gone = setup(initialRefinementState, false)
    await waitFor(() => expect(gone.actions.hydrate).toHaveBeenCalled())
  })

  it('takes the place of the transcript it was made from, left behind by a page closed right after Begin', async () => {
    const { actions } = setup({ ...initialRefinementState, rawTranscript: 'PC-Beta marches.\n' }, false)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
  })

  it('leaves any other transcript alone, and says why when the run was asked for', async () => {
    const typed = { ...initialRefinementState, rawTranscript: 'PC-Alpha speaks.' }
    const quiet = setup(typed, false)
    await waitFor(() => expect(quiet.read).toHaveBeenCalled())
    await act(async () => {})
    expect(told.message).not.toHaveBeenCalled()
    expect(quiet.onPassedOver).toHaveBeenCalled()
    const asked = setup(typed, true)
    await waitFor(() => expect(told.message).toHaveBeenCalledTimes(1))
    for (const { actions } of [quiet, asked]) expect(actions.hydrate).not.toHaveBeenCalled()
  })

  it('leaves alone what was typed while the run was being read', async () => {
    let answer = (_: { run: RefinementState; spend: null }) => {}
    const read = vi.fn(() => new Promise<{ run: RefinementState; spend: null }>((done) => (answer = done)))
    const { actions, rerender } = setup(initialRefinementState, false, read)
    rerender({ state: { ...initialRefinementState, rawTranscript: 'PC-Alpha speaks.' } })
    await act(async () => answer({ run: finishedRun, spend: null }))
    expect(actions.hydrate).not.toHaveBeenCalled()
  })

  it('takes the place of another finished chronicle only when asked, and only once the library has that one', async () => {
    const other: RefinementState = { ...finishedRun, savedChronicleId: 'rec-0' }
    expect(setup(other, false).read).not.toHaveBeenCalled()
    expect(setup({ ...other, savedChronicleId: undefined }, true).read).not.toHaveBeenCalled()
    const { actions } = setup(other, true)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
  })

  it('takes that place too for a run being watched, unless a part of the chronicle there is still missing', async () => {
    const other: RefinementState = { ...finishedRun, savedChronicleId: 'rec-0' }
    const { actions } = setup(other, false, undefined, true)
    await waitFor(() => expect(actions.hydrate).toHaveBeenCalled())
    const missing = setup({ ...other, refusals: [{ id: 'r1', repaired: false }] as RefinementState['refusals'] }, false, undefined, true)
    await act(async () => {})
    expect(missing.actions.hydrate).not.toHaveBeenCalled()
    expect(told.message).not.toHaveBeenCalled()
  })

  it('does not take the place a waiting transcript is next in', async () => {
    const { actions } = setup({ ...finishedRun, savedChronicleId: 'rec-0', waitingTranscript: 'new words' }, true)
    await waitFor(() => expect(told.message).toHaveBeenCalled())
    expect(actions.hydrate).not.toHaveBeenCalled()
  })

  it('does not take the place of a chronicle being edited or repaired, and says why', async () => {
    const other: RefinementState = { ...finishedRun, savedChronicleId: 'rec-0' }
    const release = holdPage()
    const { actions, onPassedOver } = setup(other, true)
    await act(async () => {})
    release()
    expect(actions.hydrate).not.toHaveBeenCalled()
    expect(onPassedOver).toHaveBeenCalled()
    expect(told.message).toHaveBeenCalledWith(expect.stringContaining('An edit or a repair is still open'))
  })
})
