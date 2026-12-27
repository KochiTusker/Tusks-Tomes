import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { stopForOtherCampaign } from '@/features/campaigns'
import { readLoreForRun } from '@/features/lore'
import { isLocalProvider, startRunSpend } from '@/features/providers'
import { autoResolveSession, requireShownWriters, writersOf, type RunSession } from '@/features/routing'
import { emitActiveProviderChanged } from '@/platform/lib/appEvents'
import { vlog } from '@/features/maintenance'
import { getPersonas, peekPersonas, subscribePersonas, type PersonasDocument } from '@/features/personas'
import type { ContinuePlan, ContinueResume } from '@shared/engine/pipeline/continuePlan'
import type { PipelineCallbacks } from '@shared/engine/pipeline/pipeline'
import { planResumeAction, type ResumeAction } from '@shared/engine/pipeline/resumeFlow'
import { CHECKPOINT_SCHEMA_VERSION, type RunCheckpoint } from '@shared/engine/pipeline/runCheckpoint'
import {
  auditTranscript,
  groundAndAudit,
  inputsChangedSince,
  newRunId,
  resumeRun,
  sessionsForResume,
  takeUpPausedRun,
  writeChosenOutputs,
  type ActiveRun,
  type RunHost,
  type RunNotice,
  type RunStop,
} from '@shared/engine/pipeline/runSequence'
import { deleteRun, loadRun } from '@shared/engine/pipeline/runStorage'
import type { KBDocument } from '@shared/engine/lore/kbDocument'
import type { DMAnswers, OutputSelection, RefinementState } from '@shared/engine/pipeline/types'
import { sayModelReplaced } from '@/platform/hooks/useModelReplacedToast'
import { warnAboutQuickRecap, warnIfCondenseOvershoot, warnIfCondenseShort } from '../lib/condenseWarnings'
import { reportSessionWarnings, resumedState, runIdentity } from '../lib/refinementRun'
import type { PipelineErrorHandler } from './usePipelineErrorHandler'
import type { RefinementActions } from './useRefinementState'

/** The routing for a run started here: null on a local model, which needs
 *  none, and undefined (the user is told) when there is no key to run on. */
async function resolveSession(): Promise<RunSession | null | undefined> {
  if (isLocalProvider()) return null
  const session = await autoResolveSession()
  if (session) return session
  toast.error('No cloud API key configured. Add one in the Settings tab.')
  return undefined
}

/** The page as a run's host: it starts, continues and resumes the sequence in
 *  shared/engine/pipeline/runSequence.ts, answers it with the page's state,
 *  toasts and abort signal, and knows whether this tab is driving a run. */
