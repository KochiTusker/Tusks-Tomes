// The server as a run's host: it gives the engine in shared/engine/ what the
// page gives it (settings, a store, the app's routes, somewhere to report) and
// takes a saved run from wherever it stands to its next stop.
//
// Loaded with the first run, not with the server: it brings in the whole engine.

import { AsyncLocalStorage } from 'node:async_hooks'
import { readCampaignList, withIdHere } from '../../../platform/campaigns.js'
import type { ReforgeJob } from '../../../../shared/contracts/jobs.js'
import type { PersonasDocument } from '../../../../shared/personas/types.js'
import { toKbDocument, type KBDocument, type LoreDocumentReply } from '../../../../shared/engine/lore/kbDocument.js'
import { LS_LORE_CAMPAIGN, loreUrl } from '../../../../shared/engine/lore/loreCampaign.js'
import type { PipelineEvent } from '../../../../shared/engine/pipeline/pipelineEvents.js'
import { readPlayed } from '../../../../shared/contracts/playedSession.js'
import { getAliasIndex } from '../../../../shared/engine/lore/aliasIndexClient.js'
import { hasResumableWork, reforgeRouting, runReforge, validateReforge, withKeptCondensed, type ReforgeInput } from '../../../../shared/engine/pipeline/reforge.js'
import { planResumeAction } from '../../../../shared/engine/pipeline/resumeFlow.js'
import { asBilled, cloudPhases, defaultRunLimit, estimateMomentsCost, estimatePhases, stepsFor } from '../../../../shared/engine/pipeline/runEstimate.js'
import {
  auditTranscript,
  groundAndAudit,
  resumeRun,
  writeChosenOutputs,
  type KeptWord,
  type RunHost,
  type RunRecord,
} from '../../../../shared/engine/pipeline/runSequence.js'
import { fetchRunSettings } from '../../../../shared/engine/pipeline/runSettings.js'
import { unknownNamesInRecap } from '../../../../shared/engine/pipeline/pipeline.js'
import { readingPrice } from '../../../../shared/engine/pipeline/readingPrice.js'
import { notCovered, type ReadingPrice } from '../../../../shared/wrapped/readingYes.js'
import { isWorthChecking } from '../../../../shared/engine/pipeline/condenseChecks.js'
import { getClaudeFailsafeEnabled } from '../../../../shared/engine/guardrails/claudeFailsafe.js'
import { buildMarkdown } from '../../../../shared/engine/pipeline/chronicleMarkdown.js'
import { readyToShare } from '../../../../shared/engine/pipeline/readyToShare.js'
import { missingLinesAfter, fallbackFrom, libraryOutputs, refusalFrom, recordsAtStart, runChanges } from '../../../../shared/engine/pipeline/runState.js'
import { initialRefinementState, toAsk, type PhaseId, type RefinementState } from '../../../../shared/engine/pipeline/types.js'
import { apiJson } from '../../../../shared/engine/platform/apiClient.js'
import { MODEL_REPLACED_EVENT, type ModelReplaced } from '../../../../shared/engine/platform/runEvents.js'
import {
  appFetch,
  createRunContext,
  setRunContextResolver,
  type RunContext,
  type RunStore,
} from '../../../../shared/engine/platform/runContext.js'
import {
  ALL_CLOUD_KEY_OPTIONS,
  fetchConfiguredCloudKeyOptions,
} from '../../../../shared/engine/providers/cloudKeys.js'
import { LONGEST_ANSWER_MS, LS_RUN_SPEND } from '../../../../shared/engine/providers/constants.js'
import { buildLiveRateResolver, type LiveRateResolver } from '../../../../shared/engine/providers/liveRates.js'
import { getOpenRouterCatalogue } from '../../../../shared/engine/providers/openrouterModelsClient.js'
import { settingsInForce } from '../../../../shared/engine/platform/settingsInForce.js'
import { ensureProvidersInitialized } from '../../../../shared/engine/providers/providers/index.js'
import { isLocalProvider } from '../../../../shared/engine/providers/providers/settings.js'
import { getRunSpend, meteredDollars, setSpendRates, startRunSpend } from '../../../../shared/engine/providers/spendMeter.js'
import { getRouting } from '../../../../shared/engine/routing/routing.js'
import type { OtherAi } from '../../../../shared/contracts/madeWrapped.js'
import { autoResolveSession, buildSession, requireShownWriters, sessionOn, wrappedSession, type RunSession } from '../../../../shared/engine/routing/sessions.js'
import { cliFailureReply, type OwnCall } from '../../../platform/cliSubscription.js'
import { startJob, type StatusJob } from '../../../platform/statusLines.js'
import { nextStep, nextStepOfFollowUp } from './nextStep.js'
import { NO_TRANSCRIPT, isFollowUp, type SavedRun } from './savedRun.js'

