// The order a chronicle run goes in: ground, audit, stop for the DM's answers
// and the choice of outputs, then chronicle, polish, extras and condense; and
// the same from the middle, for a run resumed from its checkpoint.
//
// Nothing here knows where the run is hosted. A host passes a RunHost: where
// the run's state is saved, who hears its events, and what to do with the few
// things a user should be told. In the page that is useChronicleRun.ts; a
// server host runs the same functions with its own
// (engineering/decisions/0009-runs-survive-closing-the-browser.md).
//
// Every function either finishes its steps and says where the run now stands,
// or throws: what the phases threw, a cancel (AbortError) included, is the
// host's to handle, since only it knows how to pause a run and tell the user.

import type { Played } from '../../contracts/playedSession.js'
import type { PersonasDocument } from '../../personas/types.js'
import type { SessionLedgerState } from '../../contracts/sessionLedger.js'
import { getGlossary } from '../corrections/glossary.js'
import { getAliasIndex } from '../lore/aliasIndexClient.js'
import { resolvePersonaTemplates, type PersonaTemplates } from '../personas/selectedPersona.js'
import type { ModelReplaced } from '../platform/runEvents.js'
import { computeCondenseTarget, countWords } from '../platform/wordCount.js'
import { isLocalProvider } from '../providers/providers/settings.js'
import { meetSpeakers } from '../providers/speakerNames.js'
import { getRouting } from '../routing/routing.js'
import {
  autoResolveSession,
  buildSession,
  chunkSizeForSessionPhase,
  isSessionCurrent,
  type RunSession,
} from '../routing/sessions.js'
import { shorterVersionsOwed, type ContinueResume } from './continuePlan.js'
import { truncateAtLineBoundary, type TruncationResult } from './devTruncate.js'
import {
  runPhase1,
  runPhase2,
  runPhase3,
  runPhase4,
  runPhase5Polish,
  runPhase6,
  unknownNamesInRecap,
  type PipelineCallbacks,
} from './pipeline.js'
import type { PipelineEvent } from './pipelineEvents.js'
import type { ResumeAction } from './resumeFlow.js'
import type { Phase1InputSnapshot, RunCheckpoint } from './runCheckpoint.js'
import { computeRunFingerprint } from './runFingerprint.js'
import { fetchRunSettings } from './runSettings.js'
import type { RunSettings } from '../platform/settingsInForce.js'
import type { KBDocument } from '../lore/kbDocument.js'
import {
  DEFAULT_OUTPUT_SELECTION,
  hasCondensedVersion,
  toAsk,
  type CondenseOutput,
  type DMAnswers,
  type DMQuestion,
  type ExtrasOutput,
  type OutputSelection,
} from './types.js'

/** What a run holds while it goes, and a pause saves with it. One object per
 *  host, changed in place: the pacing dial moves while a phase is running. */
export type ActiveRun = {
  /** Names the checkpoint file; null when no run has one to delete. */
  id: string | null
  /** The providers and models resolved for the run; null on a local model. */
  session: RunSession | null
  /** Phase 1's chunks as first cut, so a resume after a glossary edit keeps
   *  the same boundaries. */
  inputSnapshot: Phase1InputSnapshot | null
  /** The inputs those boundaries came from, to notice such an edit. */
  fingerprint: string | null
  /** The rate-limit dialog's "slow down" dial. 1 is natural pacing. */
  safetyMultiplier: number
}

export function newActiveRun(): ActiveRun {
  return { id: null, session: null, inputSnapshot: null, fingerprint: null, safetyMultiplier: 1 }
}

