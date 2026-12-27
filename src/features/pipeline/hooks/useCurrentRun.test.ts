/** @vitest-environment jsdom */
// What Home is told about the chronicle in hand, and a new transcript taking
// the place of a finished one.
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { LS_CAMPAIGN, LS_REFINEMENT, LS_SESSION } from '@/features/providers'
import type { Played } from '@shared/contracts/playedSession'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import { useCurrentRun } from './useCurrentRun'
import { useMakeWay } from './useMakeWay'
import { holdPage } from '../lib/pageHold'
import { useRefinementState } from './useRefinementState'

vi.mock('@/platform/lib/look', async (load) => ({ ...(await load<object>()), DESK: true }))

const FINISHED: Partial<RefinementState> = { status: 'done', rawTranscript: 'old words', chronicle: 'The tale.', savedChronicleId: 'c1' }
const refusal = (repaired: boolean) => ({ repaired }) as unknown as NonNullable<RefinementState['refusals']>[number]

function put(state: Partial<RefinementState>, page = { campaign: 'Place-Alpha', sessionNumber: 5 }) {
  localStorage.setItem(LS_REFINEMENT, JSON.stringify({ ...initialRefinementState, ...state }))
  localStorage.setItem(LS_CAMPAIGN, JSON.stringify(page.campaign))
  localStorage.setItem(LS_SESSION, JSON.stringify(page.sessionNumber))
}
const stored = () => JSON.parse(localStorage.getItem(LS_REFINEMENT)!) as RefinementState
const pageNumber = () => JSON.parse(localStorage.getItem(LS_SESSION)!) as number

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('useCurrentRun', () => {
  it.each<[string, Partial<RefinementState>, number]>([
    ['a run of the session in the boxes', {}, 6],
    ['one that was paused and carried on', { ownIdentity: true, campaign: 'Place-Alpha', sessionNumber: 5 }, 6],
    ['an older session', { ownIdentity: true, campaign: 'Place-Alpha', sessionNumber: 2 }, 5],
    ['another campaign', { ownIdentity: true, campaign: 'Place-Beta', sessionNumber: 5 }, 5],
  ])('moves the session number on after %s only when it was the one in the boxes', (_name, more, after) => {
    put({ ...FINISHED, ...more })
    const { result } = renderHook(() => useCurrentRun())
    act(() => result.current.startNext!())
    expect(result.current.stage).toBe('empty')
    expect(pageNumber()).toBe(after)
  })

  it('keeps the finished chronicle while part of it can still be repaired', () => {
    put({ ...FINISHED, refusals: [refusal(false)] })
    expect(renderHook(() => useCurrentRun()).result.current.startNext).toBeNull()
    put({ ...FINISHED, refusals: [refusal(true)] })
    expect(renderHook(() => useCurrentRun()).result.current.startNext).not.toBeNull()
  })

  it('keeps the finished chronicle while an edit is open on it', () => {
    put(FINISHED)
    const { result } = renderHook(() => useCurrentRun())
    let release = () => {}
    act(() => void (release = holdPage()))
    expect(result.current.startNext).toBeNull()
    act(() => release())
    expect(result.current.startNext).not.toBeNull()
  })

  it('files a run the server wrote without a campaign under its own number, not the next one in the boxes', () => {
    put({ ...FINISHED, serverRunId: 'job-a', ownIdentity: false, campaign: '', sessionNumber: 4 })
    expect(renderHook(() => useCurrentRun()).result.current).toMatchObject({ campaign: 'Place-Alpha', sessionNumber: 4 })
  })

  it('calls a chronicle done while its short version is made', () => {
    put({ ...FINISHED, status: 'phase6_condense' })
    const { result } = renderHook(() => useCurrentRun())
    expect(result.current).toMatchObject({ stage: 'done', startNext: null })
  })

  it('calls it writing while the run itself is still on that step', () => {
    put({ ...FINISHED, status: 'phase6_condense', currentPhase: 'phase6_condense', savedChronicleId: undefined })
    expect(renderHook(() => useCurrentRun()).result.current.stage).toBe('writing')
  })

  it('names the saved chronicle only when a step after it stopped', () => {
    put({ ...FINISHED, status: 'error', currentPhase: 'phase4_extras' })
    expect(renderHook(() => useCurrentRun()).result.current).toMatchObject({ stage: 'stopped', savedId: 'c1' })
    put({ ...FINISHED, status: 'error', currentPhase: 'phase1_ground' })
    expect(renderHook(() => useCurrentRun()).result.current.savedId).toBeNull()
  })
})