type CliCall = (req: { model?: string; prompt?: string; system?: string; signal?: AbortSignal }, own: OwnCall) => Promise<object>

/** What the server lends every run. */
export type HostParts = {
  /** The app's own routes. */
  api: typeof fetch
  claudeCode: CliCall
  codex: CliCall
}

/** What engine code is lent while it works for one run, or for one piece of
 *  work that is no run. */
type Work = {
  saved: Pick<SavedRun, 'store' | 'settings' | 'limitUsd' | 'toTell'>
  /** The local model's sign-in: held in memory, never in the run's file. */
  localAuth: unknown
  /** Saved state changed. */
  changed: () => void
  /** Resolves once the run's work so far is on disk; rejects when it cannot
   *  be kept, and then no more is paid for. */
  onDisk: () => Promise<void>
}

/** One run as the host is given it. */
export type HostedRun = Work & { saved: SavedRun }

/** A run that cannot start until the user puts something right. */
export class NotReady extends Error {}

/** It costs what nobody said yes to. */
export class NotAgreed extends NotReady {}

class CutDifferently extends Error {}

/** How much slower a run goes once its provider has said to slow down. */
const SLOWED_PACE = 3

// Which run a piece of engine code belongs to, followed through every await.
// Outside a run there is no answer, so nothing can borrow another run's.
const running = new AsyncLocalStorage<RunContext>()
setRunContextResolver(() => {
  const context = running.getStore()
  if (!context) throw new Error('Run code was called on the server outside a run.')
  return context
})

function storeFor({ saved, localAuth, changed }: Work): RunStore {
  return {
    get<T>(key: string, fallback: T): T {
      const value = saved.store[key]
      if (value === undefined) return fallback
      if (key === 'provider_settings' && localAuth) return { ...(value as object), auth: localAuth } as T
      return value as T
    },
    set(key, value) {
      saved.store[key] = value
      if (key === LS_RUN_SPEND) changed()
    },
    getRaw(key) {
      const value = saved.store[key]
      return typeof value === 'string' ? value : null
    },
    setRaw(key, value) {
      saved.store[key] = value
    },
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status })

/** The CLIs are called here rather than through their routes, which belong to
 *  the page that asked. The answers are the routes' own. */
async function askCli(call: CliCall, init: RequestInit | undefined): Promise<Response> {
  const signal = init?.signal ?? undefined
  try {
    return json(await call({ ...JSON.parse(String(init?.body)), signal }, { timeoutMs: LONGEST_ANSWER_MS, quiet: true }))
  } catch (err) {
    if (signal?.aborted) throw err
    const { status, body } = cliFailureReply(err)
    return json(body, status)
  }
}

/** Run some engine code as part of `job`. */
const within = <T>(parts: HostParts, job: HostedRun, work: () => Promise<T>): Promise<T> => running.run(contextFor(parts, job), work)

function contextFor(parts: HostParts, job: Work): RunContext {
  const { saved } = job
  const fetchForRun = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = String(input)
    if (path === '/api/claude-code/generate') return askCli(parts.claudeCode, init)
    if (path === '/api/codex/generate') return askCli(parts.codex, init)
    // The run keeps the settings it started with, and its limit always stands.
    if (path === '/api/settings') return json({ ...saved.settings, runSpendCapUsd: saved.limitUsd })
    return parts.api(path, init)
  }
  return createRunContext({
    store: storeFor(job),
    fetch: fetchForRun as typeof fetch,
    beforeCall: async () => {
      if (!(settingsInForce().runSpendCapUsd > 0)) throw new Error('This run has no spending limit in force, so it was paused.')
      await job.onDisk()
    },
    // Nobody is listening; the run's own state says what happened. A model that
    // gave way to another is kept for the page that opens the run, once.
    announce: (event, detail) => {
      if (event !== MODEL_REPLACED_EVENT) return
      const notice = { type: 'model_replaced' as const, ...(detail as ModelReplaced) }
      const said = (saved.toTell ?? []).some(
        (word) => 'notice' in word && word.notice.type === 'model_replaced' && word.notice.from === notice.from,
      )
      if (said) return
      saved.toTell = [...(saved.toTell ?? []), { notice }]
      job.changed()
    },
    diagnostics: { log: () => {}, keepBlockedChunks: () => false },
  })
}

// ---- Before a run ----------------------------------------------------------

async function readLore(): Promise<KBDocument[]> {
  const reply = await apiJson<{ found?: boolean; documents?: LoreDocumentReply[] }>(loreUrl('/api/lore/documents'), {
    errorMode: 'json',
  })
  return reply.found ? (reply.documents ?? []).map(toKbDocument) : []
}

type CloudPhases = ReturnType<typeof cloudPhases>