export function useChronicleRun({
  state,
  actions,
  kb,
  campaign,
  sessionNumber,
  campaignRef,
  sessionNumberRef,
  apiKeyMissing,
  callbacks,
  handlePipelineError,
  runRef,
  abortRef,
  estimateRef,
  onSelection,
  onRunStart,
  onCheckpointsChanged,
}: {
  state: RefinementState
  actions: RefinementActions
  kb: KBDocument[]
  /** What the run on screen goes by. */
  campaign: string
  sessionNumber: number
  /** What the page's boxes say, for a run that begins or was saved with no name. */
  campaignRef: RefObject<string>
  sessionNumberRef: RefObject<number>
  apiKeyMissing: boolean
  callbacks: PipelineCallbacks
  handlePipelineError: PipelineErrorHandler
  runRef: RefObject<ActiveRun>
  abortRef: RefObject<AbortController | null>
  /** The Run button's estimate, recorded beside what the run then spends. */
  estimateRef: RefObject<{ raw: number; shown: number } | null>
  /** Remember the picked outputs for the next run. */
  onSelection: (selection: OutputSelection) => void
  /** A resumed run is about to go: clear what the last one left on screen. */
  onRunStart: () => void
  onCheckpointsChanged: () => void
}) {
  const [running, setRunning] = useState(false)
  /** A checkpoint Resume between restoring its status and dispatching it. */
  const [resuming, setResuming] = useState(false)
  // Mirror of `running` for callbacks that must not re-bind on every tick.
  const runningRef = useRef(running)
  useEffect(() => { runningRef.current = running }, [running])
  /** True between a Run click and the pipeline actually taking over the
   *  status; see the guard in start. */
  const startingRef = useRef(false)
  const pickingRef = useRef(false)
  /** Dev test mode: when truncation just happened, the banner shows the
   *  before/after char counts. null when the current run wasn't truncated
   *  (or no run has started yet). */
  const [devTruncation, setDevTruncation] = useState<{ originalChars: number; outputChars: number } | null>(null)

  // The freshest persona choice, without re-binding the callbacks: the picker
  // changes it through setSelectedPersona, which fans out to subscribers.
  const personasRef = useRef<PersonasDocument>(peekPersonas())
  useEffect(() => {
    let cancelled = false
    getPersonas()
      .then((doc) => { if (!cancelled) personasRef.current = doc })
      .catch(() => { /* add-on off → 404, fine, ref stays empty */ })
    const unsub = subscribePersonas((doc) => { personasRef.current = doc })
    return () => { cancelled = true; unsub() }
  }, [])

  const notify = useCallback((notice: RunNotice) => {
    switch (notice.type) {
      case 'session':
        reportSessionWarnings(notice.session)
        break
      case 'transcript_cut':
        setDevTruncation(notice.cut)
        if (notice.cut) {
          toast.info(
            `Dev test mode: truncated transcript from ${notice.cut.originalChars.toLocaleString()} → ${notice.cut.outputChars.toLocaleString()} chars before Phase 1.`,
            { duration: 6000 },
          )
        }
        break
      case 'condensed':
        warnIfCondenseShort(notice.condensed)
        warnIfCondenseOvershoot(notice.condensed, notice.targetWordCount)
        break
      case 'quick_recap':
        warnAboutQuickRecap(notice)
        break
      case 'model_replaced':
        sayModelReplaced(notice)
        break
    }
  }, [])

  /** A host for one stretch of steps, stopped through `abortRef`. */
  const openHost = useCallback((): RunHost => {
    const ctrl = new AbortController()
    abortRef.current = ctrl
    return {
      run: runRef.current,
      record: actions,
      callbacks: { ...callbacks, signal: ctrl.signal },
      notify,
      kb,
      personas: () => personasRef.current,
    }
  }, [abortRef, actions, callbacks, kb, notify, runRef])

  /** Drop the on-disk checkpoint once a run finishes cleanly. */
  const clearActiveCheckpoint = useCallback(() => {
    const id = runRef.current.id
    if (!id) return
    runRef.current.id = null
    void deleteRun(id).catch(() => {
      // Best-effort cleanup; a stale checkpoint is annoying but harmless.
    })
    onCheckpointsChanged()
  }, [onCheckpointsChanged, runRef])

  /** Drive one stretch of steps to its stop, or to the error handler. */
  const drive = useCallback(
    async (steps: (host: RunHost) => Promise<RunStop | null>) => {
      setRunning(true)
      const host = openHost()
      try {
        const stop = await steps(host)
        if (stop?.at === 'questions') {
          toast.success(`Phase 2 complete — ${stop.count} ${stop.count === 1 ? 'clarification' : 'clarifications'} surfaced.`)
        } else if (stop?.at === 'done') {
          clearActiveCheckpoint()
          toast.success('Refinement complete!')
        }
      } catch (err) {
        handlePipelineError(err)
      } finally {
        setRunning(false)
        abortRef.current = null
      }
    },
    [abortRef, clearActiveCheckpoint, handlePipelineError, openHost],
  )

  /** Give the run its routing and a fresh checkpoint id, so a pause writes one
   *  file and a clean finish deletes it. */
  const beginRun = useCallback(
    (session: RunSession | null) => {
      runRef.current.session = session
      reportSessionWarnings(session)
      runRef.current.id = newRunId()
    },
    [runRef],
  )

  const { played } = state
  const start = useCallback(
    async (rawTranscript: string, shown: RunSession | null) => {
      // Re-entrancy guard, checked and set synchronously so a second click
      // cannot slip through. The Run button only disables once `status`
      // becomes a running phase, and getting there awaits provider,
      // routing and profile fetches — a wide enough window that an
      // impatient double-click started two concurrent, separately-billed
      // pipelines.
      if (startingRef.current) return
      startingRef.current = true
      try {
        if (apiKeyMissing) {
          toast.error('No cloud provider key configured. Add one in the Settings tab.')
          return
        }
        if (!rawTranscript.trim()) {
          toast.error('Transcript is empty.')
          return
        }
        if (!isLocalProvider()) {
          try {
            await requireShownWriters(shown ? writersOf(shown) : '')
          } catch (err) {
            emitActiveProviderChanged()
            toast.error((err as Error).message)
            return
          }
        }
        // A fresh run starts a fresh spend record, carrying the estimate the
        // user saw on the button.
        startRunSpend(estimateRef.current?.raw ?? null, estimateRef.current?.shown ?? null)
        const session = await resolveSession()
        if (session === undefined) return
        beginRun(session)
        const begun = { rawTranscript, played, campaign: campaignRef.current, sessionNumber: sessionNumberRef.current }
        await drive(async (host) => groundAndAudit({ ...host, kb: await readLoreForRun() }, begun))
      } catch (err) {
        handlePipelineError(err)
      } finally {
        startingRef.current = false
      }
    },
    [apiKeyMissing, beginRun, campaignRef, drive, estimateRef, handlePipelineError, played, sessionNumberRef],
  )

  /** Run the picked outputs. Only the selected phases call the model, so
   *  unchecking a box genuinely saves tokens. Phase 6 (Condensed) implicitly
   *  requires Phase 3 (Chronicle) because the condense prompt consumes the
   *  chronicle text; the picker UI enforces this so we can trust the
   *  selection here. */
  const writeOutputs = useCallback(
    async (
      dmAnswers: DMAnswers,
      selection: OutputSelection,
      done?: ContinueResume,
      funnyMoments: string | undefined = state.funnyMoments,
    ) => {
      if (!state.groundedTranscript) {
        toast.error('No grounded transcript yet.')
        return
      }
      if (stopForOtherCampaign(campaign)) return
      if (!selection.chronicle && !selection.extras && !selection.condensed && !selection.quickRecap) {
        toast.error('Select at least one output.')
        return
      }
      // Persist the selection for both this run (state.outputSelection so
      // the checkpoint captures it for resume) and across-run defaults
      // (localStorage so the user's next run pre-fills the picker).
      actions.setOutputSelection(selection)
      onSelection(selection)

      // Checked and set before the first await, so a double click cannot
      // start two billed runs.
      if (pickingRef.current) return
      pickingRef.current = true
      const { groundedTranscript, dmQuestions, sessionLedger } = state
      const source = { groundedTranscript, dmQuestions, dmAnswers, sessionLedger, funnyMoments, campaign, sessionNumber }
      try {
        await drive((host) => writeChosenOutputs(host, source, selection, done))
      } finally {
        pickingRef.current = false
      }
    },
    [actions, campaign, drive, onSelection, sessionNumber, state],
  )

  /** The interrupted screen's Continue: carry on from the first step with no
   *  saved output, reusing the normal entry points rather than a second
   *  pipeline. Reopening a modal step needs no provider; running one does. */
  const continueInterrupted = useCallback(
    async (plan: ContinuePlan) => {
      if (startingRef.current) return
      startingRef.current = true
      try {
        if (plan.kind === 'questions') {
          actions.setStatus('awaiting_dm')
          return
        }
        if (plan.kind === 'picker') {
          actions.setStatus('awaiting_outputs')
          return
        }
        if (apiKeyMissing) {
          toast.error('No cloud provider key configured. Add one in the Settings tab.')
          return
        }
        if (stopForOtherCampaign(campaign)) return
        const session = await resolveSession()
        if (session === undefined) return
        beginRun(session)
        if (plan.kind === 'audit') {
          await drive((host) => auditTranscript(host, session, state.rawTranscript, state.groundedTranscript))
        } else {
          await writeOutputs(state.dmAnswers, plan.selection, plan.resume)
        }
      } catch (err) {
        handlePipelineError(err)
      } finally {
        startingRef.current = false
      }
    },
    [actions, apiKeyMissing, beginRun, drive, handlePipelineError, state, writeOutputs],
  )

  /** Carry a paused run on. It goes to the provider chosen NOW, so a run
   *  paused on a spent Free quota continues on a Paid key, while the chunk
   *  boundaries stay the paused run's. */
  const dispatchResume = useCallback(
    async (checkpoint: RunCheckpoint, action: ResumeAction) => {
      vlog('resume', {
        event: 'runFromResumeAction_start',
        runId: checkpoint.runId,
        action,
        checkpointRouting: checkpoint.routing,
      })
      onRunStart()
      await drive(async (host) => {
        let sessions
        try {
          sessions = await sessionsForResume(host, checkpoint)
        } catch (err) {
          handlePipelineError(err, { label: 'Resume — buildSession (dispatch)' })
          return null
        }
        if (!sessions) {
          toast.error('Cannot resume: no Active Provider set. Pick one in Settings, then click Resume again.')
          return null
        }
        if (sessions.switched) {
          // The user explicitly switched and should see we noticed.
          toast.info(
            `Resuming with current Active Provider (${sessions.switched.to}) instead of the paused-run's ` +
              `(${sessions.switched.from}). Chunk boundaries from the original run are preserved.`,
          )
        }
        return resumeRun(host, checkpoint, action, sessions)
      })
    },
    [drive, handlePipelineError, onRunStart],
  )

  /** Resume a paused run from its on-disk checkpoint: restore its state, warn
   *  if its inputs have changed since, and carry on from the saved chunk. */
  const resumeFromCheckpoint = useCallback(
    async (runId: string) => {
      // A run being started may still be reading the notes.
      if (startingRef.current) return
      try {
        const saved = await loadRun(runId)
        if (!saved) {
          toast.error('Checkpoint not found.')
          return
        }
        if (saved.schemaVersion !== CHECKPOINT_SCHEMA_VERSION) {
          toast.error(
            `Checkpoint is from an older version (v${saved.schemaVersion}). Export the partial output and delete it.`,
          )
          return
        }
        if (stopForOtherCampaign(saved.refinementState.campaign)) return
        setResuming(true)
        const ownState = resumedState(saved.refinementState)
        actions.hydrate(ownState)
        // The run takes its campaign and session from its checkpoint alone, so
        // one saved with no name is given the page's here.
        const identity = runIdentity(ownState, { campaign: campaignRef.current, sessionNumber: sessionNumberRef.current })
        const checkpoint = { ...saved, refinementState: { ...saved.refinementState, ...identity } }
        takeUpPausedRun(runRef.current, checkpoint)
        // The glossary, alias index or alias setting may have been edited
        // since the pause. With a saved snapshot the resumed run keeps its
        // chunks regardless; without one (paused before the first chunk) it
        // cuts them again, and the warning gives the user the chance to
        // cancel and start over instead.
        try {
          const liveFingerprint = await inputsChangedSince(checkpoint)
          if (liveFingerprint) {
            const protectedBySnapshot = !!checkpoint.inputSnapshot
            toast.warning(
              protectedBySnapshot
                ? 'Glossary or alias-index has changed since this run was paused. ' +
                    'Resume will use the chunk boundaries captured at pause time — ' +
                    'glossary edits will NOT apply to chunks already dispatched.'
                : 'Glossary or alias-index has changed since this run was paused, ' +
                    'and the pause happened before the first chunk completed (no snapshot saved). ' +
                    'The resumed run will re-chunk against the LIVE glossary — ' +
                    'consider discarding this run and starting fresh.',
              { duration: 16_000 },
            )
            vlog('resume', {
              event: 'fingerprint_mismatch',
              checkpointFingerprint: checkpoint.runFingerprint,
              liveFingerprint,
              protectedBySnapshot,
            })
          }
        } catch (err) {
          // Fingerprint comparison is best-effort. A failure here must
          // not block the resume — log and continue.
          console.warn('[resume] fingerprint comparison failed:', err)
        }
        const action = planResumeAction(checkpoint)
        toast.success(
          `Resumed: ${identity.campaign || 'session'} #${identity.sessionNumber} — ` +
            `${action.kind === 'continue' ? 'continuing' : 'restarting'} Phase ${action.phase} at chunk ${action.startChunkIndex + 1}.`,
        )
        if (action.parseError) {
          // The in-progress Phase 4 extras accumulator couldn't be
          // JSON.parsed — torn write, hand-edit, or schema mismatch. The
          // resume continues at the saved chunk index with an empty extras
          // accumulator, so every chunk completed before the pause is lost.
          // Surface this loudly rather than silently dropping the chunks.
          toast.warning(
            `Phase 4 partial extras unreadable — resuming from saved chunk with empty extras. Up to ${action.startChunkIndex} chunk(s) of extras content was lost.`,
            { duration: 12_000 },
          )
        }
        onCheckpointsChanged()
        await dispatchResume(checkpoint, action)
      } catch (err) {
        toast.error(`Resume failed: ${(err as Error).message}`)
      } finally {
        setResuming(false)
      }
    },
    [actions, campaignRef, dispatchResume, onCheckpointsChanged, runRef, sessionNumberRef],
  )

  /** Whether this tab is driving a run, asked at the moment it matters. */
  const isDriving = () => runningRef.current || startingRef.current || resuming

  return {
    running,
    runningRef,
    resuming,
    isDriving,
    devTruncation,
    notify,
    start,
    writeOutputs,
    continueInterrupted,
    resumeFromCheckpoint,
  }
}