describe('useMakeWay', () => {
  /** The page that writes the chronicle, which loads the transcript itself. */
  function useWriter() {
    const { state, actions } = useRefinementState()
    useEffect(() => {
      const onLoad = (e: Event) => {
        const { text, played } = (e as CustomEvent<{ text: string; played?: Played }>).detail
        actions.loadTranscript(text, played)
      }
      window.addEventListener('sbts:load-transcript', onLoad)
      return () => window.removeEventListener('sbts:load-transcript', onLoad)
    }, [actions])
    useMakeWay(state, actions)
    return { state, actions }
  }
  function mount(state: Partial<RefinementState>) {
    put(state)
    return renderHook(() => useWriter()).result
  }
  const send = (text: string, played?: Played) =>
    act(() => void window.dispatchEvent(new CustomEvent('sbts:load-transcript', { detail: { text, played } })))

  it('clears a saved chronicle for the transcript sent over', () => {
    const writer = mount(FINISHED)
    send('new words')
    for (const state of [writer.current.state, stored()])
      expect(state).toMatchObject({ status: 'idle', rawTranscript: 'new words', chronicle: '' })
    expect(writer.current.state.savedChronicleId).toBeUndefined()
  })

  it.each(['phase3_chronicle', 'awaiting_dm', 'error'] as const)('keeps the transcript sent over during a run (%s) until the user moves on', (status) => {
    const writer = mount({ status, rawTranscript: 'old words', groundedTranscript: 'old words.' })
    send('new words', { playedOn: '2026-11-20' })
    expect(writer.current.state).toMatchObject({ status, rawTranscript: 'old words', waitingTranscript: 'new words' })
    act(() => writer.current.actions.completePhase3('The tale.'))
    act(() => writer.current.actions.markRunComplete())
    act(() => writer.current.actions.setSavedChronicleId('c1'))
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.' })
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words', played: { playedOn: '2026-11-20' } })
  })

  it('keeps a transcript that was not begun when a reforged chronicle arrives, and never one of its own', () => {
    const writer = mount({ status: 'idle', rawTranscript: 'pasted for next week', played: { playedOn: '2026-11-20' } })
    act(() => writer.current.actions.hydrate({ ...initialRefinementState, ...FINISHED, savedChronicleId: undefined } as RefinementState))
    expect(writer.current.state).toMatchObject({ status: 'done', waitingTranscript: 'pasted for next week', waitingPlayed: { playedOn: '2026-11-20' } })
    // Saved, it is still there to be read, until the user moves on.
    act(() => writer.current.actions.setSavedChronicleId('c1'))
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.' })
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'pasted for next week' })
    expect(stored().waitingUntilAsked).toBeUndefined()

    const own = mount({ status: 'error', rawTranscript: 'the same words' })
    act(() => own.current.actions.hydrate({ ...initialRefinementState, rawTranscript: 'the same words' }))
    expect(own.current.state.waitingTranscript).toBeUndefined()
  })

  it('keeps the day of each session apart while one waits', () => {
    const writer = mount({ ...FINISHED, savedChronicleId: undefined, played: { playedOn: '2026-11-13' } })
    send('new words', { playedOn: '2026-11-20' })
    expect(writer.current.state.played).toEqual({ playedOn: '2026-11-13' })
    act(() => writer.current.actions.setSavedChronicleId('c1'))
    expect(writer.current.state).toMatchObject({ rawTranscript: 'new words', played: { playedOn: '2026-11-20' } })
    expect(stored().waitingPlayed).toBeUndefined()
  })

  it('waits until the chronicle is in the library', () => {
    const writer = mount({ ...FINISHED, savedChronicleId: undefined })
    send('new words')
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.' })
    act(() => writer.current.actions.setSavedChronicleId('c1'))
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('is left waiting by a second tab, which cannot see an edit open here', () => {
    const otherTab = mount(FINISHED)
    const sentOver = { ...stored(), waitingTranscript: 'new words' }
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: LS_REFINEMENT, newValue: JSON.stringify(sentOver) }))
    })
    expect(otherTab.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.', waitingTranscript: 'new words' })
  })

  it('takes its place once, however often the page asks', () => {
    const writer = mount(FINISHED)
    send('new words')
    act(() => writer.current.actions.openWaiting())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('waits while an edit is open, then takes its place', () => {
    const writer = mount(FINISHED)
    let release = () => {}
    act(() => void (release = holdPage()))
    send('new words')
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.' })
    act(() => release())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('leaves a chronicle with parts to repair, and hands the transcript over to Start over', () => {
    const writer = mount({ ...FINISHED, refusals: [refusal(false)] })
    send('new words')
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'The tale.' })
    // Its repairs are cut from its own transcript.
    expect(writer.current.state.rawTranscript).toBe('old words')
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
    expect(writer.current.state.waitingTranscript).toBeUndefined()
  })

  it('keeps the day its session was played, apart from this one', () => {
    const writer = mount({ ...FINISHED, played: { playedOn: '2026-11-04' }, refusals: [refusal(false)] })
    act(() => writer.current.actions.loadTranscript('new words', { playedOn: '2026-11-11' }))
    expect(writer.current.state.played).toEqual({ playedOn: '2026-11-04' })
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ rawTranscript: 'new words', played: { playedOn: '2026-11-11' } })
  })

  it('keeps with a session that it is left out of Campaign Wrapped, and with no other', () => {
    const first = mount({ status: 'idle', rawTranscript: 'one evening' })
    act(() => first.current.actions.setSkipWrapped(true))
    cleanup()
    const writer = renderHook(() => useWriter()).result
    expect(writer.current.state).toMatchObject({ rawTranscript: 'one evening', skipWrapped: true })
    // A chronicle takes its place on the page for a while.
    act(() => writer.current.actions.hydrate({ ...writer.current.state, ...FINISHED, skipWrapped: undefined }))
    expect(writer.current.state).toMatchObject({ waitingTranscript: 'one evening', waitingSkipWrapped: true })
    expect(writer.current.state.skipWrapped).toBeUndefined()
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ rawTranscript: 'one evening', skipWrapped: true })
    act(() => writer.current.actions.loadTranscript('another evening'))
    expect(writer.current.state.skipWrapped).toBeUndefined()
    act(() => writer.current.actions.setSkipWrapped(true))
    act(() => writer.current.actions.setRawTranscript('a third evening'))
    expect(writer.current.state.skipWrapped).toBeUndefined()
    // Chosen before there is one, it is about the one that comes.
    act(() => writer.current.actions.setRawTranscript(''))
    act(() => writer.current.actions.setSkipWrapped(true))
    act(() => writer.current.actions.loadTranscript('sent over from its recording'))
    expect(writer.current.state.skipWrapped).toBe(true)
  })

  it('still waits after the page is reloaded', () => {
    const first = mount({ ...FINISHED, refusals: [refusal(false)] })
    send('new words')
    expect(first.current.state.status).toBe('done')
    cleanup()
    const writer = renderHook(() => useWriter()).result
    expect(writer.current.state).toMatchObject({ status: 'done', rawTranscript: 'old words' })
    act(() => writer.current.actions.setRefusals([refusal(true)]))
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('still waits when the extras fail, and when the chronicle is then written again', () => {
    const writer = mount(FINISHED)
    act(() => writer.current.actions.setStatus('phase4_extras'))
    send('new words')
    act(() => writer.current.actions.setError('The key was refused.'))
    expect(writer.current.state).toMatchObject({ status: 'error', rawTranscript: 'old words' })
    act(() => writer.current.actions.reset())
    act(() => writer.current.actions.setRawTranscript('old words'))
    act(() => writer.current.actions.setError('Refused again.'))
    act(() => writer.current.actions.clearPage())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('waits while extras are added to the finished chronicle', () => {
    const writer = mount(FINISHED)
    act(() => writer.current.actions.setStatus('phase4_extras'))
    send('new words')
    expect(writer.current.state.chronicle).toBe('The tale.')
    act(() => writer.current.actions.markRunComplete())
    expect(writer.current.state).toMatchObject({ status: 'idle', rawTranscript: 'new words' })
  })

  it('leaves the chronicle that is then written alone', () => {
    const writer = mount({})
    send('new words')
    act(() => writer.current.actions.completePhase3('Another tale.'))
    act(() => writer.current.actions.setSavedChronicleId('c2'))
    act(() => writer.current.actions.markRunComplete())
    expect(writer.current.state).toMatchObject({ status: 'done', chronicle: 'Another tale.' })
  })
})