/** The cloud models this run still has a use for. */
function phasesUsed({ kind, run, reforge }: SavedRun): CloudPhases {
  if (reforge) return reforgeRouting(reforge.config)
  if (!run.session) return {}
  if (!isFollowUp(kind)) return cloudPhases(run.session)
  return cloudPhases(run.session, [kind === 'extras' ? 'phase4_extras' : 'phase6_condense'])
}

/** Whether an API key may pay for any of it: a phase of its own, or the model
 *  that redoes what Claude Code refuses. */
function paysByTheToken(phases: CloudPhases): boolean {
  const providers = Object.values(phases).map((p) => p.provider)
  if (providers.includes('gemini') || providers.includes('openrouter')) return true
  return providers.includes('claudeCode') && getClaudeFailsafeEnabled()
}

/** Current prices for a run that pays by the token; the built-in table stands
 *  when the list cannot be read. */
async function loadRates(phases: CloudPhases): Promise<LiveRateResolver | null> {
  if (!paysByTheToken(phases)) return null
  const rates = buildLiveRateResolver((await getOpenRouterCatalogue()).models)
  setSpendRates(rates)
  return rates
}

/** What the run should cost: the steps for what was ticked, and no others. */
async function likelyCost(saved: SavedRun, phases: CloudPhases) {
  const { rawTranscript, groundedTranscript, chronicle, outputSelection } = saved.progress
  const whole = !saved.reforge && !isFollowUp(saved.kind)
  const steps: string[] = stepsFor(outputSelection)
  const priced = whole ? Object.fromEntries(Object.entries(phases).filter(([phase]) => steps.includes(phase))) : phases
  const liveRates = await loadRates(phases)
  const source = rawTranscript || groundedTranscript || chronicle
  return estimatePhases(saved.run.session ? asBilled(saved.run.session, priced) : priced, {
    transcriptChars: source.length,
    transcript: source,
    chronicleChars: chronicle.length || undefined,
    kbChars: (await readLore()).reduce((n, d) => n + d.text.length, 0),
    liveRates,
    models: liveRates ? (await getOpenRouterCatalogue()).models : [],
    settings: saved.settings,
  })
}

/** Say which key is missing now, rather than after the first call fails. */
async function requireKeys(phases: CloudPhases): Promise<void> {
  const ready = await fetchConfiguredCloudKeyOptions()
  for (const phase of Object.values(phases)) {
    const fits = (o: (typeof ALL_CLOUD_KEY_OPTIONS)[number]) =>
      o.provider === phase.provider &&
      (o.provider !== 'gemini' || !phase.tier || phase.tier === 'auto' || o.geminiTier === phase.tier)
    if (ready.some(fits)) continue
    const { short, provider } = ALL_CLOUD_KEY_OPTIONS.find(fits)!
    throw new NotReady(
      provider === 'claudeCode' || provider === 'codex'
        ? `This run uses ${short}, which is not set up. Set it up in Settings, then try again.`
        : `Add your ${short} API key in Settings, then try again. This run uses it.`,
    )
  }
}

async function chooseSession(resuming: boolean, writers?: string): Promise<RunSession | null> {
  if (isLocalProvider()) return null
  if (writers !== undefined) {
    await requireShownWriters(writers).catch((err: Error) => {
      throw new NotReady(err.message)
    })
  }
  // A resumed run goes to the provider chosen in Settings now and to no other,
  // even when its key has gone and another's is there.
  const routing = resuming ? await getRouting() : null
  const session = routing?.lastSelectedProvider
    ? await buildSession(routing.lastSelectedProvider, { geminiTier: routing.geminiTier })
    : await autoResolveSession()
  if (!session) throw new NotReady('No cloud API key configured. Add one in the Settings tab.')
  // A copy: the engine re-reads the routing for a session it built itself once
  // that has been saved again, and this run keeps what it started with.
  return JSON.parse(JSON.stringify(session)) as RunSession
}

/** Fix what a run goes by: its providers and models, and its spending limit.
 *  At Start and at each Resume, which is how a run paused on a spent allowance
 *  or its limit goes on with another key or a higher limit. */
