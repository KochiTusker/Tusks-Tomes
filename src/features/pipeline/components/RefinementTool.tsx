import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Copy, Play, RotateCcw } from 'lucide-react'
import { campaignKey } from '@shared/contracts/savedLedgers'
import { fileUnder, useHoldCampaign, useOpenCampaign } from '@/features/campaigns'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { PhaseProgress } from './PhaseProgress'
import { PhaseRail, openRoutingSurface, useSessionPreview } from './PhaseRail'
import { useWrappedReads, useWrappedSession } from './WrappedChoice'
import { PersonaPicker } from '@/features/personas'
import { FirstRunPanel, useNoCloudKeys } from './FirstRunPanel'
import {
  formatDollars,
  buildLiveRateResolver,
  type OpenRouterModelInfo,
  type LiveRateResolver,
  getOpenRouterCatalogue,
  LS_CAMPAIGN,
  LS_REFINEMENT,
  LS_OUTPUT_SELECTION,
  LS_SESSION,
  PROVIDERS_CHANGED_EVENT,
  type ProvidersChangedDetail,
  estimateCalibration,
  finishRunSpend,
  setSpendRates,
} from '@/features/providers'
import { DMQuestionsModal } from './DMQuestionsModal'
import { ChronicleView, buildPartialMarkdown, downloadMarkdownFile, sessionName, usePlayerNames } from '@/features/library'
import { RetryBanner, type RetryState } from './RetryBanner'
import { RunSpendCard } from './RunSpendCard'
import { InHand, RunAsks, RunAtWork, RunElsewhere, RunStopped } from './RunInPage'
import { stepsOf } from '../lib/steps'
import { DESK } from '@/platform/lib/look'
import { StartForm } from './StartForm'
import { RateLimitDialog } from './RateLimitDialog'
import { useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { useLoreDocuments } from '@/features/lore'
import { useRefinementState } from '@/features/pipeline/hooks/useRefinementState'
import { useChronicleAutoSave } from '@/features/pipeline/hooks/useChronicleAutoSave'
import { useCloudKeyStatus } from '@/features/pipeline/hooks/useCloudKeyStatus'
import { ApiKeyMissingCard } from '@/features/pipeline/components/ApiKeyMissingCard'
import {
  usePipelineEventCallbacks,
  type RateLimitDialogState,
} from '@/features/pipeline/hooks/usePipelineEventCallbacks'
import { usePipelineErrorHandler } from '@/features/pipeline/hooks/usePipelineErrorHandler'
import { useFollowUpPhases } from '@/features/pipeline/hooks/useFollowUpPhases'
import { useRefusalRepair } from '@/features/pipeline/hooks/useRefusalRepair'
import { useCheckpointWriter } from '@/features/pipeline/hooks/useCheckpointWriter'
import { useRateLimitChoice } from '@/features/pipeline/hooks/useRateLimitChoice'
import { WhoWritesAgain } from './WhoPays'
import { OutputPicker } from './OutputPicker'
import { isSbv, sbvToText } from '@/features/caption-repair'
import { getClaudeFailsafeEnabled } from '@/features/guardrails'
import { geminiAvailableForRestore } from '@/features/pipeline/lib/restorePass'
import { readingPrice } from '@shared/engine/pipeline/readingPrice'
import { estimateMomentsCost, estimateSessionCost, stepCosts } from '@shared/engine/pipeline/runEstimate'
import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import {
  REFORGE_COMPLETE_EVENT,
  type ReforgeCompleteDetail,
  refinementStateFromReforge,
} from '@/platform/lib/appEvents'
import { newActiveRun, type ActiveRun, type KeptWord } from '@shared/engine/pipeline/runSequence'
import { useChronicleRun } from '@/features/pipeline/hooks/useChronicleRun'
import { ResumeRunBanner } from './ResumeRunBanner'
import { cancelRun } from '@/features/pipeline/lib/cancelFlow'
import {
  DEFAULT_OUTPUT_SELECTION,
  toAsk,
  type DMAnswers,
  type OutputSelection,
  type PhaseId,
  type RefinementState,
} from '@shared/engine/pipeline/types'
import {
  INTERRUPTED_RUN_MESSAGE,
  isRunningPhaseId,
  runIdentity,
} from '../lib/refinementRun'
import { holdPage, pageHeld } from '../lib/pageHold'
import { planContinue } from '@shared/engine/pipeline/continuePlan'
import type { Played } from '@shared/contracts/playedSession'
import { isSameSession } from '../lib/sameSession'
import { useRunElsewhere } from '../hooks/useRunLock'
import { safeGet } from '@/platform/lib/storage'
import type { JobDetail, JobSummary, StartFollowUpRequest, StartJobRequest } from '@shared/contracts/jobs'
import { useMakeWay } from '../hooks/useMakeWay'
import { useFinishedServerRun } from '../hooks/useFinishedServerRun'
import { useStartOnServer } from '../hooks/useStartOnServer'

/** What this page and the runs on the server have to do with each other. The
 *  server-runs feature gives it; without it the page runs its own. */
export type ServerSide = {
  /** Begin goes here, when server runs are on. Rejects saying why not. */
  start?: (run: Omit<StartJobRequest, 'browser'>) => Promise<void>
  /** The user's own spending limit for a run; 0 is none. */
  limitInSettings: number
  /** A run is being worked on. */
  working: boolean
  /** A run is on screen above, so an empty form here would only hide it. */
  stepAside: boolean
  /** A finished run to take up, if this page has nothing of its own to lose.
   *  One that was asked for, or `watched` as it finished, may take the place of
   *  a chronicle the library has. */
  finished?: { id: string; askedFor: boolean; watched?: boolean }
  read: (id: string) => Promise<JobDetail>
  /** Add to a chronicle in the library, whether or not runs of the page's own
   *  go to the server. Rejects saying why not. */
  startFollowUp: (what: Omit<StartFollowUpRequest, 'browser'>) => Promise<void>
  /** What is being added, to this chronicle and others, finished ones too. */
  followUps: JobSummary[]
  /** Take a finished one off the list. */
  forget: (id: string) => Promise<void>
  /** What the page holds now: a chronicle of its own or not, finished or on the
   *  way, the server run it came from and what it is called. */
  onShowing: (id: string | undefined, chronicle: boolean, name?: string) => void
  /** `finished` was not taken up: the page holds work of its own. */
  onPassedOver: () => void
  onStartOver: (id: string | undefined) => void
}

/** `offer`: shown with a finished chronicle that is in the library.
 *  `afterwards`: what was spent on it once its run was over. */
export function RefinementTool({ server, offer, afterwards }: { server?: ServerSide; offer?: (chronicleId: string) => ReactNode; afterwards?: (chronicleId: string) => ReactNode }) {
  const { state, stateRef, actions } = useRefinementState()
  const { documents: kb, status: kbStatus } = useLoreDocuments()
  // First-run detection — must sit with the top-level hooks (the
  // component has early returns for every running state below).
  const noCloudKeys = useNoCloudKeys()
  // Read-only resolution shared by the idle rail and the Run button's
  // estimate — one buildSession, two consumers, dryRun always.
  const { session: previewSession, resolved: writersKnown } = useSessionPreview()
  const forWrapped = useWrappedSession(previewSession)
  /** The Run button's estimate as last rendered, so a run can record what it
   *  was predicted to cost next to what it then spends. */
  const runEstimateUsdRef = useRef<{ raw: number; shown: number } | null>(null)
  const [liveRates, setLiveRates] = useState<LiveRateResolver | null>(null)
  const [models, setModels] = useState<readonly OpenRouterModelInfo[]>([])
  const savedSettings = useSavedSettings()
  useEffect(() => {
    let cancelled = false
    getOpenRouterCatalogue()
      .then((r) => {
        if (cancelled) return
        const resolver = buildLiveRateResolver(r.models)
        setLiveRates(resolver)
        setModels(r.models)
        // The spend meter prices Gemini calls from the same rates.
        setSpendRates(resolver)
      })
      .catch(() => {
        /* offline — the estimate falls back to the static tables */
      })
    return () => {
      cancelled = true
    }
  }, [])
  const wrappedPrice = readingPrice(forWrapped, liveRates, savedSettings ?? {})
  const wrappedReads = useWrappedReads(wrappedPrice)
  /** What reading the session for Campaign Wrapped afterwards should cost. */
  const wrappedUsd = () =>
    forWrapped ? estimateMomentsCost(forWrapped, state.rawTranscript.length, liveRates, savedSettings ?? {})?.totalDollars : undefined
  // The Header writes the campaign + session number to their own LS keys.
  // The pipeline state has separate `campaign` / `sessionNumber` fields
  // that nothing currently sets, which left the chronicle view (and the
  // Phase 6 condense prompt) staring at empty strings. Read the Header
  // values directly so downstream consumers see what the user typed. A
  // run has its own from the moment it begins, so everything below that names
  // or files the run uses `campaign` and `sessionNumber`.
  const [pageCampaign] = useLocalStorage<string>(LS_CAMPAIGN, '')
  const [pageSessionNumber] = useLocalStorage<number>(LS_SESSION, 1)
  const { campaign, sessionNumber } = runIdentity(state, {
    campaign: pageCampaign,
    sessionNumber: pageSessionNumber,
  })
  // Persisted across runs (independent of the per-run state) so a returning
  // user gets their last picker shape. Survives a refinement-state reset.
  // Confirmed-once: each run mirrors this into state.outputSelection at the
  // moment the user clicks "Run with selection" so the checkpoint captures it.
  const [persistedSelectionRaw, setPersistedSelection] = useLocalStorage<OutputSelection>(
    LS_OUTPUT_SELECTION,
    DEFAULT_OUTPUT_SELECTION,
  )
  // Defensive deep-merge — a user upgrading from v1.0 has a stored
  // selection that lacks condensePercentage; spread defaults first so
  // missing-since-v1.1.0 fields fill in cleanly without losing the user's
  // chronicle/extras/condensed choices.
  const persistedSelection: OutputSelection = {
    ...DEFAULT_OUTPUT_SELECTION,
    ...persistedSelectionRaw,
  }
  // That one goes with the transcript, not with the choices for every session.
  const outputs: OutputSelection = { ...persistedSelection, ...(state.skipWrapped && { skipWrapped: true }) }
  const setOutputs = ({ skipWrapped: skip, ...kept }: OutputSelection) => {
    if (!!skip !== !!state.skipWrapped) actions.setSkipWrapped(!!skip)
    setPersistedSelection(kept)
  }
  // NOTE: the persisted refusal manifest (state.refusals) is NOT reset here —
  // a fresh run clears it via the reset at the start of groundAndAudit, while a resume
  // must KEEP the paused run's refusals. New refusals are appended race-free via
  // actions.changeRefusals (functional update), so no ref accumulator is needed.

  // K.1.3 / W1 — refs that, with stateRef, hold the latest values at the
  // moment writeCheckpoint actually runs. Without them, writeCheckpoint's
  // useCallback closure captures `state`/`campaign`/`sessionNumber` at
  // render time; if a chunk_done lands mid-write the persisted
  // checkpoint can record stale values (chunkIndex N+1 alongside
  // partialOutput from chunk N). Reading via refs at the top of
  // writeCheckpoint takes a coherent snapshot at call-time instead.
  const campaignRef = useRef(pageCampaign)
  const sessionNumberRef = useRef(pageSessionNumber)
  // A finished run's spend joins the calibration history.
  useEffect(() => {
    if (state.status === 'done') finishRunSpend()
  }, [state.status])
  useEffect(() => { campaignRef.current = pageCampaign }, [pageCampaign])
  useEffect(() => { sessionNumberRef.current = pageSessionNumber }, [pageSessionNumber])

  // A chronicle on screen that has no name of its own yet takes the page's, once:
  // the run began with no campaign, or finished under an older version. Typing
  // there afterwards is about the next session, not this chronicle.
  const chronicleOnScreen = state.status === 'done' || state.status === 'phase6_condense'
  useEffect(() => {
    if (!chronicleOnScreen || state.ownIdentity) return
    actions.setIdentity({ campaign, sessionNumber })
  }, [actions, chronicleOnScreen, campaign, sessionNumber, state.ownIdentity])
  /** File the chronicle on screen under what the page now says. Its file and its
   *  Saved Chronicles entry follow by their own auto-saves. One saved for another
   *  campaign is moved to the open one, and its name follows that. */
  const openCampaign = useOpenCampaign()
  const refile = (to: { campaign: string; sessionNumber: number }) => {
    const isMove = openCampaign && state.savedChronicleId && campaignKey(campaign) !== campaignKey(to.campaign)
    if (isMove) void fileUnder(openCampaign, state.savedChronicleId!, to.sessionNumber)
    else actions.setIdentity(to)
  }

  const { saveNow, changeExtras } = useChronicleAutoSave({
    state,
    actions,
    stateRef,
    campaign,
    sessionNumber,
    onDeleted: (id) => {
      const clear = () => {
        if (stateRef.current.savedChronicleId === id) actions.clearPage()
      }
      // The run goes first: an empty page would take it up again.
      const { serverRunId } = stateRef.current
      if (server && serverRunId) void server.forget(serverRunId).catch(() => {}).then(clear)
      else clear()
    },
  })
  const [retryState, setRetryState] = useState<RetryState | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  /** What the current run holds: its routing, checkpoint id, Phase 1 chunks
   *  and pacing dial. Changed in place by the run and the rate-limit dialog. */
  const runRef = useRef<ActiveRun>(newActiveRun())
  /** Bump to force the ResumeRunBanner to re-fetch (e.g. after we write a
   *  fresh checkpoint via the dialog's Pause choice). */
  const [resumeBannerKey, setResumeBannerKey] = useState(0)
  // Rate-limit dialog state. Opens when the provider emits quota_exhausted.
  const [rateLimitDialog, setRateLimitDialog] = useState<RateLimitDialogState | null>(null)
  const { apiKeyMissing, paidKeyAvailable } = useCloudKeyStatus()

  const callbacks = usePipelineEventCallbacks({
    actions,
    setRetryState,
    setRateLimitDialog,
  })

  /** Forward-reference to writeCheckpoint (defined ~800 lines below).
   *  handlePipelineError needs to call it for the daily-quota auto-pause
   *  case, but writeCheckpoint depends on state/campaign/sessionNumber
   *  which appear later in the component. The ref gets populated by a
   *  useEffect once writeCheckpoint is defined, so the first paint
   *  before handlePipelineError can possibly fire (no error has happened
   *  yet) is the only window where the ref is null — and even then the
   *  fallback toast still surfaces. */
  const writeCheckpointRef = useRef<
    ((reason: 'user' | 'quota' | 'error') => Promise<boolean>) | null
  >(null)

  const handlePipelineError = usePipelineErrorHandler({
    actions,
    stateRef,
    setRetryState,
    writeCheckpointRef,
  })

  const refreshCheckpointBanner = useCallback(() => setResumeBannerKey((k) => k + 1), [])
  const clearRetryBanner = useCallback(() => setRetryState(null), [])
  const {
    running,
    runningRef,
    resuming,
    isDriving,
    devTruncation,
    notify,
    start: runFromPhase1,
    writeOutputs,
    continueInterrupted,
    resumeFromCheckpoint,
  } = useChronicleRun({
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
    estimateRef: runEstimateUsdRef,
    onSelection: setPersistedSelection,
    onRunStart: clearRetryBanner,
    onCheckpointsChanged: refreshCheckpointBanner,
  })

  // v1.1.0 — mid-run provider-switch warning. When the user opens
  // Settings and edits an API key during an in-flight run, refreshProviders
  // rebuilds the singletons and the NEXT chunk will dispatch to the new
  // key. Pre-fix bug: this happened silently — users could see unexpected
  // bills on the wrong account. The fix surfaces a toast so the user can
  // halt if the change was unintentional. The pipeline itself doesn't
  // need to do anything fancy: chunks dispatched after the swap pick up
  // the new singleton naturally on the next `getCloudProvider()` call.
  useEffect(() => {
    function onProvidersChanged(e: Event) {
      if (!runningRef.current) return
      const detail = (e as CustomEvent<ProvidersChangedDetail>).detail
      if (!detail || detail.changedKeys.length === 0) return
      toast.warning(
        `Active provider keys changed mid-run (${detail.changedKeys.join(', ')}). The next chunk will dispatch to the new key — halt if this was unintentional.`,
        { duration: 12_000 },
      )
    }
    window.addEventListener(PROVIDERS_CHANGED_EVENT, onProvidersChanged)
    return () => window.removeEventListener(PROVIDERS_CHANGED_EVENT, onProvidersChanged)
  }, [])
  /** Poll `runningRef` at 50ms intervals until it flips to false (the
   *  in-flight chunk loop's finally-block has run) OR the timeout elapses.
   *  Used by the race-window-tightened fallback handler to ensure the
   *  routing flip + refreshProviders happen AFTER the old chunk has fully
   *  settled, so the dialog's `tier` label on any re-fire reflects the
   *  CURRENT singleton/tier rather than the pre-switch one.
   *
   *  Returns true if the loop settled within the timeout, false otherwise
   *  (caller proceeds either way — racing is better than blocking the user
   *  on a hung SDK call). */
  const settleInFlight = useCallback(async (timeoutMs: number): Promise<boolean> => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (!runningRef.current) return true
      await new Promise((r) => setTimeout(r, 50))
    }
    return false
  }, [runningRef])

  // The questions open by themselves, and can be closed to look something up.
  // Held as the questions that were closed, so another run's still open.
  const [closedQuestions, setClosedQuestions] = useState<unknown>(null)

  /** Step 1 of the two-step continue flow: capture DM answers and route the
   *  user to the OutputPicker, so the picker surfaces only AFTER the user has
   *  had a chance to provide DM context (which Phase 3 / 4 both consume).
   *  Step 2 is writeOutputs, from the picker. */
  const dmAnswersReceived = useCallback(
    (dmAnswers: DMAnswers) => {
      setClosedQuestions(null)
      actions.setDMAnswers(dmAnswers)
      actions.setStatus('awaiting_outputs')
    },
    [actions],
  )

  // Broadcast whether a run is in flight. The app shell listens and marks
  // the document root, which lets the ambient background react to real
  // pipeline state instead of animating identically whether the app is
  // idle or three phases deep. Purely decorative — nothing reads it back.
  useEffect(() => {
    const running = isRunningPhaseId(state.status) || server?.working === true
    document.documentElement.dataset.pipeline = running ? 'running' : 'idle'
    return () => {
      delete document.documentElement.dataset.pipeline
    }
  }, [state.status, server?.working])

  // Cancel in-flight on unmount
  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    []
  )

  // Hand-off from Sessions tab: someone clicked "Use this transcript" on
  // a processed upload. We pre-fill the transcript so the user can hit
  // Run immediately.
  useEffect(() => {
    function onLoad(e: Event) {
      const detail = (e as CustomEvent).detail as { text?: string; played?: Played } | undefined
      if (detail?.text) {
        // Sessions / Upload hand off the raw .sbv, timestamp lines and all.
        // App.tsx's twin listener converts before persisting; this one has to
        // agree or the two disagree about what the transcript is. It matters
        // more now than it used to: this component stays mounted across tab
        // switches, so this listener runs on the hand-off path that used to
        // reach only App.tsx, and state beats the localStorage write.
        const incoming = isSbv(detail.text) ? sbvToText(detail.text) : detail.text
        actions.loadTranscript(incoming, detail.played)
        // Beside a finished chronicle it waits its turn, and useMakeWay says so.
        if (stateRef.current.waitingTranscript) return
        toast.message('SBV loaded from session — ready to run.')
        // The transcript arrived pre-loaded, so step 1 is already done:
        // land the user on the Run step (rail + estimate + button).
        requestAnimationFrame(() => {
          document
            .getElementById('chronicle-run-step')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
      }
    }
    window.addEventListener('sbts:load-transcript', onLoad)
    return () => window.removeEventListener('sbts:load-transcript', onLoad)
  }, [actions, stateRef])

  // A reforge finished — its outputs become the chronicle on screen.
  //
  // The Reforge panel sits on this same tab, so this component is mounted and
  // its state, not localStorage, is what the view reads. App.tsx persists the
  // same detail for the case where it is not; whichever writes last writes the
  // same thing.
  useEffect(() => {
    function onReforged(e: Event) {
      const d = (e as CustomEvent).detail as ReforgeCompleteDetail | undefined
      // Reforge saved its copy before saying so, and App.tsx says where it is.
      if (!d || pageHeld()) return
      // The transcript rides along so the run stays re-reforgeable and the
      // repair panel keeps its source; the raw transcript is not carried
      // because a reforge never had one. See refinementStateFromReforge.
      actions.hydrate(refinementStateFromReforge(d))
      toast.success('Chronicle updated with the reforged output.')
      requestAnimationFrame(() => {
        document.getElementById('chronicle-run-step')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    window.addEventListener(REFORGE_COMPLETE_EVENT, onReforged)
    return () => window.removeEventListener(REFORGE_COMPLETE_EVENT, onReforged)
  }, [actions])

  /** Say what a run on the server had to say with nobody there. */
  const tellKept = (said: KeptWord[]) => {
    for (const word of said) {
      if ('event' in word) callbacks.onEvent(word.event)
      else notify(word.notice)
    }
  }
  const { condensing, runCondense, runQuickRecap, generatingExtras, runExtrasOnly } = useFollowUpPhases({
    state,
    stateRef,
    actions,
    server,
    saveNow,
    onTold: tellKept,
  })

  // A run lives in this component's closure — the AbortController, the
  // provider calls, the loop over chunks — and only its status is persisted.
  // A page reload therefore comes back with a status that says "phase 3,
  // chunk 12" and nothing running behind it: the progress view rendered,
  // the spinner turned, and nothing would ever change. The user could not
  // even cancel, because the Cancel control needs the run this page never
  // had. A running status with no run behind it in any tab is recorded as an
  // interruption, which lands on the error surface with Retry and Reset, and
  // with the checkpoint banner if the run left one.
  const runElsewhere = useRunElsewhere({
    // Either way this tab can be driving: a run, or a resume not yet dispatched.
    running: running || resuming,
    statusRunning: state.status === 'phase6_condense' || isRunningPhaseId(state.status),
    isMine: isDriving,
    // Read what is saved now: the driving tab may have finished meanwhile.
    onDead: () => {
      const { status } = safeGet<RefinementState>(LS_REFINEMENT, state)
      // Only the shorter version was cut off: the chronicle is written, and
      // finished is what puts it in the library.
      if (status === 'phase6_condense') actions.markRunComplete()
      else if (isRunningPhaseId(status)) actions.setError(INTERRUPTED_RUN_MESSAGE)
    },
  })


  useHoldCampaign(running || resuming, 'A chronicle')

  const handleRepairRefusal = useRefusalRepair({ actions, kb, campaign, sessionNumber, stateRef })

  /** "Halt pipeline" / user-initiated pause. Aborts the in-flight fetch
   *  FIRST so no further chunk_done events can fire during the write
   *  window, then writes a `pausedReason: 'user'` checkpoint of the
   *  live state. K.1.3 / W1 fix: pre-K.1.3 the order was reversed
   *  (write-then-abort), which let an in-flight chunk complete during
   *  writeCheckpoint's getRouting() round-trip and land state mutations
   *  the persisted checkpoint never captured. Delegated to cancelRun
   *  in src/features/pipeline/lib/cancelFlow.ts so the ordering invariant is unit-testable
   *  without mounting this component. */
  const cancel = async () => {
    await cancelRun({
      abortRef,
      writeCheckpoint: writeCheckpointRef.current,
    })
  }

  const writeCheckpoint = useCheckpointWriter({
    stateRef,
    campaignRef,
    sessionNumberRef,
    runRef,
    setResumeBannerKey,
    writeCheckpointRef,
  })

  // Triggers a markdown download of whatever pipeline state we have so
  // far. Tolerant of phase-1-only stops (renders the grounded transcript)
  // and post-chronicle stops (uses the full markdown builder).
  const playerNames = usePlayerNames() === true
  const exportPartial = useCallback(() => {
    const md = buildPartialMarkdown({ ...state, campaign, sessionNumber }, playerNames)
    const fname = `${campaign || 'session'}-${sessionNumber}-partial.md`
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .toLowerCase()
    downloadMarkdownFile(fname, md)
  }, [campaign, sessionNumber, state, playerNames])

  const handleRateLimitChoice = useRateLimitChoice({
    setRateLimitDialog,
    abortRef,
    exportPartial,
    runRef,
    writeCheckpoint,
    settleInFlight,
  })

  // Dialog renders to a Radix Portal (body), so as long as it's mounted
  // anywhere in the tree it surfaces. Defined once and tacked onto every
  // return branch so quota_exhausted opens it regardless of which phase
  // is currently rendering.
  const rateLimitDialogEl = (
    <RateLimitDialog
      open={rateLimitDialog !== null}
      quotaKind={rateLimitDialog?.quotaKind ?? 'rate_limit'}
      phaseLabel={rateLimitDialog?.phaseLabel}
      paidKeyAvailable={paidKeyAvailable}
      activeTier={rateLimitDialog?.activeTier ?? 'auto'}
      provider={rateLimitDialog?.provider ?? 'gemini'}
      model={rateLimitDialog?.model}
      keyFingerprint={rateLimitDialog?.keyFingerprint}
      requestsInLastMinute={rateLimitDialog?.requestsInLastMinute}
      rpmCap={rateLimitDialog?.rpmCap}
      tpmCap={rateLimitDialog?.tpmCap}
      permanentlyOnFallback={rateLimitDialog?.permanentlyOnFallback ?? false}
      onChoose={handleRateLimitChoice}
      onClose={() => {
        setRateLimitDialog(null)
        abortRef.current?.abort()
      }}
    />
  )

  const runName = sessionName({ campaign, sessionNumber })
  useFinishedServerRun({
    state,
    actions,
    server,
    name: runName,
    onTold: tellKept,
  })
  useMakeWay(state, actions)
  const onServer = useStartOnServer({
    state,
    actions,
    server,
    session: previewSession,
    outputs,
    // The page's, as a run here takes: Retry still has the failed run's own.
    campaign: pageCampaign,
    sessionNumber: pageSessionNumber,
  })
  const beginning = onServer?.beginning ?? false
  const startOver = () => {
    server?.onStartOver(state.serverRunId)
    actions.clearPage()
  }

  /** Where Begin goes: to the server with its runs on, otherwise this page. */
  const begin = () => (onServer ? void onServer.begin() : void runFromPhase1(state.rawTranscript, previewSession))

  const kbChars = kb.reduce((acc, d) => acc + d.text.length, 0)
  /** What the run about to start should cost. */
  const priced = () => {
    // The Run button carries the estimate for THIS run — the active
    // routing, this transcript, this lore — not a preset comparison.
    const runEstimate = (() => {
      if (!previewSession || state.rawTranscript.length === 0) return null
      const size = {
        transcriptChars: state.rawTranscript.length,
        transcript: state.rawTranscript,
        kbChars,
        liveRates,
        models,
        settings: savedSettings ?? {},
      }
      const est = estimateSessionCost(previewSession, persistedSelection, size)
      if (!est) return null
      // Scale by how far the estimator has been off on this install's own
      // finished runs, once there are enough of them to trust.
      const cal = estimateCalibration()
      // What the notes are of it, so a big folder is seen before it is paid for.
      const bare = kbChars ? estimateSessionCost(previewSession, persistedSelection, { ...size, kbChars: 0 }) : est
      return {
        ...est,
        loreDollars: (est.totalDollars - (bare?.totalDollars ?? 0)) * (cal?.factor ?? 1),
        totalDollars: cal ? est.totalDollars * cal.factor : est.totalDollars,
        calibratedFrom: cal?.runs ?? 0,
        rawDollars: est.totalDollars,
      }
    })()
    // The RAW estimate is what a run records: calibrating against an already
    // calibrated figure would pull the factor back towards 1 on every run.
    runEstimateUsdRef.current = runEstimate
      ? { raw: runEstimate.rawDollars, shown: runEstimate.totalDollars }
      : null
    const steps = previewSession
      ? stepCosts(
          previewSession,
          persistedSelection,
          runEstimate,
          runEstimate && runEstimate.rawDollars > 0 ? runEstimate.totalDollars / runEstimate.rawDollars : 1,
        )
      : []
    return { runEstimate, steps }
  }

  // ----- Render branches -----

  if (server?.stepAside && state.status === 'idle' && !state.rawTranscript.trim()) {
    return (
      <>
        {rateLimitDialogEl}
        <ResumeRunBanner key={resumeBannerKey} onResume={resumeFromCheckpoint} disabled={beginning || running} />
      </>
    )
  }

  if (apiKeyMissing) return <ApiKeyMissingCard />

  /** A run is still on its last step. */
  const shortening = DESK && state.status === 'phase6_condense' && (running || (runElsewhere && !state.savedChronicleId))
  const atWork = isRunningPhaseId(state.status) || shortening ? (state.status as PhaseId) : null

  if (chronicleOnScreen && !shortening) {
    return (
      <InHand>
        <ChronicleView
          // Another run is another view: nothing half done on one may be saved to the next.
          key={state.serverRunId ?? 'page'}
          holdPage={holdPage}
          campaign={campaign}
          sessionNumber={sessionNumber}
          played={state.played}
          pageIdentity={{ campaign: pageCampaign, sessionNumber: pageSessionNumber }}
          onRefile={refile}
          opened={!!state.serverRunId}
          savedFile={state.savedFile}
          savedFileMark={state.savedFileMark}
          onSavedFile={actions.setSavedFile}
          autoSaveVariant={state.savedFileVariant}
          chronicle={state.chronicle}
          extras={state.extras}
          condensed={state.condensed}
          condensing={condensing}
          onCondense={runCondense}
          onQuickRecap={runQuickRecap}
          generatingExtras={generatingExtras}
          onGenerateExtras={runExtrasOnly}
          onReset={startOver}
          savedId={state.savedChronicleId ?? undefined}
          offer={state.savedChronicleId && offer?.(state.savedChronicleId)}
          unsaved={!state.savedChronicleId}
          groundedTranscript={state.groundedTranscript}
          restoreEligible={getClaudeFailsafeEnabled() && geminiAvailableForRestore()}
          fallbacks={state.fallbacks}
          missingLines={state.missingLines}
          onApplyFallbackEdit={(index, edited) => {
            const rec = stateRef.current.fallbacks?.[index]
            const current = stateRef.current.chronicle
            if (!rec?.replacementText || !current.includes(rec.replacementText)) {
              return {
                ok: false,
                reason:
                  "Couldn't locate this passage in the chronicle — it may be a grounding/extras fallback (reference only), or the text has since changed.",
              }
            }
            actions.completePhase3(current.replace(rec.replacementText, edited))
            actions.setFallbacks((before) =>
              before.map((r, j) => (j === index ? { ...r, replacementText: edited } : r)),
            )
            return { ok: true }
          }}
          onChronicleRestored={(restoredChronicle, restoredExtras) => {
            actions.completePhase3(restoredChronicle)
            if (restoredExtras) actions.completePhase4(restoredExtras)
          }}
          onChangeExtras={changeExtras}
          refusals={state.refusals}
          onRepairRefusal={handleRepairRefusal}
        />
        <RunSpendCard afterwards={state.savedChronicleId && afterwards?.(state.savedChronicleId)} />
        {rateLimitDialogEl}
      </InHand>
    )
  }

  if (state.status === 'awaiting_dm') {
    if (DESK) {
      return (
        <InHand writing>
          <RunAsks
            name={runName}
            questions={state.dmQuestions}
            kept={state.dmAnswers}
            onDraft={actions.setDMAnswers}
            onGoOn={dmAnswersReceived}
          />
          {rateLimitDialogEl}
        </InHand>
      )
    }
    return (
      <>
        <Card>
          <CardHeader>
            <CardTitle>Awaiting DM clarifications</CardTitle>
            <CardDescription>
              Phase 2 surfaced {toAsk(state.dmQuestions).length} question
              {toAsk(state.dmQuestions).length === 1 ? '' : 's'}. Answer what you can, or go on
              without; answers you have typed are used either way.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button onClick={() => dmAnswersReceived(state.dmAnswers)} variant="outline">
              Skip and continue
            </Button>
            <Button onClick={() => setClosedQuestions(null)}>
              Open clarifications
            </Button>
          </CardContent>
        </Card>
        <DMQuestionsModal
          open={closedQuestions !== state.dmQuestions}
          questions={state.dmQuestions}
          initialAnswers={state.dmAnswers}
          onSubmit={dmAnswersReceived}
          onSkip={() => dmAnswersReceived({})}
          onClose={() => setClosedQuestions(state.dmQuestions)}
          onDraft={actions.setDMAnswers}
        />
        {rateLimitDialogEl}
      </>
    )
  }

  if (state.status === 'awaiting_outputs') {
    // After DM answers (or skip), the user picks which downstream outputs
    // this run should produce. Saves tokens by avoiding phases the user
    // doesn't want. The picker uses the cross-run persisted selection as
    // its initial value so a returning user defaults to what they picked
    // last time.
    return (
      <InHand writing>
        <OutputPicker
          initial={persistedSelection}
          onConfirm={(selection, funnyMoments) => {
            actions.setFunnyMoments(funnyMoments)
            void writeOutputs(state.dmAnswers, selection, undefined, funnyMoments)
          }}
          initialFunnyMoments={state.funnyMoments}
          onFunnyMoments={actions.setFunnyMoments}
          onBack={() => actions.setStatus('awaiting_dm')}
          estimatedChunks={state.totalChunks || undefined}
          transcript={state.groundedTranscript}
        />
        {rateLimitDialogEl}
      </InHand>
    )
  }

  if (runElsewhere && atWork) {
    if (DESK) return <InHand writing><RunElsewhere /></InHand>
    return (
      <Card>
        <CardHeader>
          <CardTitle>This chronicle is running in another tab</CardTitle>
          <CardDescription>
            Progress and the Halt button are in that tab. Keep it open: closing it stops the run.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  if (atWork) {
    // Partial export becomes available once Phase 1 has produced its
    // grounded transcript — earlier than that there's nothing useful to
    // export besides the raw input.
    const canExportPartial = state.groundedTranscript.trim().length > 0
    // Build the active-tier badge label from the current run's session
    // (runRef holds buildSession's output from when the run started or
    // resumed). The label format mirrors the dialog so
    // a user comparing the two sees identical wording.
    const activeProviderLabel = (() => {
      const sess = runRef.current.session
      if (!sess) return undefined
      if (sess.provider !== 'gemini') return sess.provider
      const tier = sess.geminiTier ?? 'auto'
      return `gemini ${tier}`
    })()
    // The rail names every phase's model, so a phase differing from the
    // default is visible information rather than a dismissible warning —
    // the old override banner is retired. perPhaseOverrides stays on the
    // session (checkpoints carry it; resume compares against it).
    const sess = runRef.current.session
    const railLive = (() => {
      if (!sess) return undefined
      const key = state.status.split('_')[0] as
        | 'phase1' | 'phase2' | 'phase3' | 'phase4' | 'phase5' | 'phase6'
      const EXEC_ORDER = ['phase1', 'phase2', 'phase3', 'phase5', 'phase4', 'phase6'] as const
      const idx = EXEC_ORDER.indexOf(key as (typeof EXEC_ORDER)[number])
      const polishRuns = sess.phases.phase3.phaseTarget.target === 'local'
      const done: Partial<Record<(typeof EXEC_ORDER)[number], string>> = {}
      for (const p of EXEC_ORDER.slice(0, Math.max(0, idx))) {
        if (p === 'phase5' && !polishRuns) continue // skipped, not done
        done[p] = ''
      }
      const skipped: Partial<Record<(typeof EXEC_ORDER)[number], string>> = {}
      if (!state.outputSelection?.condensed && !state.outputSelection?.quickRecap && key !== 'phase6') {
        skipped.phase6 = 'not requested'
      }
      return {
        activePhase: key,
        activeNote: `chunk ${Math.min(state.currentChunkIndex + 1, state.totalChunks)} of ${state.totalChunks}`,
        done,
        skipped,
      }
    })()
    if (DESK) {
      const early = atWork === 'phase1_ground' || atWork === 'phase2_audit'
      return (
        <InHand writing>
          <RunAtWork
            name={runName}
            phase={atWork}
            steps={stepsOf({
              at: atWork,
              // Chosen after the questions; until then these are the last run's.
              outputs: early ? null : state.outputSelection,
              polishes: sess?.phases.phase3.phaseTarget.target === 'local',
            })}
            done={state.currentChunkIndex}
            total={state.totalChunks}
            coolingMs={state.countdownMs}
            latest={state.partialOutput}
            retry={retryState}
            shortened={devTruncation}
            session={sess}
            rail={railLive}
            onStop={running && !shortening ? () => void cancel() : undefined}
            onSaveSoFar={canExportPartial ? exportPartial : undefined}
          />
          {rateLimitDialogEl}
        </InHand>
      )
    }
    return (
      <>
        {devTruncation && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            <strong>Dev test mode active.</strong>{' '}
            Transcript truncated from <strong>{devTruncation.originalChars.toLocaleString()}</strong>{' '}
            to <strong>{devTruncation.outputChars.toLocaleString()}</strong> chars before Phase 1.
            The full pipeline still runs end-to-end on this slice — the output below is NOT a complete
            chronicle of the original transcript. Disable in Settings → Dev test mode to run on the full input.
          </div>
        )}
        <PhaseProgress
          phase={atWork}
          currentChunkIndex={state.currentChunkIndex}
          totalChunks={state.totalChunks}
          countdownMs={state.countdownMs}
          partial={state.partialOutput}
          onCancel={running ? cancel : undefined}
          onExportPartial={canExportPartial ? exportPartial : undefined}
          activeProviderLabel={activeProviderLabel}
          session={sess}
          railLive={railLive}
        />
        <RunSpendCard />
        {rateLimitDialogEl}
      </>
    )
  }

  if (state.status === 'error') {
    const errText = state.lastError ?? 'Unknown error.'
    const interrupted = errText === INTERRUPTED_RUN_MESSAGE
    // An interrupted run is offered Continue: its finished outputs are intact,
    // and the page — not a failing step — is what stopped it. So is one that
    // failed in Polish, which has no paused run to resume: the chronicle is
    // written, and starting again would pay for it twice.
    const continuePlan = interrupted || state.currentPhase === 'phase5_polish' ? planContinue(state) : null
    const { runEstimate, steps } = priced()
    const whoWrites = (
      <WhoWritesAgain
        session={previewSession}
        steps={steps}
        dollars={runEstimate?.totalDollars || null}
        readAfter={onServer && wrappedReads === 'reads' && !outputs.skipWrapped ? wrappedUsd() : 0}
      />
    )
    if (DESK) {
      return (
        <InHand writing>
          <ResumeRunBanner key={resumeBannerKey} onResume={resumeFromCheckpoint} disabled={beginning || running} />
          <RunStopped
            name={runName}
            error={errText}
            interrupted={interrupted}
            carryOn={continuePlan && { from: continuePlan.label, go: () => void continueInterrupted(continuePlan) }}
            busy={beginning}
            whoWrites={whoWrites}
            settled={writersKnown}
            onAgain={begin}
            onClear={actions.clearPage}
          />
        </InHand>
      )
    }
    return (
      <>
        {/* The checkpoint banner sat only on the idle view, so a run that
            stopped with work on disk — an auto-checkpointed failure, or a
            reload mid-run — told the user to resume from a banner they
            could only reach by pressing Reset first. It self-hides when
            there is nothing on disk, so it costs an error with no
            checkpoint nothing. */}
        <ResumeRunBanner key={resumeBannerKey} onResume={resumeFromCheckpoint} disabled={beginning || running} />
        <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            {interrupted ? 'Run interrupted' : 'Pipeline error'}
          </CardTitle>
          <CardDescription>
            {interrupted
              ? 'The page was reloaded or closed while the pipeline was running, and a run cannot outlive its page. If there is a Resume banner above, it picks up where the run stopped.'
              : 'The pipeline stopped. The full diagnostic below is safe to paste into Claude Code. Open the browser console (F12) for the raw SDK response object.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              className="absolute right-2 top-2 z-10"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(errText)
                  toast.success('Error copied to clipboard')
                } catch {
                  toast.error('Clipboard write failed')
                }
              }}
            >
              <Copy className="mr-1 h-4 w-4" />
              Copy
            </Button>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/50 p-4 pr-24 font-mono text-xs leading-relaxed">
              {errText}
            </pre>
          </div>
          {whoWrites}
          <div className="flex flex-wrap gap-2">
            {continuePlan && (
              <Button onClick={() => void continueInterrupted(continuePlan)} disabled={beginning}>
                <Play className="mr-1 h-4 w-4" />
                Continue from {continuePlan.label}
              </Button>
            )}
            <Button
              variant={continuePlan ? 'outline' : 'default'}
              onClick={begin}
              disabled={beginning || !writersKnown}
            >
              <Play className="mr-1 h-4 w-4" />
              {interrupted ? 'Start again from Phase 1' : 'Retry from Phase 1'}
            </Button>
            <Button variant="outline" onClick={actions.clearPage}>
              <RotateCcw className="mr-1 h-4 w-4" />
              Reset
            </Button>
          </div>
        </CardContent>
        </Card>
      </>
    )
  }

  // idle
  // First run: no cloud key configured means nothing below can work.
  // One panel with one primary action replaces a form that could only
  // fail. (noCloudKeys is null while unknown — configured users see the
  // form instantly rather than a setup flash.)
  if (noCloudKeys === true) {
    return (
      <>
        <FirstRunPanel />
        {rateLimitDialogEl}
      </>
    )
  }
  const { runEstimate, steps } = priced()

  return (
    <>
      <ResumeRunBanner key={resumeBannerKey} onResume={resumeFromCheckpoint} disabled={beginning || running} />
      <StartForm
        transcript={state.rawTranscript}
        onTranscript={(text) =>
          // What was chosen before there was one is about the one that comes.
          actions.setRawTranscript(text, !state.rawTranscript.trim() || isSameSession(state.rawTranscript, text) ? state : {})
        }
        played={state.played}
        onPlayed={actions.setPlayed}
        lore={{ documents: kb.length, chars: kbChars, reading: kbStatus === 'idle' || kbStatus === 'loading' }}
        session={previewSession}
        writersKnown={writersKnown}
        estimate={runEstimate}
        steps={steps}
        retry={retryState}
        running={running}
        onBegin={begin}
        server={
          onServer && {
            problem: onServer.problem,
            cannotBegin: onServer.cannotBegin,
            limitInSettings: server!.limitInSettings,
            outputs,
            onOutputs: setOutputs,
            funnyMoments: state.funnyMoments ?? '',
            onFunnyMoments: actions.setFunnyMoments,
            wrapped: { usd: wrappedUsd(), price: wrappedPrice },
          }
        }
      />
      {rateLimitDialogEl}
    </>
  )
}