export function newRunId(): string {
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** The run's saved state, as the sequence changes it. Which phase is running
 *  and how far it is come from the phases' own events. */
export type RunRecord = {
  reset: () => void
  /** What the run is made from, and when that session was played. */
  startFrom: (rawTranscript: string, played?: Played) => void
  /** The run goes by these from now on, whatever is typed on the page. */
  setIdentity: (identity: { campaign: string; sessionNumber: number }) => void
  completePhase1: (groundedTranscript: string) => void
  completePhase2: (audit: {
    questions: DMQuestion[]
    groundedTranscript: string
    sessionLedger?: SessionLedgerState
  }) => void
  completePhase3: (chronicle: string) => void
  completePhase4: (extras: ExtrasOutput) => void
  completePhase6: (condensed: CondenseOutput) => void
  markRunComplete: () => void
}

/** Things worth telling the user that are not a phase's own event. */
export type RunNotice =
  /** The routing was resolved again; its warnings have not been shown. */
  | { type: 'session'; session: RunSession | null }
  /** Dev test mode cut the transcript, or did not (null). */
  | { type: 'transcript_cut'; cut: TruncationResult | null }
  | { type: 'condensed'; condensed: CondenseOutput; targetWordCount: number }
  /** `unknownNames` are names the recap uses and the chronicle does not. */
  | { type: 'quick_recap'; written: boolean; unknownNames: string[] }
  /** The dice read for a chronicle did not go along to its Reforge. */
  | { type: 'dice_stayed'; why: string }
  | ({ type: 'model_replaced' } & ModelReplaced)

/** Something to check in the result that the run's state does not hold. A run
 *  nobody is watching keeps these for the page that opens it. */
export type KeptWord = { event: PipelineEvent } | { notice: RunNotice }

export type RunHost = {
  run: ActiveRun
  record: RunRecord
  /** Where the phases report, with the signal that stops them. */
  callbacks: PipelineCallbacks
  notify: (notice: RunNotice) => void
  kb: KBDocument[]
  personas: () => PersonasDocument
}

/** Where a finished stretch of steps leaves the run. */
export type RunStop =
  | { at: 'questions'; count: number }
  | { at: 'done' }

/** A step resumed part-way: where to pick up, and the chunk size the paused
 *  run used, so the boundaries line up even on another provider or tier. */
type PartWay = { startChunkIndex: number; chunkSizeChars: number | undefined }

/** The routing a run resolved for one phase, as the options every `runPhaseN` takes. */
function sessionPhaseArgs(session: RunSession | null, phase: keyof RunSession['phases']) {
  return {
    model: session?.phases[phase].model,
    phaseTarget: session?.phases[phase].phaseTarget,
    cloudProvider: session?.phases[phase].cloudProvider,
    geminiTier: session?.phases[phase].geminiTier,
    geminiPaidOnlyModels: session?.geminiPaidOnlyModels,
    allPhasesFast: session?.allPhasesFast,
  }
}

/**
 * The routing for a step asked for on its own: the chosen outputs, Condense,
 * Extras. `current` is the session the host holds; it is read again from the
 * saved settings when there is none (the page was reloaded) or the settings
 * have been saved since, so a step set to a local model runs there. With no
 * session to be had it throws, so a step never goes to a default provider
 * instead. Null means the whole app is set to a local model.
 */
export async function sessionForStep(current: RunSession | null): Promise<RunSession | null> {
  if (current && isSessionCurrent(current)) return current
  if (isLocalProvider()) return null
  const session = await autoResolveSession()
  if (!session) throw new Error('No cloud API key configured. Add one in the Settings tab.')
  return session
}

/** What decides Phase 1's chunk boundaries, as it stands now. */
async function fingerprintInputs(rawTranscript: string, settings: RunSettings): Promise<string | null> {
  return computeRunFingerprint({
    rawTranscript,
    glossary: await getGlossary(),
    aliasIndex: settings.phase1AliasHints ? await getAliasIndex() : null,
    phase1AliasHints: settings.phase1AliasHints,
  })
}

/** The fingerprint now, when the glossary, alias index or alias setting has
 *  changed since a run was paused in Phase 1; null when nothing moved. */
export async function inputsChangedSince(checkpoint: RunCheckpoint): Promise<string | null> {
  if (!checkpoint.runFingerprint || checkpoint.progress.phase !== 1) return null
  const now = await fingerprintInputs(checkpoint.refinementState.rawTranscript, await fetchRunSettings())
  return now && now !== checkpoint.runFingerprint ? now : null
}

// ---- The steps -------------------------------------------------------------

async function ground(
  host: RunHost,
  session: RunSession | null,
  settings: RunSettings,
  rawTranscript: string,
  from?: PartWay & { priorPartial?: string; inputSnapshot?: Phase1InputSnapshot },
): Promise<string> {
  await meetSpeakers(rawTranscript)
  return runPhase1({
    rawTranscript,
    kb: host.kb,
    callbacks: host.callbacks,
    ...sessionPhaseArgs(session, 'phase1'),
    safetyMultiplier: () => host.run.safetyMultiplier,
    disableThinkingOnGrounding: settings.disableThinkingOnGrounding,
    phase1AliasHints: settings.phase1AliasHints,
    // Not called when the chunks come from a saved snapshot, which stays.
    onInputSnapshot: (snapshot) => {
      host.run.inputSnapshot = snapshot
    },
    ...from,
  })
}

/** Phase 2 on a grounded transcript, which leaves the run at the DM's
 *  questions. */
async function audit(
  host: RunHost,
  session: RunSession | null,
  rawTranscript: string,
  groundedTranscript: string,
): Promise<RunStop> {
  await meetSpeakers(rawTranscript, groundedTranscript)
  const found = await runPhase2({
    kb: host.kb,
    rawTranscript,
    groundedTranscript,
    callbacks: host.callbacks,
    ...sessionPhaseArgs(session, 'phase2'),
    safetyMultiplier: () => host.run.safetyMultiplier,
  })
  host.record.completePhase2(found)
  return { at: 'questions', count: toAsk(found.questions).length }
}

/** The way back in for a run that died after Phase 1. Like every way in, it
 *  puts the run's settings in force first, its spending limit among them. */
export async function auditTranscript(
  host: RunHost,
  session: RunSession | null,
  rawTranscript: string,
  groundedTranscript: string,
): Promise<RunStop> {
  await fetchRunSettings()
  return audit(host, session, rawTranscript, groundedTranscript)
}

/** Phase 5, on the model that wrote the chronicle: a smoothing pass on a local
 *  one, a pass-through on a cloud model. */
async function polish(
  host: RunHost,
  session: RunSession | null,
  chronicle: string,
  personaTemplate?: string,
): Promise<string> {
  const polished = await runPhase5Polish({
    chronicle,
    kb: host.kb,
    callbacks: host.callbacks,
    phaseTarget: session?.phases.phase3.phaseTarget,
    personaTemplate,
    safetyMultiplier: () => host.run.safetyMultiplier,
  })
  if (polished !== chronicle) host.record.completePhase3(polished)
  return polished
}

/** Phase 4. Reads the grounded transcript, not the chronicle, so it can run
 *  without one. */
export async function writeExtras(
  host: RunHost,
  session: RunSession | null,
  settings: RunSettings,
  source: { groundedTranscript: string; dmAnswers: DMAnswers; funnyMoments?: string },
  from?: PartWay & { priorExtras?: ExtrasOutput },
): Promise<void> {
  const extras = await runPhase4({
    kb: host.kb,
    groundedTranscript: source.groundedTranscript,
    dmAnswers: source.dmAnswers,
    callbacks: host.callbacks,
    ...sessionPhaseArgs(session, 'phase4'),
    safetyMultiplier: () => host.run.safetyMultiplier,
    thinkingOn: settings.perPhaseThinking.phase4,
    reassembleQuotes: settings.reassembleQuotes,
    funnyMoments: source.funnyMoments,
    ...from,
  })
  host.record.completePhase4(extras)
}

/** What Condense is asked for, and what it already wrote for this chronicle. */
type CondensePlan = {
  /** The condensed version's length, as a share of the chronicle; null when
   *  only a quick recap is wanted. */
  percentage: number | null
  quickRecap: boolean
  written: CondenseOutput | null
}

/** Phase 6: the condensed version, the quick recap, or both. The condensed
 *  version is recorded before the recap starts, so a run stopped between the
 *  two does not pay for it again. */
export async function condense(
  host: RunHost,
  session: RunSession | null,
  settings: RunSettings,
  source: {
    chronicle: string
    dmAnswers: DMAnswers
    campaign: string
    sessionNumber: number
    personaTemplates: PersonaTemplates['phase6']
  },
  plan: CondensePlan,
): Promise<void> {
  const common = {
    chronicle: source.chronicle,
    dmAnswers: source.dmAnswers,
    campaign: source.campaign,
    sessionNumber: source.sessionNumber,
    callbacks: host.callbacks,
    ...sessionPhaseArgs(session, 'phase6'),
    safetyMultiplier: () => host.run.safetyMultiplier,
    thinkingOn: settings.perPhaseThinking.phase6,
  }
  let output = plan.written
  if (plan.percentage !== null) {
    const targetWordCount = computeCondenseTarget(countWords(source.chronicle), plan.percentage)
    const condensed = await runPhase6({
      ...common,
      kb: host.kb,
      personaTemplates: source.personaTemplates,
      retrieveVaultKb: settings.retrieveVaultKb,
      aliasIndex: await getAliasIndex(),
      targetWordCount,
    })
    output = output?.quickRecap ? { ...condensed, quickRecap: output.quickRecap } : condensed
    host.record.completePhase6(output)
    host.notify({ type: 'condensed', condensed, targetWordCount })
  }
  if (plan.quickRecap) {
    // A recap is plain facts: no persona's voice, and no lore to add from.
    const quickRecap = await runPhase6({ ...common, kb: [], format: 'quickRecap' })
    const written = hasCondensedVersion(quickRecap)
    if (written) {
      output = { narrative: '', bulletPoints: [], ...output, quickRecap }
      host.record.completePhase6(output)
    }
    host.notify({ type: 'quick_recap', written, unknownNames: unknownNamesInRecap(source.chronicle, quickRecap) })
  }
}

// ---- The run ---------------------------------------------------------------

/** A new run, from the transcript to the DM's questions. It keeps the campaign
 *  and session it began with; with no campaign it has neither, so it can still
 *  be given both. */
export async function groundAndAudit(
  host: RunHost,
  begun: { rawTranscript: string; played?: Played; campaign: string; sessionNumber: number },
): Promise<RunStop> {
  const { run, record } = host
  record.reset()
  // Read once per run. A failed read gives the defaults.
  const settings = await fetchRunSettings()
  // Dev test mode cuts the transcript before Phase 1 sees it, so every phase
  // runs end to end on the cut text at a fraction of a full session's cost.
  let { rawTranscript } = begun
  let cut: TruncationResult | null = null
  if (settings.devTestMode.enabled) {
    const result = truncateAtLineBoundary(rawTranscript, settings.devTestMode.maxChars)
    rawTranscript = result.text
    if (result.truncated) cut = result
  }
  host.notify({ type: 'transcript_cut', cut })
  record.startFrom(rawTranscript, begun.played)
  if (begun.campaign.trim()) record.setIdentity({ campaign: begun.campaign, sessionNumber: begun.sessionNumber })
  // Before the first chunk goes out, so a pause can save it.
  run.inputSnapshot = null
  run.fingerprint = await fingerprintInputs(rawTranscript, settings)
  const grounded = await ground(host, run.session, settings, rawTranscript)
  record.completePhase1(grounded)
  return audit(host, run.session, rawTranscript, grounded)
}

/** Everything after the DM's questions: what to write, and from what. */
type OutputPlan = {
  /** Read once, before the first step, so a persona edited while the chronicle
   *  is being written does not change the voice of what follows it. */
  personaTemplates: PersonaTemplates
  groundedTranscript: string
  dmQuestions: DMQuestion[]
  dmAnswers: DMAnswers
  sessionLedger?: SessionLedgerState
  funnyMoments?: string
  campaign: string
  sessionNumber: number
  /** Write it (from part-way through), polish one cut short, or use the one
   *  there is ('' when there is none and none was asked for). */
  chronicle:
    | { do: 'write'; from?: PartWay & { priorPartial?: string } }
    | { do: 'polish' | 'keep'; text: string }
  extras: { from?: PartWay & { priorExtras?: ExtrasOutput } } | null
  condense: CondensePlan | null
}

/** Chronicle, Polish, Extras, Condense: only the planned ones call a model. */
async function writeOutputs(
  host: RunHost,
  session: RunSession | null,
  settings: RunSettings,
  plan: OutputPlan,
): Promise<RunStop> {
  await meetSpeakers(plan.groundedTranscript)
  let chronicle: string
  if (plan.chronicle.do === 'write') {
    const raw = await runPhase3({
      groundedTranscript: plan.groundedTranscript,
      dmQuestions: plan.dmQuestions,
      dmAnswers: plan.dmAnswers,
      kb: host.kb,
      sessionLedger: plan.sessionLedger,
      campaign: plan.campaign,
      sessionNumber: plan.sessionNumber,
      callbacks: host.callbacks,
      ...sessionPhaseArgs(session, 'phase3'),
      personaTemplates: plan.personaTemplates.phase3,
      safetyMultiplier: () => host.run.safetyMultiplier,
      retrieveVaultKb: settings.retrieveVaultKb,
      aliasIndex: await getAliasIndex(),
      ...plan.chronicle.from,
    })
    host.record.completePhase3(raw)
    chronicle = await polish(host, session, raw, plan.personaTemplates.phase5)
  } else if (plan.chronicle.do === 'polish') {
    chronicle = await polish(host, session, plan.chronicle.text, plan.personaTemplates.phase5)
  } else {
    chronicle = plan.chronicle.text
  }
  if (plan.extras) await writeExtras(host, session, settings, plan, plan.extras.from)
  // Condense reads the chronicle, so with none there is nothing to condense.
  if (plan.condense && chronicle.trim()) {
    await condense(host, session, settings, {
      chronicle,
      dmAnswers: plan.dmAnswers,
      campaign: plan.campaign,
      sessionNumber: plan.sessionNumber,
      personaTemplates: plan.personaTemplates.phase6,
    }, plan.condense)
  }
  host.record.markRunComplete()
  return { at: 'done' }
}

function condensePlan(
  selection: OutputSelection,
  done?: Pick<ContinueResume, 'condensedDone' | 'quickRecapDone' | 'condensed'>,
): CondensePlan | null {
  const percentage = selection.condensed && !done?.condensedDone ? selection.condensePercentage : null
  const quickRecap = selection.quickRecap === true && !done?.quickRecapDone
  return percentage !== null || quickRecap ? { percentage, quickRecap, written: done?.condensed ?? null } : null
}

/** The outputs the user picked, once the DM's questions are settled. `done`
 *  is what an interrupted run had already finished, which is not written
 *  again. */
export async function writeChosenOutputs(
  host: RunHost,
  source: Pick<
    OutputPlan,
    'groundedTranscript' | 'dmQuestions' | 'dmAnswers' | 'sessionLedger' | 'funnyMoments' | 'campaign' | 'sessionNumber'
  >,
  selection: OutputSelection,
  done?: ContinueResume,
): Promise<RunStop> {
  const personaTemplates = resolvePersonaTemplates(host.personas())
  const settings = await fetchRunSettings()
  const session = await sessionForStep(host.run.session)
  if (session !== host.run.session) host.notify({ type: 'session', session })
  host.run.session = session

  const written = done?.chronicle ?? ''
  let chronicle: OutputPlan['chronicle'] = { do: 'keep', text: written }
  if (selection.chronicle && !written.trim()) chronicle = { do: 'write' }
  else if (selection.chronicle && done?.polishPending) chronicle = { do: 'polish', text: written }
  return writeOutputs(host, session, settings, {
    ...source,
    personaTemplates,
    chronicle,
    extras: selection.extras && !done?.extrasDone ? {} : null,
    condense: condensePlan(selection, done),
  })
}

/** Who a resumed run calls, and whose chunk sizes it keeps. */
export type ResumeSessions = {
  /** The provider in force now, so a run paused on a spent quota can go on
   *  with another key. Null on a local model. */
  session: RunSession | null
  /** The paused run's own, for its chunk sizes only. */
  paused: RunSession | null
  /** Set when the two differ, as names to show. */
  switched: { from: string; to: string } | null
}

/** Hold what a paused run was saved with, before anything can fail, so that
 *  stopping it again at any point saves it again: Phase 1 reports its chunks
 *  only when it cuts them itself. The id is the paused run's own, so the next
 *  pause overwrites its file rather than leaving a second one. */
export function takeUpPausedRun(run: ActiveRun, checkpoint: RunCheckpoint): void {
  run.id = checkpoint.runId
  run.safetyMultiplier = checkpoint.safetyMultiplier
  run.fingerprint = checkpoint.runFingerprint ?? null
  run.inputSnapshot = checkpoint.inputSnapshot ?? null
}

/** Resolve a resumed run's providers. Null when none is chosen, which only
 *  the user can put right. */
export async function sessionsForResume(host: RunHost, checkpoint: RunCheckpoint): Promise<ResumeSessions | null> {
  const now = await getRouting()
  if (isLocalProvider()) return { session: null, paused: null, switched: null }
  const provider = now.lastSelectedProvider
  if (!provider) return null
  const session = await buildSession(provider, { geminiTier: now.geminiTier })
  host.run.session = session
  host.notify({ type: 'session', session })

  const then = checkpoint.routing
  const before = then.lastSelectedProvider
  if (!before) return { session, paused: null, switched: null }
  let paused: RunSession | null = null
  try {
    // dryRun: reading the paused run's sizes must not make its provider the
    // chosen one again.
    paused = await buildSession(before, { geminiTier: then.geminiTier, routingOverride: then, dryRun: true })
  } catch (err) {
    // Its profile may be gone. The current sizes are the best left, and the
    // boundaries may then drift.
    console.warn('[resume] could not rebuild originalSession; chunk boundaries may drift:', err)
  }
  const name = (p: string, tier: string | undefined) => (tier ? `${p} / ${tier}` : p)
  const same = before === provider && (then.geminiTier ?? 'auto') === (now.geminiTier ?? 'auto')
  return {
    session,
    paused,
    switched: same ? null : { from: name(before, then.geminiTier), to: name(provider, now.geminiTier) },
  }
}

/** Carry a paused run on from its saved chunk, through the steps that were
 *  still to come, on the campaign, session and length it was saved with. */
export async function resumeRun(
  host: RunHost,
  checkpoint: Pick<RunCheckpoint, 'refinementState' | 'inputSnapshot'>,
  action: ResumeAction,
  { session, paused, chunkSizeChars }: Pick<ResumeSessions, 'session' | 'paused'> & {
    /** The size the paused phase was cut to, from a host that kept it. */
    chunkSizeChars?: number
  },
): Promise<RunStop> {
  const state = checkpoint.refinementState
  // Older checkpoints may not carry the choice of outputs. One that still has
  // Condense to do was then after the condensed version, at the usual length.
  const saved: Partial<OutputSelection> | undefined = state.outputSelection
  const selection = { ...DEFAULT_OUTPUT_SELECTION, condensed: true, ...saved }
  const personaTemplates = resolvePersonaTemplates(host.personas())
  const settings = await fetchRunSettings()
  const partWay = (phase: 'phase1' | 'phase3' | 'phase4'): PartWay => ({
    startChunkIndex: action.startChunkIndex,
    chunkSizeChars: chunkSizeChars ?? (paused ? chunkSizeForSessionPhase(paused, phase) : undefined),
  })

  if (action.phase === 1) {
    const grounded = await ground(host, session, settings, state.rawTranscript, {
      ...partWay('phase1'),
      priorPartial: action.priorPartial,
      // The chunks as cut before the pause. Without them (paused before the
      // first chunk) Phase 1 cuts the raw transcript again.
      inputSnapshot: checkpoint.inputSnapshot,
    })
    host.record.completePhase1(grounded)
    return audit(host, session, state.rawTranscript, grounded)
  }
  // Grounding is finished, so the audit runs from its start.
  if (action.phase === 2) return audit(host, session, state.rawTranscript, state.groundedTranscript)
  const owed = shorterVersionsOwed({ outputSelection: selection, condensed: state.condensed })
  return writeOutputs(host, session, settings, {
    personaTemplates,
    groundedTranscript: state.groundedTranscript ?? '',
    dmQuestions: state.dmQuestions ?? [],
    dmAnswers: state.dmAnswers,
    sessionLedger: state.sessionLedger,
    funnyMoments: state.funnyMoments,
    campaign: state.campaign,
    sessionNumber: state.sessionNumber,
    chronicle:
      action.phase === 3
        ? {
            do: 'write',
            from: { ...partWay('phase3'), priorPartial: action.priorPartial },
          }
        : { do: 'keep', text: state.chronicle ?? '' },
    extras:
      action.phase === 4
        ? { from: { ...partWay('phase4'), priorExtras: action.priorExtras } }
        : action.afterPhases.includes(4) ? {} : null,
    condense:
      action.phase === 6
        ? condensePlan(selection, { condensedDone: !owed.condensed, quickRecapDone: !owed.quickRecap, condensed: state.condensed })
        : action.afterPhases.includes(6) ? condensePlan(selection) : null,
  })
}