export function prepareRun(
  parts: HostParts,
  job: HostedRun,
  { limitInSettings, resuming, writers }: { limitInSettings: number; resuming: boolean; writers?: string },
): Promise<void> {
  const { saved } = job
  return within(parts, job, async () => {
    // Only the saving is left, which needs no key and costs nothing.
    if (saved.progress.status === 'done') return
    // A Reforge has its models of its own, from the first part to the last.
    if (saved.reforge) {
      const problem = validateReforge(reforgeInput(saved), saved.reforge.config)
      if (problem) throw new NotReady(problem)
    } else {
      saved.run.session = await chooseSession(resuming, writers)
    }
    const phases = phasesUsed(saved)
    await requireKeys(phases)
    const estimate = await likelyCost(saved, phases)
    const dollars = estimate?.totalDollars ?? 0
    saved.metered = paysByTheToken(phases)
    const likely = dollars * (saved.estimateFactor ?? 1)
    if (!resuming) startRunSpend(estimate ? dollars : null, estimate ? likely : null)
    saved.limitFromSettings = limitInSettings > 0
    if (saved.limitFromSettings) {
      saved.limitUsd = limitInSettings
      return
    }
    // Resume on a run that reached the limit Tomes chose allows as much again:
    // the user has seen what it spent, and pressed the button.
    const allowance = defaultRunLimit(likely)
    const spent = meteredDollars(getRunSpend())
    saved.limitUsd = spent >= saved.limitUsd ? spent + allowance : Math.max(saved.limitUsd, allowance)
  })
}

/** More was ticked while the questions were open: the limit Tomes chose grows
 *  to allow for it. One set in Settings stays as it is. */
export function allowForOutputs(parts: HostParts, job: HostedRun): Promise<void> {
  const { saved } = job
  return within(parts, job, async () => {
    if (saved.limitFromSettings || !saved.metered) return
    const dollars = (await likelyCost(saved, phasesUsed(saved)))?.totalDollars ?? 0
    saved.limitUsd = Math.max(saved.limitUsd, defaultRunLimit(dollars * (saved.estimateFactor ?? 1)))
  })
}

// ---- Beside the runs -------------------------------------------------------

/** Work on the Extras model that is no run: nothing of it is saved here, and
 *  one limit stands for all of it. */
export type Aside = {
  /** The model and route to use; null when that is a model on this computer. */
  session: RunSession | null
  /** Null when none of it is paid for by the token. */
  limitUsd: number | null
  /** The limit is the user's own, not one Tomes chose. */
  limitInSettings: boolean
  spentUsd: () => number
  /** The model that is no longer offered, and the one that answered instead. */
  replaced: () => ModelReplaced | null
  ask: <T>(work: () => Promise<T>) => Promise<T>
}

/** Work that nobody pressed anything for, once a chronicle is finished. */
export type Following = {
  /** What the chronicle cost, out of the same limit. */
  spentUsd: number
  /** What the user said yes to. */
  yes: ReadingPrice
}

/** Fix what it goes by, as prepareRun does for a run. `letters`: how much
 *  transcript it is about. `other`: not the AI chosen for Campaign Wrapped, or
 *  else for the Extras, but this one.
 *  `after`: nobody pressed anything, it follows a chronicle. */
export async function prepareAside(
  parts: HostParts,
  { store, localAuth, settings }: { store: SavedRun['store']; localAuth: unknown; settings: Record<string, unknown> },
  letters: number,
  other?: OtherAi,
  after?: Following,
): Promise<Aside> {
  const saved: Work['saved'] = { store, settings, limitUsd: 0 }
  const context = contextFor(parts, { saved, localAuth, changed: () => {}, onDisk: async () => {} })
  const ask: Aside['ask'] = (work) => running.run(context, work)
  return ask(async () => {
    await ensureProvidersInitialized()
    // Looking which model that is changes no choice of the user's.
    // With nobody there to see the cost, it is the AI chosen in Settings or none.
    const own = other ? await sessionOn(other) : await wrappedSession()
    const chosen = after && !own ? await getRouting() : null
    const session = own
      ? own
      : isLocalProvider()
        ? null
        : chosen?.lastSelectedProvider
          ? await buildSession(chosen.lastSelectedProvider, { geminiTier: chosen.geminiTier, dryRun: true })
          : await autoResolveSession({ dryRun: true })
    if (!session && !isLocalProvider()) throw new NotReady('No cloud API key configured. Add one in the Settings tab.')
    const phases = session ? cloudPhases(session, ['phase4_extras']) : {}
    await requireKeys(phases)
    const rates = await loadRates(phases)
    if (after && notCovered(after.yes, readingPrice(session, rates, settings))) {
      throw new NotAgreed('Your AI now costs more than you said yes to, so this session was not read for Campaign Wrapped. Tomes asks you about it on the Wrapped page.')
    }
    const dollars = (session && estimateMomentsCost(session, letters, rates, settings)?.totalDollars) ?? 0
    startRunSpend(null)
    const cap = Number(settings.runSpendCapUsd) || 0
    const left = cap - (after?.spentUsd ?? 0)
    if (cap > 0 && left <= 0 && paysByTheToken(phases)) throw new NotReady('Its chronicle used up your spending limit, so this session was not read.')
    if (cap > 0 && left > 0) settings.runSpendCapUsd = left
    saved.limitUsd = Number(settings.runSpendCapUsd) || defaultRunLimit(dollars)
    await fetchRunSettings()
    const replaced = () => {
      const word = saved.toTell?.find((w) => 'notice' in w && w.notice.type === 'model_replaced')
      return word && 'notice' in word && word.notice.type === 'model_replaced' ? { from: word.notice.from, to: word.notice.to } : null
    }
    return { session, replaced, limitUsd: paysByTheToken(phases) ? saved.limitUsd : null, limitInSettings: cap > 0, spentUsd: () => running.run(context, () => meteredDollars(getRunSpend())), ask }
  })
}

