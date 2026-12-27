/** @vitest-environment jsdom */
// The auto-save keeps a finished run in the Saved Chronicles library. A
// chronicle can also be edited from Saved Chronicles, so the run's copy must
// never write its older text over that edit.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { initialRefinementState, type ExtrasOutput, type RefinementState } from '@shared/engine/pipeline/types'
import type { RefinementActions } from './useRefinementState'
import { removeEntry } from '@shared/engine/pipeline/removedEntries'
import { useChronicleAutoSave } from './useChronicleAutoSave'
import { holdPage } from '../lib/pageHold'
import { getRouting } from '@/features/routing'

const lib = vi.hoisted(() => ({
  saveChronicle: vi.fn(),
  updateChronicle: vi.fn(),
  getChronicle: vi.fn(),
  changeSavedExtras: vi.fn(),
}))
vi.mock('@/features/library', () => ({ ...lib, CHRONICLE_LIBRARY_EVENT: 'sbts:chronicle-library-changed' }))
vi.mock('@/features/routing', () => ({ getRouting: vi.fn(async () => ({ lastSelectedProvider: 'gemini' })) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

function doneState(over: Partial<RefinementState> = {}): RefinementState {
  return { ...initialRefinementState, status: 'done', chronicle: 'The party marched.', ...over }
}

function setup(initial: RefinementState) {
  const actions = { setSavedChronicleId: vi.fn(), completePhase3: vi.fn(), completePhase4: vi.fn(), setIdentity: vi.fn() } as unknown as RefinementActions
  const onDeleted = vi.fn()
  const stateRef = { current: initial }
  const hook = renderHook(
    ({ state, campaign = 'Campaign-Alpha' }: { state: RefinementState; campaign?: string }) => {
      stateRef.current = state
      return useChronicleAutoSave({ state, actions, stateRef, campaign, sessionNumber: 3, onDeleted })
    },
    { initialProps: { state: initial } as { state: RefinementState; campaign?: string } },
  )
  return { ...hook, actions, onDeleted }
}

beforeEach(() => {
  lib.saveChronicle.mockResolvedValue({ id: 'rec-1' })
  lib.updateChronicle.mockResolvedValue({ id: 'rec-1' })
})
afterEach(() => vi.clearAllMocks())

describe('useChronicleAutoSave', () => {
  it('does nothing until the run is done', () => {
    setup({ ...initialRefinementState, status: 'phase3_chronicle', chronicle: 'Half a story.' })
    expect(lib.saveChronicle).not.toHaveBeenCalled()
    expect(lib.updateChronicle).not.toHaveBeenCalled()
  })

  it('creates one library entry when a run finishes and remembers its id', async () => {
    const { actions } = setup(doneState())
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    expect(lib.saveChronicle.mock.calls[0][0]).toMatchObject({
      campaign: 'Campaign-Alpha',
      sessionNumber: 3,
      chronicle: 'The party marched.',
    })
    await waitFor(() => expect(actions.setSavedChronicleId).toHaveBeenCalledWith('rec-1'))
  })

  it('saves when it was played with the new entry only, so a later correction stands', async () => {
    const played = { playedOn: '2026-11-13', playedMinutes: 220 }
    const { unmount } = setup(doneState({ runPlayed: played, played: { playedOn: '2026-11-20' } }))
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    expect(lib.saveChronicle.mock.calls[0][0]).toMatchObject(played)
    unmount()
    setup(doneState({ runPlayed: played, savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalled())
    expect(lib.updateChronicle.mock.calls[0][1]).not.toHaveProperty('playedOn')
  })

  it('does not resend an already-saved chronicle when the page loads', async () => {
    setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalled())
    expect(lib.updateChronicle.mock.calls[0][1]).not.toHaveProperty('chronicle')
  })

  it('does not resend a chronicle the server wrote and saved, whatever was on the page before', async () => {
    const { rerender } = setup({ ...initialRefinementState })
    rerender({ state: doneState({ savedChronicleId: 'rec-1', serverRunId: 'job-a' }) })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    expect(lib.updateChronicle.mock.calls[0][1]).not.toHaveProperty('chronicle')
    expect(lib.saveChronicle).not.toHaveBeenCalled()
  })

  it('sends the chronicle when it changes in the run, and leaves it out when only extras change', async () => {
    const { rerender } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))

    rerender({ state: doneState({ savedChronicleId: 'rec-1', chronicle: 'The party marched at dawn.' }) })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(2))
    expect(lib.updateChronicle.mock.calls[1][1]).toMatchObject({ chronicle: 'The party marched at dawn.' })

    const extras = { jests: [], gore: [], quotes: [] }
    rerender({
      state: doneState({ savedChronicleId: 'rec-1', chronicle: 'The party marched at dawn.', extras }),
    })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(3))
    expect(lib.updateChronicle.mock.calls[2][1]).not.toHaveProperty('chronicle')
    expect(lib.updateChronicle.mock.calls[2][1]).toMatchObject({ extras })
  })

  it('renames the entry when the run is filed under another name, even while it is first being saved', async () => {
    let answer = (_: { id: string }) => {}
    lib.saveChronicle.mockReturnValueOnce(new Promise((r) => { answer = r }))
    const { rerender, actions } = setup(doneState())
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    rerender({ state: doneState(), campaign: 'Campaign-Beta' })
    vi.mocked(actions.setSavedChronicleId).mockImplementation((id) =>
      rerender({ state: doneState({ savedChronicleId: id }), campaign: 'Campaign-Beta' }))
    await act(async () => answer({ id: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    expect(lib.updateChronicle.mock.calls[0]).toMatchObject(['rec-1', { campaign: 'Campaign-Beta', sessionNumber: 3 }])
    expect(lib.saveChronicle).toHaveBeenCalledTimes(1)

    // Only a change of name is sent, not the name with every save.
    rerender({ state: doneState({ savedChronicleId: 'rec-1', extras: { jests: [], gore: [], quotes: [] } }), campaign: 'Campaign-Beta' })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(2))
    expect(lib.updateChronicle.mock.calls[1][1]).not.toHaveProperty('campaign')
  })

  it('keeps one entry when the chronicle is edited while it is first being saved', async () => {
    let answer = (_: { id: string }) => {}
    lib.saveChronicle.mockReturnValueOnce(new Promise((r) => { answer = r }))
    const { rerender, actions } = setup(doneState())
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    const edited = { chronicle: 'The party marched at dawn.' }
    rerender({ state: doneState(edited) })
    vi.mocked(actions.setSavedChronicleId).mockImplementation((id) =>
      rerender({ state: doneState({ ...edited, savedChronicleId: id }) }))
    await act(async () => answer({ id: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    expect(lib.updateChronicle.mock.calls[0]).toMatchObject(['rec-1', edited])
    expect(lib.saveChronicle).toHaveBeenCalledTimes(1)
  })

  it('does not hand a late answer to the run that has taken the page', async () => {
    let answer = (_: { id: string }) => {}
    lib.saveChronicle.mockReturnValueOnce(new Promise((r) => { answer = r }))
    const { rerender, actions } = setup(doneState())
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    rerender({ state: { ...initialRefinementState, status: 'phase1_ground' } })
    await act(async () => answer({ id: 'rec-1' }))
    expect(actions.setSavedChronicleId).not.toHaveBeenCalled()
  })

  it('saves the finished run\'s own outputs when another run takes the page before the save goes out', async () => {
    let answer = (_: Awaited<ReturnType<typeof getRouting>>) => {}
    vi.mocked(getRouting).mockReturnValueOnce(new Promise((r) => { answer = r }))
    const outputs = { extras: { jests: [], gore: [], quotes: [] }, groundedTranscript: 'PC-Alpha: Onward.' }
    const { rerender } = setup(doneState(outputs))
    rerender({ state: { ...initialRefinementState, status: 'phase1_ground' } })
    await act(async () => answer({ lastSelectedProvider: 'gemini' } as Awaited<ReturnType<typeof getRouting>>))
    await waitFor(() => expect(lib.saveChronicle).toHaveBeenCalledTimes(1))
    expect(lib.saveChronicle.mock.calls[0][0]).toMatchObject({ chronicle: 'The party marched.', ...outputs })
  })

  it('takes an edit made in Saved Chronicles into the run', async () => {
    const { actions } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))

    lib.getChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'Edited in the library.' })
    act(() => {
      window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed'))
    })
    await waitFor(() => expect(actions.completePhase3).toHaveBeenCalledWith('Edited in the library.'))
    expect(lib.getChronicle).toHaveBeenCalledWith('rec-1')
  })

  it('takes in a quote removed in the library, but not over a newer change of its own', async () => {
    const [before, after] = [['No.', 'Never.'], ['Never.']].map((lines) => ({ quotes: lines.map((line) => ({ speaker: 'PC-Beta', line, kind: 'funny' as const })), jests: [], gore: [] }))
    const { actions, rerender } = setup(doneState({ savedChronicleId: 'rec-1', extras: before }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    lib.getChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'The party marched.', extras: after })
    const changed = () => act(async () => void window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed')))
    await changed()
    expect(actions.completePhase4).toHaveBeenCalledExactlyOnceWith(after)
    lib.updateChronicle.mockReturnValue(new Promise(() => {}))
    rerender({ state: doneState({ savedChronicleId: 'rec-1', extras: { ...before, jests: ['A new one.'] } }) })
    await changed()
    expect(actions.completePhase4).toHaveBeenCalledTimes(1)
  })

  it('removes an entry from the saved copy, which another page may have changed, and keeps what only this page has', async () => {
    const own = { quotes: [], jests: ['A hat.', 'A goose.'], gore: ['A turnip.'] }
    const first = (e: ExtrasOutput) => removeEntry(e, 'jests', 0, '2027-01-02')
    const { actions, result, rerender } = setup(doneState({ savedChronicleId: 'rec-1', extras: own }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    const elsewhere = first(removeEntry(own, 'gore', 0, '2027-01-01'))
    lib.changeSavedExtras.mockResolvedValue({ id: 'rec-1', extras: elsewhere })
    expect(await result.current.changeExtras(first)).toBe(true)
    expect(lib.changeSavedExtras).toHaveBeenCalledExactlyOnceWith('rec-1', first)
    expect(actions.completePhase4).toHaveBeenLastCalledWith(elsewhere)

    // A repair that ends while the library is asked.
    rerender({ state: doneState({ savedChronicleId: 'rec-1', extras: elsewhere }) })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(2))
    const repaired = { ...elsewhere, jests: ['A goose.', 'A mill.'] }
    lib.updateChronicle.mockReturnValue(new Promise(() => {}))
    lib.changeSavedExtras.mockImplementation(async () => {
      rerender({ state: doneState({ savedChronicleId: 'rec-1', extras: repaired }) })
      return { id: 'rec-1', extras: first(elsewhere) }
    })
    expect(await result.current.changeExtras(first)).toBe(true)
    expect(actions.completePhase4).toHaveBeenLastCalledWith(first(repaired))
    // Now this page has something newer that is still to be saved.
    expect(await result.current.changeExtras(first)).toBe(true)
    expect(lib.changeSavedExtras).toHaveBeenCalledTimes(2)
  })

  it('keeps lists the library never got, also after a reload', async () => {
    const own = { quotes: [], jests: ['A hat.', 'A goose.'], gore: [] }
    const first = (e: ExtrasOutput) => removeEntry(e, 'jests', 0, '2027-01-02')
    const { actions, result } = setup(doneState({ savedChronicleId: 'rec-1', extras: own }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    for (const extras of [undefined, { ...own, jests: ['A hat.'] }]) {
      lib.changeSavedExtras.mockResolvedValue({ id: 'rec-1', extras })
      expect(await result.current.changeExtras(first)).toBe(true)
      expect(actions.completePhase4).toHaveBeenLastCalledWith(first(own))
    }
  })

  it('takes in what another tab removed when it opens or is gone back to, and leaves the text and newer lists alone', async () => {
    const extras = { quotes: [], jests: ['A hat.', 'A goose.'], gore: [] }
    const less = removeEntry(extras, 'jests', 0, '2027-01-01')
    lib.updateChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'Other text.', extras: less })
    const { actions, rerender } = setup(doneState({ savedChronicleId: 'rec-1', extras }))
    await waitFor(() => expect(actions.completePhase4).toHaveBeenCalledExactlyOnceWith(less))
    rerender({ state: doneState({ savedChronicleId: 'rec-1', extras: less }) })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(2))
    expect(lib.updateChronicle.mock.calls[1][1]).toEqual({})
    const back = () => act(async () => void window.dispatchEvent(new Event('focus')))
    lib.getChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'Other text.', extras: { ...extras, jests: ['A hat.'] } })
    await back()
    expect(actions.completePhase4).toHaveBeenCalledTimes(1)
    const least = removeEntry(less, 'jests', 0, '2027-01-02')
    lib.getChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'Other text.', extras: least })
    await back()
    expect(actions.completePhase4).toHaveBeenLastCalledWith(least)
    expect(actions.completePhase3).not.toHaveBeenCalled()
  })

  it('goes along when the session is moved to another campaign, while it is on screen or while it was not', async () => {
    const moved = { id: 'rec-1', chronicle: 'The party marched.', campaign: 'Campaign-Beta', sessionNumber: 3 }
    const { actions, rerender } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    lib.getChronicle.mockResolvedValue(moved)
    act(() => {
      window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed'))
    })
    await waitFor(() => expect(actions.setIdentity).toHaveBeenCalledWith({ campaign: 'Campaign-Beta', sessionNumber: 3 }))
    // Its name here is not sent back as if the user had changed it.
    rerender({ state: doneState({ savedChronicleId: 'rec-1' }), campaign: 'Campaign-Beta' })
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(2))
    expect(lib.updateChronicle.mock.calls[1][1]).not.toHaveProperty('campaign')

    lib.updateChronicle.mockResolvedValue(moved)
    const later = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(later.actions.setIdentity).toHaveBeenCalledWith({ campaign: 'Campaign-Beta', sessionNumber: 3 }))
  })

  it('keeps the name as typed when only its spelling differs in the library', async () => {
    lib.updateChronicle.mockResolvedValue({ id: 'rec-1', campaign: 'CAMPAIGN-ALPHA', sessionNumber: 3 })
    const { actions } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))
    expect(actions.setIdentity).not.toHaveBeenCalled()
  })

  it('lets the page go when its session is deleted, but not while an edit is open on it or for another session', async () => {
    const { onDeleted } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalled())
    const remove = (deleted: string) =>
      act(async () => void window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed', { detail: { deleted } })))
    await remove('rec-2')
    const release = holdPage()
    await remove('rec-1')
    expect(onDeleted).not.toHaveBeenCalled()
    release()
    await remove('rec-1')
    expect(onDeleted.mock.calls).toEqual([['rec-1']])
  })

  it('ignores library changes that match the run or belong to another entry', async () => {
    const { actions } = setup(doneState({ savedChronicleId: 'rec-1' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledTimes(1))

    lib.getChronicle.mockResolvedValue({ id: 'rec-1', chronicle: 'The party marched.' })
    act(() => {
      window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed'))
    })
    await waitFor(() => expect(lib.getChronicle).toHaveBeenCalledTimes(1))
    expect(actions.completePhase3).not.toHaveBeenCalled()
  })
})
