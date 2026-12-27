import { useCallback, useLayoutEffect, useRef } from 'react'
import { LS_REFINEMENT } from '@/features/providers'
import { useLocalStorage } from '../../../platform/hooks/useLocalStorage'
import {
  DEFAULT_OUTPUT_SELECTION,
  initialRefinementState,
  type CondenseOutput,
  type DMAnswers,
  type DMQuestion,
  type ExtrasOutput,
  type OutputSelection,
  type PhaseId,
  type PipelineStatus,
  type RefinementState,
  type RefusalRecord,
} from '@shared/engine/pipeline/types'
import type { FallbackRecord } from '@shared/engine/pipeline/refusalDetection'
import type { Played } from '@shared/contracts/playedSession'
import { stillWaiting, takeTranscript, waitingOpened, waitsBeside } from '../lib/refinementRun'
import { runChanges } from '@shared/engine/pipeline/runState'

export function useRefinementState() {
  const [rawState, setStored] = useLocalStorage<RefinementState>(
    LS_REFINEMENT,
    initialRefinementState
  )
  // Backfill outputSelection on older persisted state. Without this, a user
  // upgrading from before this feature lands would hydrate with the field
  // missing and the picker would crash reading `state.outputSelection.chronicle`.
  // Deep-merge with DEFAULT_OUTPUT_SELECTION so partial older shapes (e.g.
  // a v1.0 state that has {chronicle, extras, condensed} but lacks
  // condensePercentage from v1.1.0) get the defaulted fields filled in.
  // Cheap object-spread defensive default — no migration write needed.
  const state: RefinementState = {
    ...rawState,
    outputSelection: { ...DEFAULT_OUTPUT_SELECTION, ...(rawState.outputSelection ?? {}) },
  }

  // The state as of the last action, for code that runs between two draws: a
  // step can fail in the same instant the one before it finished, and what is
  // saved then must include that finish. Each draw brings in changes made
  // elsewhere (another tab, a transcript handed over).
  const stateRef = useRef(state)
  useLayoutEffect(() => {
    stateRef.current = state
  })
  const setState = useCallback(
    (next: RefinementState | ((prev: RefinementState) => RefinementState)) => {
      stateRef.current = typeof next === 'function' ? next(stateRef.current) : next
      setStored(next)
    },
    [setStored],
  )

  const patch = useCallback(
    (p: Partial<RefinementState>) => {
      setState((prev) => ({
        ...prev,
        ...p,
        updatedAt: new Date().toISOString(),
      }))
    },
    [setState]
  )

  const cleared = useCallback(
    (prev: RefinementState): RefinementState => ({
      ...initialRefinementState,
      campaign: prev.campaign,
      sessionNumber: prev.sessionNumber,
      updatedAt: new Date().toISOString(),
    }),
    [],
  )
  /** For a run that starts afresh. A transcript that waits goes on waiting. */
  const reset = useCallback(
    () => setState((prev) => ({ ...cleared(prev), ...stillWaiting(prev) })),
    [cleared, setState],
  )
  /** For the user moving on: the transcript that waits is next. */
  const clearPage = useCallback(
    () => setState((prev) => ({ ...cleared(prev), ...waitingOpened(prev) })),
    [cleared, setState],
  )

  /** Whether this page may open the transcript that waits: it was sent over
   *  here, or was waiting when the page loaded. A second tab hears of it too,
   *  but not of the edit it is waiting for. */
  const opensWaiting = useRef(!!rawState.waitingTranscript)
  /** Put the transcript that waits in the finished chronicle's place. Once it
   *  has moved there is nothing to do, so a second call clears nothing. */
  const openWaiting = useCallback(
    () =>
      setState((prev) =>
        opensWaiting.current && prev.waitingTranscript
          ? { ...cleared(prev), ...waitingOpened(prev) }
          : prev,
      ),
    [cleared, setState],
  )

  const setCampaign = useCallback(
    (campaign: string) => patch({ campaign }),
    [patch]
  )
  const setSessionNumber = useCallback(
    (sessionNumber: number) => patch({ sessionNumber }),
    [patch]
  )

  /** The run goes by these from now on, whatever is typed on the page. */
  const setIdentity = useCallback(
    ({ campaign, sessionNumber }: { campaign: string; sessionNumber: number }) =>
      patch({ campaign, sessionNumber, ownIdentity: true }),
    [patch]
  )

  const setStatus = useCallback(
    (status: PipelineStatus) => patch({ status }),
    [patch]
  )

  const startPhase = useCallback(
    (phase: PhaseId, totalChunks: number, startChunkIndex = 0) =>
      patch(runChanges.startPhase(phase, totalChunks, startChunkIndex)),
    [patch]
  )

  const onChunkDone = useCallback(
    (index: number, partialOutput: string) =>
      patch(runChanges.chunkDone(index, partialOutput)),
    [patch]
  )

  const onCountdown = useCallback(
    (ms: number) => patch({ countdownMs: ms }),
    [patch]
  )

  const completePhase1 = useCallback(
    (groundedTranscript: string) => patch(runChanges.completePhase1(groundedTranscript)),
    [patch]
  )
  const completePhase2 = useCallback(
    (audit: Parameters<typeof runChanges.completePhase2>[0]) => patch(runChanges.completePhase2(audit)),
    [patch]
  )
  const setDMAnswers = useCallback(
    (dmAnswers: DMAnswers) => patch({ dmAnswers }),
    [patch]
  )
  /** Replace the DM questions WITHOUT touching run status — used when a
   *  post-run repair merges newly-recovered audit questions into the set.
   *  (completePhase2 flips status to 'awaiting_dm', which is wrong here.) */
  const setDMQuestions = useCallback(
    (dmQuestions: DMQuestion[]) => patch({ dmQuestions }),
    [patch]
  )
  const completePhase3 = useCallback(
    (chronicle: string) => patch(runChanges.completePhase3(chronicle)),
    [patch]
  )
  const completePhase4 = useCallback(
    (extras: ExtrasOutput) => patch(runChanges.completePhase4(extras)),
    [patch]
  )
  const completePhase6 = useCallback(
    (condensed: CondenseOutput) => patch(runChanges.completePhase6(condensed)),
    [patch]
  )
  const markRunComplete = useCallback(() => patch(runChanges.markRunComplete()), [patch])
  const setOutputSelection = useCallback(
    (outputSelection: OutputSelection) => patch({ outputSelection }),
    [patch]
  )
  const setFunnyMoments = useCallback(
    (funnyMoments: string) => patch({ funnyMoments }),
    [patch]
  )

  const setSavedChronicleId = useCallback(
    (savedChronicleId: string) => patch({ savedChronicleId }),
    [patch]
  )

  /** Remember the file an auto-save wrote for `chronicle`. An answer that comes
   *  once another run has taken the page says nothing about that run's file. */
  const setSavedFile = useCallback(
    (savedFile: string, chronicle: string, savedFileMark?: string) =>
      setState((prev) => (prev.chronicle === chronicle ? { ...prev, savedFile, savedFileMark } : prev)),
    [setState]
  )

  /** Replace the persisted refusal manifest (the parts an AI refused).
   *  Used after a repair flips entries to repaired. */
  const setRefusals = useCallback(
    (refusals: RefusalRecord[]) => patch({ refusals }),
    [patch]
  )
  /** Change the manifest via a functional update: race-free when several
   *  refusals come back to back during a run. */
  const changeRefusals = useCallback(
    (change: (known: RefusalRecord[]) => RefusalRecord[]) =>
      setState((prev) => {
        const known = prev.refusals ?? []
        const refusals = change(known)
        if (refusals.length === known.length) return prev
        return { ...prev, refusals, updatedAt: new Date().toISOString() }
      }),
    [setState]
  )

  /** The parts another AI wrote after a refusal, and an edit made to one. */
  const setFallbacks = useCallback(
    (change: (before: FallbackRecord[]) => FallbackRecord[]) =>
      setState((prev) => {
        const fallbacks = change(prev.fallbacks ?? [])
        if (fallbacks.length === 0 && !prev.fallbacks?.length) return prev
        return { ...prev, fallbacks, updatedAt: new Date().toISOString() }
      }),
    [setState]
  )

  const setMissingLines = useCallback(
    (change: (known: number | undefined) => number | undefined) =>
      setState((prev) => {
        const missingLines = change(prev.missingLines)
        return missingLines === prev.missingLines ? prev : { ...prev, missingLines }
      }),
    [setState]
  )

  const setError = useCallback(
    (message: string) => patch({ status: 'error', lastError: message }),
    [patch]
  )

  const setRawTranscript = useCallback(
    // Text from anywhere but a recording may be another session, so it does
    // not keep what was said about the one before.
    (rawTranscript: string, about: Pick<RefinementState, 'played' | 'skipWrapped'> = {}) =>
      patch({ rawTranscript, played: about.played, skipWrapped: about.skipWrapped }),
    [patch]
  )

  /** The user's answer. A run under way keeps what it began with. */
  const setPlayed = useCallback((played: Played) => patch({ played }), [patch])

  /** Whether this session is left out of Campaign Wrapped. */
  const setSkipWrapped = useCallback((skip: boolean) => patch({ skipWrapped: skip || undefined }), [patch])

  /** A run begins from this. It keeps the date whatever is loaded meanwhile. */
  const startFrom = useCallback(
    (rawTranscript: string, played?: Played) => patch({ rawTranscript, played, runPlayed: played }),
    [patch]
  )

  /** Take a transcript sent over from another page. */
  const loadTranscript = useCallback(
    (text: string, played?: Played) => {
      opensWaiting.current = true
      setState((prev) => takeTranscript(prev, text, played))
    },
    [setState],
  )

  /** Replace the entire state with a snapshot (a paused run being resumed, or
   *  a finished reforge). */
  const hydrate = useCallback(
    (next: RefinementState) => {
      opensWaiting.current = true
      setState((prev) => ({ ...next, ...waitsBeside(prev, next), updatedAt: new Date().toISOString() }))
    },
    [setState]
  )

  return {
    state,
    stateRef,
    actions: {
      setCampaign,
      setSessionNumber,
      setRawTranscript,
      setPlayed,
      setSkipWrapped,
      startFrom,
      loadTranscript,
      clearPage,
      openWaiting,
      setIdentity,
      setStatus,
      startPhase,
      onChunkDone,
      onCountdown,
      completePhase1,
      completePhase2,
      setDMAnswers,
      setDMQuestions,
      completePhase3,
      completePhase4,
      completePhase6,
      markRunComplete,
      setOutputSelection,
      setFunnyMoments,
      setSavedChronicleId,
      setSavedFile,
      setRefusals,
      changeRefusals,
      setFallbacks,
      setMissingLines,
      setError,
      reset,
      hydrate,
    },
  }
}

/** The state transitions useRefinementState hands the Chronicle tab. */
export type RefinementActions = ReturnType<typeof useRefinementState>['actions']