// ---- The run ---------------------------------------------------------------

/** What each step is called in the server's log. Fixed words only. */
const STEP_NAMES: Record<PhaseId, string> = {
  phase1_ground: 'correcting names',
  phase2_audit: 'checking for questions',
  phase3_chronicle: 'writing',
  phase5_polish: 'polishing',
  phase4_extras: 'collecting quotes and moments',
  phase6_condense: 'condensing',
}

/** One status line at a time, for the step the run is in. */
function stepLines(what: string) {
  let line: StatusJob | null = null
  return {
    start(phase: PhaseId, done: number, total: number) {
      line?.finish()
      line = startJob(`${what}, ${STEP_NAMES[phase]}`, { unit: 'parts' })
      line.progress(done, total)
    },
    progress: (done: number, total: number) => line?.progress(done, total),
    end(ok: boolean) {
      if (ok) line?.finish()
      else line?.fail()
      line = null
    },
  }
}

/** A finished chronicle's text file, under the same rules as a page's (the /save route).
 *  Without one the chronicle is still in the library, and the page that shows
 *  it next writes the file. */
async function saveTextFile(parts: HostParts, progress: RefinementState): Promise<Partial<RefinementState>> {
  const { campaign, sessionNumber, chronicle, extras, condensed, groundedTranscript, savedFile, savedFileMark, savedFileVariant } = progress
  if (!campaign.trim()) return {}
  try {
    // As Settings has it now: the run was given its own when it started.
    const settings = await parts.api('/api/settings')
    const playerNames = settings.ok && ((await settings.json()) as { sharePlayerNames?: boolean }).sharePlayerNames === true
    const content = buildMarkdown({
      campaign,
      sessionNumber,
      ...readyToShare({ chronicle, extras, condensed }, { playerNames, transcript: groundedTranscript }),
    })
    const res = await parts.api('/api/chronicle/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // A save cut off after this point finds its own file again.
      body: JSON.stringify({ campaign, sessionNumber, content, variant: savedFileVariant, ownPath: savedFile, ownMark: savedFileMark }),
    })
    const { path, mark, error } = (await res.json()) as { path?: string; mark?: string; error?: string }
    if (!res.ok || !path) throw new Error(error ?? `HTTP ${res.status}`)
    return { savedFile: path, savedFileMark: mark }
  } catch (err) {
    console.warn('[server-runs] the text file of a finished chronicle was not written:', (err as Error).message)
    return {}
  }
}

/** What a Reforge works from, but for the notes and settings it reads as it
 *  goes. */
function reforgeInput({ progress, reforge }: SavedRun): ReforgeInput {
  const { rawTranscript, groundedTranscript, dmQuestions, dmAnswers, campaign, sessionNumber } = progress
  const { chronicle, extras } = reforge!.before
  return { chronicle, rawTranscript, groundedTranscript, dmQuestions, dmAnswers, campaign, sessionNumber, kb: [], priorExtras: extras }
}

const asJson = (value: unknown) => JSON.stringify(value ?? null)

/** Put a finished chronicle in the library, once: a run that stopped between
 *  saving it there and noting so finds it again. */
async function saveToLibrary(
  parts: HostParts,
  saved: SavedRun,
  set: (change: Partial<RefinementState>) => void,
  // The campaign it was begun for, whichever is open by now.
  begunFor = saved.store[LS_LORE_CAMPAIGN] as string | undefined,
): Promise<void> {
  const { progress, createdAt } = saved
  const { campaign, sessionNumber, chronicle } = progress
  if (!chronicle.trim() || progress.savedChronicleId) return
  // The library answers with the id the campaign goes by here now.
  const { campaignId } = withIdHere((await readCampaignList()).campaigns, { campaignId: begunFor })
  const outputs = libraryOutputs(progress)
  type Entry = { id: string; createdAt: string; campaign: string; campaignId?: string; sessionNumber: number } & Partial<typeof progress>
  const { chronicles } = await apiJson<{ chronicles: Entry[] }>('/api/chronicle-library', { errorMode: 'json' })
  for (const e of chronicles) {
    const sameCampaign = campaignId ? e.campaignId === campaignId : e.campaign === campaign
    if (e.createdAt < createdAt || !sameCampaign || e.sessionNumber !== sessionNumber) continue
    const whole = await apiJson<Entry>(`/api/chronicle-library/${encodeURIComponent(e.id)}`, { errorMode: 'json' })
    // Two Reforges of one session may keep the same chronicle.
    const isThis = whole.chronicle === chronicle && asJson(whole.extras) === asJson(outputs.extras) && asJson(whole.condensed) === asJson(outputs.condensed)
    if (isThis) return set({ savedChronicleId: e.id })
  }
  if (saved.reforge) {
    // Its own file, so the original's and every other copy's are kept.
    const stamp = (saved.startedAt ?? createdAt).slice(0, 19).replace(/[:T]/g, '-')
    set({ savedFileVariant: `reforge-${saved.reforge.config.provider}-${stamp}` })
  }
  set(await saveTextFile(parts, progress))
  const res = await appFetch('/api/chronicle-library', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      campaign,
      campaignId,
      sessionNumber,
      provider: saved.reforge ? `${saved.reforge.config.provider}-reforge` : saved.run.session?.provider,
      chronicle,
      ...progress.runPlayed,
      ...libraryOutputs(progress),
    }),
  })
  const body = (await res.json()) as { id?: string; error?: string; code?: string }
  if (!res.ok || !body.id) {
    const err = new Error(`The chronicle is written but could not be saved to your library: ${body.error}`)
    throw Object.assign(err, { code: body.code })
  }
  set({ savedChronicleId: body.id })
}

type LibraryEntry = Partial<Pick<RefinementState, 'chronicle' | 'groundedTranscript' | 'dmQuestions' | 'dmAnswers' | 'extras' | 'condensed' | 'refusals'>>

/** The library's entry as it is now. */
async function readEntry(id: string): Promise<LibraryEntry> {
  try {
    return await apiJson<LibraryEntry>(`/api/chronicle-library/${encodeURIComponent(id)}`, { errorMode: 'json' })
  } catch (err) {
    if ((err as Error).message !== 'not found') throw err
    const { partial } = await apiJson<{ partial?: boolean }>('/api/chronicle-library', { errorMode: 'json' })
    throw new Error(
      partial
        ? "This chronicle can't be found, and part of your library can't be read now. Put its folder right, then press Resume: what is written so far is kept. If you deleted the chronicle, stop this instead."
        : 'This chronicle is no longer in your library, so there is nothing to add to.',
    )
  }
}

/** What there is to work from in it. */
const textsOf = ({ chronicle = '', groundedTranscript = '', dmQuestions = [], dmAnswers = {}, condensed = null }: LibraryEntry) => ({
  chronicle, groundedTranscript, dmQuestions, dmAnswers, condensed,
})

/** Put what was added in the chronicle's own entry, beside what that says now:
 *  it may have been edited, moved or given something else meanwhile. */
async function addToLibrary({ kind, progress }: SavedRun): Promise<void> {
  const entry = `/api/chronicle-library/${encodeURIComponent(progress.savedChronicleId!)}`
  const now = await readEntry(progress.savedChronicleId!)
  // The step was written afresh, so what it lacked before is no longer missing.
  const redone = ({ extras: 'phase4_extras', condensed: 'phase6_condense' } as Record<string, string | undefined>)[kind ?? '']
  const before = now.refusals ?? []
  const known = before.filter((r) => r.repaired || r.phase !== redone)
  const refused = (progress.refusals ?? []).filter((r) => !known.some((k) => k.id === r.id))
  const { condensed } = progress
  // The other shorter version is the library's, not the one there at the start.
  const shorter = kind === 'condensed'
    ? { ...condensed, quickRecap: now.condensed?.quickRecap }
    : { narrative: '', bulletPoints: [], ...now.condensed, quickRecap: condensed?.quickRecap ?? now.condensed?.quickRecap }
  await apiJson(entry, {
    method: 'PUT',
    body: {
      ...(kind === 'extras' ? { extras: progress.extras } : condensed && { condensed: shorter }),
      ...((refused.length > 0 || known.length < before.length) && { refusals: [...known, ...refused] }),
    },
    errorMode: 'json',
  })
}

/** Take a run on from wherever it stands until the DM is needed or it is done.
 *  Once `signal` is aborted nothing it is still doing can change the run.
 *  `moved` is called whenever the run gets somewhere. */
export function carryOn(
  parts: HostParts,
  job: HostedRun,
  { signal, moved }: { signal: AbortSignal; moved: () => void },
): Promise<'questions' | 'done'> {
  const { saved } = job
  const followUp = isFollowUp(saved.kind)
  const lines = stepLines(saved.reforge ? 'Reforge' : followUp ? 'Adding to a chronicle' : 'Chronicle run')
  signal.addEventListener('abort', () => lines.end(false), { once: true })

  const set = (change: Partial<RefinementState>) => {
    if (signal.aborted) return
    Object.assign(saved.progress, change, { updatedAt: new Date().toISOString() })
    job.changed()
    moved()
  }
  const keep = (word: KeptWord) => {
    if (signal.aborted) return
    saved.toTell = [...(saved.toTell ?? []), word]
    job.changed()
  }
  const record: RunRecord = {
    // Everything but what the run was asked for. The text stays throughout:
    // the file may be written, and the power go, at any moment.
    reset: () => {
      const { campaign, sessionNumber, rawTranscript, played, outputSelection, funnyMoments } = saved.progress
      set({ ...initialRefinementState, fallbacks: undefined, campaign, sessionNumber, rawTranscript, played, outputSelection, funnyMoments })
    },
    startFrom: (rawTranscript, played) => set({ rawTranscript, played, runPlayed: played }),
    setIdentity: (identity) => set({ ...identity, ownIdentity: true }),
    completePhase1: (grounded) => set(runChanges.completePhase1(grounded)),
    completePhase2: (audit) => set(runChanges.completePhase2(audit)),
    completePhase3: (chronicle) => set(runChanges.completePhase3(chronicle)),
    completePhase4: (extras) => set(runChanges.completePhase4(extras)),
    completePhase6: (condensed) => set(runChanges.completePhase6(condensed)),
    markRunComplete: () => set(runChanges.markRunComplete()),
  }
  const onEvent = (e: PipelineEvent) => {
    if (signal.aborted) return
    moved()
    switch (e.type) {
      case 'phase_start':
        // The finished parts are of no use to a phase cut differently, which a
        // newer version of Tomes may do.
        if (e.startChunkIndex && e.totalChunks !== saved.progress.totalChunks) throw new CutDifferently()
        saved.chunkSizeChars = e.chunkSizeChars ?? null
        set({
          ...runChanges.startPhase(e.phase, e.totalChunks, e.startChunkIndex),
          ...(saved.progress.refusals && { refusals: recordsAtStart(saved.progress.refusals, e) }),
          ...(saved.progress.fallbacks && { fallbacks: recordsAtStart(saved.progress.fallbacks, e) }),
          ...(saved.progress.missingLines && { missingLines: missingLinesAfter(saved.progress.missingLines, e) }),
        })
        lines.start(e.phase, e.startChunkIndex ?? 0, e.totalChunks)
        break
      case 'chunk_done':
        set(runChanges.chunkDone(e.index, e.partial))
        lines.progress(saved.progress.currentChunkIndex, saved.progress.totalChunks)
        break
      case 'quota_exhausted':
        // With nobody to ask: slower from here on, and the run pauses if the
        // provider still refuses after its own few retries.
        saved.run.safetyMultiplier = Math.max(saved.run.safetyMultiplier, SLOWED_PACE)
        break
      case 'auto_fallback': {
        // The part stays marked in the text; the user decides what to do.
        const refusal = refusalFrom(e)
        if (refusal) {
          // Refused again when only some lists are redone: still the one part.
          const others = (saved.progress.refusals ?? []).filter(
            (r) => r.repaired || r.phase !== refusal.phase || r.sourceSpan !== refusal.sourceSpan,
          )
          set({ refusals: [...others, refusal] })
        }
        const fallback = fallbackFrom(e)
        if (fallback) set({ fallbacks: [...(saved.progress.fallbacks ?? []), fallback] })
        break
      }
      case 'missing_lines':
        set({ missingLines: missingLinesAfter(saved.progress.missingLines, e) })
        break
      case 'speaker_dropout':
        keep({ event: e })
        break
    }
  }

  /** Write a finished chronicle again and save it as an entry of its own. */
  const reforge = async (plan: ReforgeJob, { callbacks, kb, notify }: RunHost): Promise<void> => {
    if (saved.progress.status !== 'done') {
      const { retrieveVaultKb } = await fetchRunSettings()
      const input = { ...reforgeInput(saved), kb, retrieveVaultKb, aliasIndex: await getAliasIndex() }
      const write = () =>
        runReforge(input, plan.config, callbacks, {
          resumeFrom: plan.work,
          onProgress: (work) => {
            if (signal.aborted) return
            plan.work = work
            job.changed()
          },
        })
      const written = await write().catch((err) => {
        if (!(err instanceof CutDifferently)) throw err
        // Written from its start instead.
        delete plan.work.inFlight
        return write()
      })
      const { chronicle } = written
      const recap = written.condensed?.quickRecap
      if (plan.config.doQuickRecap) {
        notify({ type: 'quick_recap', written: !!recap, unknownNames: recap ? unknownNamesInRecap(chronicle, recap) : [] })
      }
      set({
        chronicle,
        extras: written.extras ?? plan.before.extras,
        condensed: withKeptCondensed(written.condensed, plan.before.condensed),
        ...runChanges.markRunComplete(),
      })
      lines.end(true)
    }
    signal.throwIfAborted()
    const from = plan.sourceId && encodeURIComponent(plan.sourceId)
    // It may have been moved, or its date put right, since it was picked.
    const source = from
      ? await apiJson<Partial<RefinementState> & { campaignId?: string }>(`/api/chronicle-library/${from}`, { errorMode: 'json' }).catch(() => null)
      : null
    if (source) {
      const { campaign = '', sessionNumber = 0 } = source
      set({ campaign, sessionNumber, runPlayed: readPlayed(source as Parameters<typeof readPlayed>[0]) })
    }
    await saveToLibrary(parts, saved, set, source?.campaignId)
    if (!source || saved.settings.sessionRolls !== true) return
    // The dice read for this evening stay with it, whatever was redone.
    await apiJson('/api/session-rolls/carry', {
      method: 'POST',
      body: { from: plan.sourceId, to: saved.progress.savedChronicleId },
      errorMode: 'json',
    }).catch((err: Error) => notify({ type: 'dice_stayed', why: err.message }))
  }

  const work = async (): Promise<'questions' | 'done'> => {
    await ensureProvidersInitialized()
    await loadRates(phasesUsed(saved))
    const personasReply = await appFetch('/api/personas')
    if (!personasReply.ok && personasReply.status !== 404) throw new Error('Your narrator voices could not be read.')
    // 404: the voices add-on is off.
    const personas = personasReply.ok
      ? ((await personasReply.json()) as PersonasDocument)
      : { selectedId: null, personas: [] }
    const host: RunHost = {
      run: saved.run,
      record,
      callbacks: { signal, onEvent },
      notify: (notice) => {
        if (isWorthChecking(notice)) keep({ notice })
      },
      kb: await readLore(),
      personas: () => personas,
    }

    // It may have been corrected while this waited its turn. What is part done
    // goes on with the text it was begun on.
    if (followUp && nextStepOfFollowUp(saved.progress).do === 'write') {
      const texts = textsOf(await readEntry(saved.progress.savedChronicleId!))
      if (saved.kind === 'extras' && !texts.groundedTranscript.trim()) throw new Error(NO_TRANSCRIPT)
      set(texts)
    }
    if (saved.reforge) {
      const { sourceId, work, before } = saved.reforge
      const notBegun = !hasResumableWork(work) && saved.progress.status !== 'done'
      const source = sourceId && notBegun ? await readEntry(sourceId).catch(() => null) : null
      if (source?.chronicle?.trim()) {
        const { condensed, ...texts } = textsOf({ ...source, groundedTranscript: source.groundedTranscript || saved.progress.groundedTranscript })
        Object.assign(before, { chronicle: texts.chronicle, extras: source.extras ?? null, condensed })
        // What it was missing still is, but for the steps written again.
        set({ ...texts, refusals: source.refusals ?? [] })
      }
      await reforge(saved.reforge, host)
      return 'done'
    }
    for (;;) {
      signal.throwIfAborted()
      // As it stands now: the steps below change the saved one as they go.
      const progress = { ...saved.progress }
      const { run } = saved
      const step = followUp ? nextStepOfFollowUp(progress) : nextStep(progress)
      switch (step.do) {
        case 'ground':
          await groundAndAudit(host, progress)
          break
        case 'audit':
          await auditTranscript(host, run.session, progress.rawTranscript, progress.groundedTranscript)
          break
        case 'ask':
          if (toAsk(progress.dmQuestions).length > 0) return 'questions'
          // Nothing to ask, so nobody needs to be there.
          set({ status: 'awaiting_outputs' })
          break
        case 'resume': {
          const checkpoint = {
            refinementState: progress,
            inputSnapshot: run.inputSnapshot ?? undefined,
            progress: { phase: step.phase, chunkIndex: progress.currentChunkIndex, totalChunks: progress.totalChunks },
          }
          const sessions = { session: run.session, paused: null, chunkSizeChars: saved.chunkSizeChars ?? undefined }
          try {
            await resumeRun(host, checkpoint, planResumeAction(checkpoint), sessions)
          } catch (err) {
            if (!(err instanceof CutDifferently)) throw err
            // Written from its start instead.
            set({ partialOutput: '', currentChunkIndex: 0 })
          }
          break
        }
        case 'write':
          await writeChosenOutputs(host, progress, progress.outputSelection, step.done)
          break
        case 'save':
          await (followUp ? addToLibrary(saved) : saveToLibrary(parts, saved, set))
          return 'done'
      }
      lines.end(true)
    }
  }
  return within(parts, job, work)
}
