// Every run the server has: the queue, what may be done to a run in each
// state, and what stops one. One run works at a time; one waiting for a person
// steps aside for the next. After a restart nothing starts by itself.

import { createHash, randomUUID } from 'node:crypto'
import { campaignIdOf, readCampaignList } from '../../../platform/campaigns.js'
import { LS_LORE_CAMPAIGN } from '../../../../shared/engine/lore/loreCampaign.js'
import { NO_SUCH_RUN } from '../../../../shared/contracts/jobs.js'
import type {
  JobBrowserSettings,
  JobDetail,
  JobKind,
  JobState,
  JobSummary,
  ReforgeJob,
  StartFollowUpRequest,
  StartJobRequest,
  StartReforgeRequest,
} from '../../../../shared/contracts/jobs.js'
import type { OtherAi } from '../../../../shared/contracts/madeWrapped.js'
import type { CloudProvider } from '../../../../shared/contracts/providers.js'
import { readPlayed } from '../../../../shared/contracts/playedSession.js'
import type { PhaseRoute, ReforgeConfig } from '../../../../shared/engine/pipeline/reforge.js'
import { DEFAULT_OUTPUT_SELECTION, initialRefinementState, toAsk, type OutputSelection, type RefinementState } from '../../../../shared/engine/pipeline/types.js'
import { meteredDollars, type RunSpend } from '../../../../shared/engine/providers/spendMeter.js'
import { phaseOfLabel, type UsagePhase } from '../../../../shared/contracts/runUsage.js'
import { sayWaiting } from '../../../platform/statusLines.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import type { Aside, Following, HostedRun, HostParts } from './engineHost.js'
import { LATER_KINDS_VERSION, NO_TRANSCRIPT, RunWriter, SAVED_RUN_VERSION, isFollowUp, readSavedRuns, removeSavedRun, type Halt, type SavedRun } from './savedRun.js'
import { faultReply } from '../../../platform/diskFault.js'

/** A request that cannot be done, and the status that says so. */
export class RunRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The user has a question to answer first, which the page shows. */
    readonly asksFirst = false,
  ) {
    super(message)
  }
}

type Job = HostedRun & {
  writer: RunWriter
  /** Queued before a restart: it waits for Resume. */
  held: boolean
  /** The Resume now being prepared, if any. Stop takes it away. */
  resuming: object | null
}

/** How a run under way was asked to end. */
type Ending = { state: JobState; halt: Halt | null }

/** With nothing at all heard from a run for this long, a call has hung. Well
 *  past the limit on a Claude Code or Codex call, which reports for itself. */
const SILENCE_LIMIT_MINUTES = 60

const DISK_FULL = 'The disk is full, so the run paused rather than pay for parts it could not keep. Free some space, then press Resume.'
const WEB_PAGE_KEY = 'This key only works from a web page. Use an unrestricted or IP-restricted key.'

const NO_CREDIT = 'Your OpenRouter account is out of credit. Add credit at openrouter.ai, then press Resume. What is written so far is kept.'
const NO_CONNECTION =
  "Tomes couldn't reach the AI that does this step. Check your internet connection, or that your local model is running, then press Resume. What is written so far is kept."

const isDiskFull = (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOSPC' || /\bENOSPC\b/.test(String((err as Error)?.message))

const DOING: Partial<Record<UsagePhase, string>> = {
  grounding: 'correcting names',
  audit: 'looking for questions',
  chronicle: 'writing the chronicle',
  extras: 'collecting quotes and moments',
  condense: 'writing the short version',
}

/** An error's own words, with the step it opens with as the page names it. */
const sayWhere = (message: string): string =>
  message.replace(/^\[([^\]\n]*)\]\s*/, (label: string, inside: string) => {
    const doing = DOING[phaseOfLabel(inside)]
    const [, part, of] = /chunk (\d+)\/(\d+)/.exec(inside) ?? []
    return doing ? `While ${doing}${part ? `, part ${part} of ${of}` : ''}: ` : label
  })

/** What a failure means for the user. */
export function haltFor(err: unknown): Halt {
  const e = err as Error & { isDailyQuotaExhaustion?: boolean; quotaResetsAt?: string | null; isRunSpendCap?: boolean }
  const message = sayWhere((e && faultReply(e).error) || 'The run stopped for an unknown reason.')
  if (isDiskFull(err)) return { reason: 'disk-full', message: DISK_FULL, resetsAt: null }
  if (e?.isDailyQuotaExhaustion) return { reason: 'quota', message, resetsAt: e.quotaResetsAt ?? null }
  if (e?.isRunSpendCap) return { reason: 'spending-limit', message, resetsAt: null }
  if (/API_KEY_HTTP_REFERRER_BLOCKED|requests from referr?er/i.test(message)) return { reason: 'error', message: WEB_PAGE_KEY, resetsAt: null }
  if (/\b402\b.*insufficient credits/i.test(message)) return { reason: 'error', message: NO_CREDIT, resetsAt: null }
  if (/\bConnection error\.|\bfetch failed\b|\b(ENOTFOUND|EAI_AGAIN)\b/.test(message)) return { reason: 'error', message: NO_CONNECTION, resetsAt: null }
  return { reason: 'error', message, resetsAt: null }
}

const PROVIDERS: readonly CloudProvider[] = ['gemini', 'claudeCode', 'codex', 'openrouter']

const BROWSER_KEYS = ['provider_settings', 'guardrails_settings', 'claude_failsafe_enabled', 'claude_failsafe_model'] as const

/** The browser's choices: what may be saved, and the local model's sign-in,
 *  which may not. */
function splitBrowserSettings(browser: JobBrowserSettings | undefined): { store: Record<string, unknown>; localAuth: unknown } {
  const store: Record<string, unknown> = {}
  let localAuth: unknown
  for (const key of BROWSER_KEYS) {
    const value = browser?.[key]
    if (value === undefined || value === null) continue
    if (key === 'provider_settings') {
      if (typeof value !== 'object') continue
      const { auth, ...rest } = value as Record<string, unknown>
      localAuth = auth
      store[key] = rest
    } else {
      store[key] = value
    }
  }
  return { store, localAuth }
}

/** The outputs as asked for, or as a run has by default. */
function readOutputs(value: unknown): OutputSelection {
  if (value === undefined) return DEFAULT_OUTPUT_SELECTION
  const v = (value ?? {}) as Partial<Record<keyof OutputSelection, unknown>>
  const percentage = Number(v.condensePercentage ?? DEFAULT_OUTPUT_SELECTION.condensePercentage)
  const outputs = {
    chronicle: v.chronicle === true,
    extras: v.extras === true,
    // The slider at 0% means no condensed version, as its note says.
    condensed: v.condensed === true && percentage !== 0,
    condensePercentage: percentage,
    quickRecap: v.quickRecap === true,
    ...(v.skipWrapped === true && { skipWrapped: true as const }),
  }
  if (!outputs.chronicle && !outputs.extras) throw new RunRefused(400, 'Choose at least the chronicle or the extras.')
  if (outputs.condensed && !outputs.chronicle) throw new RunRefused(400, 'The condensed version is made from the chronicle, so choose that too.')
  if (outputs.quickRecap && !outputs.chronicle) throw new RunRefused(400, 'The quick recap is made from the chronicle, so choose that too.')
  if (!(percentage >= 0 && percentage <= 100)) throw new RunRefused(400, 'condensePercentage must be between 0 and 100.')
  return outputs
}

type LibraryEntry = Partial<RefinementState> & { campaignId?: string; originalTranscript?: string }

/** Whether it works from a finished chronicle rather than a transcript. */
const isBeside = ({ kind }: SavedRun): boolean => kind === 'reforge' || isFollowUp(kind)

/** Enough to know what it asks for and who would be paid; whether it can be
 *  done is `validateReforge`'s to say. */
function isReforgeConfig(value: unknown): value is ReforgeConfig {
  const isRoute = (v: unknown) => {
    const route = v as Partial<PhaseRoute> | null
    return typeof route === 'object' && route !== null && PROVIDERS.includes(route.provider!) && typeof route.model === 'string'
  }
  return isRoute(value) && Object.values((value as ReforgeConfig).phaseModels ?? {}).every(isRoute)
}

/** A new chronicle that is finished and in the library, for what comes after it. */
export type FinishedChronicle = {
  chronicleId: string
  /** Campaign Wrapped is not to have an AI read it by itself. */
  leftOut: boolean
  browser: JobBrowserSettings
  /** What the run cost, out of the limit in Settings. */
  spentUsd: number
  /** Counts what was spent on it since in the run's figure. */
  charge: (usd: number) => void
}

export class ServerRuns {
  private readonly jobs = new Map<string, Job>()
  /** Starts still being prepared, by their text. */
  private readonly starting = new Map<string, Promise<JobSummary>>()
  private loaded: Promise<void> | null = null
  private active: { job: Job; end: (ending: Ending) => void } | null = null
  private closing = false
  /** Work beside the runs that waits for the one under way to end. */
  private waitingForNone: (() => void)[] = []
  private readonly onFinished: ((chronicle: FinishedChronicle) => void)[] = []

  constructor(
    private readonly dir: string,
    private readonly parts: HostParts,
  ) {}

  // ---- Looking -------------------------------------------------------------

  async list(): Promise<JobSummary[]> {
    await this.load()
    return [...this.jobs.values()].map(summarise).sort((a, b) => (a.id < b.id ? 1 : -1))
  }

  async detail(id: string): Promise<JobDetail> {
    const job = await this.find(id)
    return { ...summarise(job), message: job.saved.halt?.message ?? null, run: job.saved.progress, spend: spendOf(job.saved), toTell: job.saved.toTell, reforge: job.saved.reforge }
  }

  // ---- Starting ------------------------------------------------------------

  async start(request: StartJobRequest): Promise<JobSummary> {
    await this.load()
    const { transcript, campaign, sessionNumber, funnyMoments } = request
    if (typeof transcript !== 'string' || !transcript.trim()) throw new RunRefused(400, 'Transcript is empty.')
    if (typeof campaign !== 'string' || !Number.isFinite(sessionNumber)) {
      throw new RunRefused(400, 'campaign and sessionNumber are required.')
    }
    if (funnyMoments !== undefined && typeof funnyMoments !== 'string') throw new RunRefused(400, 'funnyMoments must be text.')
    if (request.writers !== undefined && typeof request.writers !== 'string') throw new RunRefused(400, 'writers must be text.')
    const outputs = readOutputs(request.outputs)
    const settings = await this.settings()
    if (settings.serverRuns !== true) throw new RunRefused(409, 'Runs on the server are turned off in Settings.')

    return this.begin({
      kind: 'chronicle',
      of: transcript,
      here: 'This session is already here, part done. Press Resume on it to carry on, or Stop it first to begin again.',
      progress: {
        campaign,
        sessionNumber,
        rawTranscript: transcript,
        outputSelection: outputs,
        funnyMoments,
        played: readPlayed({ ...request.played }),
        ownIdentity: campaign.trim() !== '',
      },
      settings,
      writers: request.writers,
      estimateFactor: request.estimateFactor,
      browser: request.browser,
    })
  }

  /** Add extras or a shorter version to a chronicle in the library. */
  async startFollowUp(request: StartFollowUpRequest): Promise<JobSummary> {
    await this.load()
    const { kind, chronicleId, funnyMoments } = request
    if (funnyMoments !== undefined && typeof funnyMoments !== 'string') throw new RunRefused(400, 'funnyMoments must be text.')
    const condensePercentage = Number(request.condensePercentage ?? DEFAULT_OUTPUT_SELECTION.condensePercentage)
    if (!(condensePercentage > 0 && condensePercentage <= 100)) throw new RunRefused(400, 'condensePercentage must be above 0 and at most 100.')
    const entry = await this.fromLibrary(chronicleId)
    if (kind === 'extras' && !entry.groundedTranscript?.trim()) {
      throw new RunRefused(409, NO_TRANSCRIPT)
    }
    return this.begin({
      kind,
      of: `${kind} ${chronicleId}`,
      here: 'This is already here, part done. Press Resume on it to carry on, or Stop it first to begin again.',
      campaignId: entry.campaignId,
      progress: {
        campaign: entry.campaign ?? '',
        sessionNumber: entry.sessionNumber ?? 0,
        ownIdentity: true,
        savedChronicleId: chronicleId,
        chronicle: entry.chronicle ?? '',
        groundedTranscript: entry.groundedTranscript ?? '',
        dmQuestions: entry.dmQuestions ?? [],
        dmAnswers: entry.dmAnswers ?? {},
        condensed: entry.condensed ?? null,
        funnyMoments,
        outputSelection: {
          chronicle: false,
          extras: kind === 'extras',
          condensed: kind === 'condensed',
          condensePercentage,
          quickRecap: kind === 'quickRecap',
        },
      },
      settings: await this.settings(),
      estimateFactor: request.estimateFactor,
      browser: request.browser,
    })
  }

  /** Write a finished chronicle again, as a new entry in the library. */
  async startReforge(request: StartReforgeRequest): Promise<JobSummary> {
    await this.load()
    const { chronicleId, config, modelLabel, resumeFrom } = request
    const { pasted } = request
    if (!isReforgeConfig(config)) throw new RunRefused(400, 'config must say what to write again, and on which model.')
    if (resumeFrom !== undefined && (typeof resumeFrom !== 'object' || resumeFrom === null)) throw new RunRefused(400, 'resumeFrom must be an object.')
    if (!chronicleId && (typeof pasted?.chronicle !== 'string' || typeof pasted.campaign !== 'string' || !Number.isFinite(pasted.sessionNumber))) {
      throw new RunRefused(400, 'Name a saved chronicle, or send the text with its campaign and session.')
    }
    const source: LibraryEntry = chronicleId ? await this.fromLibrary(chronicleId) : pasted!
    const chronicle = source.chronicle ?? ''
    const before = { chronicle, extras: source.extras ?? null, condensed: source.condensed ?? null }
    return this.begin({
      kind: 'reforge',
      of: `reforge ${chronicleId ?? chronicle} ${JSON.stringify(config)}`,
      here: 'This is already here, part done. Press Resume on it to carry on, or Stop it first to begin again.',
      campaignId: source.campaignId,
      progress: {
        campaign: source.campaign ?? '',
        sessionNumber: source.sessionNumber ?? 0,
        ownIdentity: true,
        rawTranscript: source.originalTranscript ?? '',
        chronicle,
        groundedTranscript: source.groundedTranscript ?? '',
        dmQuestions: source.dmQuestions ?? [],
        dmAnswers: source.dmAnswers ?? {},
        runPlayed: readPlayed(source as Parameters<typeof readPlayed>[0]),
        totalChunks: resumeFrom?.inFlight?.totalChunks ?? 0,
      },
      reforge: { sourceId: chronicleId, config, modelLabel: String(modelLabel ?? ''), before, work: resumeFrom ?? {} },
      // It asks for new answers on purpose, and an old session's ledger is
      // neither read nor carried to the next one.
      settings: { ...(await this.settings()), reuseChunkReplies: false, carryLedger: false },
      estimateFactor: request.estimateFactor,
      browser: request.browser,
    })
  }

  private async fromLibrary(id: string): Promise<LibraryEntry> {
    if (!isValidChronicleId(id)) throw new RunRefused(400, 'chronicleId must name a saved chronicle.')
    const res = await this.parts.api(`/api/chronicle-library/${encodeURIComponent(id)}`)
    if (res.status === 404) throw new RunRefused(404, 'That chronicle is not in your library.')
    if (!res.ok) throw new RunRefused(500, 'That chronicle could not be read.')
    return (await res.json()) as LibraryEntry
  }

  /** Put a run in the queue, once it has what it needs and is on disk. */
  private async begin(begun: {
    kind: JobKind
    /** What tells it from another run. */
    of: string
    /** What to say when it is here part done. */
    here: string
    progress: Partial<RefinementState> & Pick<RefinementState, 'campaign'>
    campaignId?: string
    reforge?: ReforgeJob
    settings: Record<string, unknown>
    writers?: string
    estimateFactor?: number
    browser?: JobBrowserSettings
  }): Promise<JobSummary> {
    const { progress, estimateFactor } = begun
    if (estimateFactor !== undefined && !(typeof estimateFactor === 'number' && estimateFactor > 0 && Number.isFinite(estimateFactor))) {
      throw new RunRefused(400, 'estimateFactor must be a number above 0.')
    }
    // Its campaign's lore, to the end, whichever campaign is opened meanwhile.
    const { campaign } = progress
    const loreCampaign = (await readCampaignList()).currentId && (await campaignIdOf({ campaign, campaignId: begun.campaignId }))

    // Pressing Start again on what is already under way, here or in another
    // tab, is the same run and not a second one to pay for.
    const textHash = createHash('sha256').update(begun.of).digest('hex')
    const same = [...this.jobs.values()].filter(({ saved }) => saved.textHash === textHash)
    const underWay = same.find(({ saved }) => ['queued', 'running', 'waiting-for-answers'].includes(saved.state))
    // One queued before a restart waits to be asked for, which this is.
    if (underWay?.held) {
      const { progress: kept } = underWay.saved
      if (!kept.currentPhase) Object.assign(kept, { outputSelection: progress.outputSelection ?? kept.outputSelection, funnyMoments: progress.funnyMoments })
      return this.resume(underWay.saved.id, { browser: begun.browser }, begun.writers)
    }
    if (underWay) return summarise(underWay)
    if (same.some(({ saved }) => ['paused', 'interrupted'].includes(saved.state))) {
      throw new RunRefused(409, begun.here)
    }
    const already = this.starting.get(textHash)
    if (already) return already

    const { store, localAuth } = splitBrowserSettings(begun.browser)
    if (loreCampaign) store[LS_LORE_CAMPAIGN] = loreCampaign
    const now = new Date().toISOString()
    const id = `job-${Date.now()}-${randomUUID().slice(0, 8)}`
    const job = this.hold(
      {
        version: begun.kind === 'chronicle' ? SAVED_RUN_VERSION : LATER_KINDS_VERSION,
        id,
        kind: begun.kind,
        state: 'queued',
        createdAt: now,
        startedAt: null,
        queuedAt: now,
        halt: null,
        textHash,
        progress: {
          ...initialRefinementState,
          ...progress,
          updatedAt: now,
        },
        reforge: begun.reforge,
        run: { id, session: null, inputSnapshot: null, fingerprint: null, safetyMultiplier: 1 },
        chunkSizeChars: null,
        settings: begun.settings,
        limitUsd: 0,
        limitFromSettings: false,
        estimateFactor,
        metered: false,
        store,
      },
      localAuth,
    )
    const started = (async () => {
      await this.prepare(job, false, begun.writers)
      // Not a run until it is on disk: a full disk is said now, not later.
      job.changed()
      await job.onDisk().catch(cannotSave)
      this.jobs.set(id, job)
      this.next()
      return summarise(job)
    })()
    this.starting.set(textHash, started)
    try {
      return await started
    } finally {
      this.starting.delete(textHash)
    }
  }

  /** Called for each new chronicle once it is saved: not for a Reforge, an
   *  addition, or one the user said to leave out of Campaign Wrapped. */
  whenFinished(tell: (chronicle: FinishedChronicle) => void): void {
    this.onFinished.push(tell)
  }

  private finished(job: Job): void {
    const { saved, localAuth } = job
    const { savedChronicleId, outputSelection } = saved.progress
    if (saved.state !== 'done' || isBeside(saved) || !savedChronicleId) return
    const browser = Object.fromEntries(BROWSER_KEYS.flatMap((k) => (saved.store[k] === undefined ? [] : [[k, saved.store[k]]]))) as JobBrowserSettings
    if (localAuth && browser.provider_settings) browser.provider_settings = { ...(browser.provider_settings as object), auth: localAuth }
    const charge = (usd: number) => {
      // Cleared away meanwhile: a write would put its folder back.
      if (!(usd > 0) || this.jobs.get(saved.id) !== job) return
      saved.afterwardsUsd = (saved.afterwardsUsd ?? 0) + usd
      job.changed()
    }
    for (const tell of this.onFinished) {
      try {
        tell({ chronicleId: savedChronicleId, leftOut: !!outputSelection.skipWrapped, browser, spentUsd: meteredDollars(spendOf(saved)), charge })
      } catch (err) {
        console.warn('[runs] what follows a finished chronicle could not begin:', (err as Error).name)
      }
    }
  }

  /** AI work that is no run, with what the user chose in Settings now.
   *  `after`: it follows a chronicle by itself. */
  async aside(browser: JobBrowserSettings | undefined, letters: number, other?: OtherAi, after?: Following): Promise<Aside> {
    const settings = await this.settings()
    const { prepareAside, NotAgreed, NotReady } = await import('./engineHost.js')
    try {
      return await prepareAside(this.parts, { ...splitBrowserSettings(browser), settings }, letters, other, after)
    } catch (err) {
      if (err instanceof NotReady) throw new RunRefused(409, err.message, err instanceof NotAgreed)
      throw err
    }
  }

  /** Whether a run is working. */
  isWorking(): boolean {
    return this.active !== null
  }

  /** Resolves once no run is working: a chronicle goes first. */
  whenFree(): Promise<void> {
    return this.active ? new Promise((resolve) => this.waitingForNone.push(resolve)) : Promise.resolve()
  }

  // ---- Steering ------------------------------------------------------------

  /** The DM's answers. Any left out are taken as "no answer". */
  async answer(id: string, body: { answers?: unknown; funnyMoments?: unknown }): Promise<JobSummary> {
    const job = await this.find(id)
    const now = await this.settings()
    const { progress } = job.saved
    if (job.saved.state !== 'waiting-for-answers') throw new RunRefused(409, 'This run is not waiting for answers.')
    const given = (body.answers ?? {}) as Record<string, unknown>
    if (typeof given !== 'object' || Array.isArray(given)) throw new RunRefused(400, 'answers must be an object of question id to text.')
    const answers: Record<string, string> = {}
    for (const { id: question } of progress.dmQuestions) {
      const text = Object.hasOwn(given, question) ? given[question] : undefined
      if (text !== undefined && typeof text !== 'string') throw new RunRefused(400, 'Every answer must be text.')
      if (text !== undefined) answers[question] = text
    }
    if (typeof body.funnyMoments === 'string') progress.funnyMoments = body.funnyMoments
    progress.dmAnswers = answers
    // The questions show "What do you find funny?" as it is now, so it counts.
    job.saved.settings = { ...job.saved.settings, humour: now.humour }
    progress.status = 'awaiting_outputs'
    return this.queue(job)
  }

  /** What to write, which may change until the writing begins. */
  async chooseOutputs(id: string, body: unknown): Promise<JobSummary> {
    const job = await this.find(id)
    const { progress, state } = job.saved
    if (isBeside(job.saved)) throw new RunRefused(409, 'What this makes was chosen at the start.')
    const writing = ['phase3_chronicle', 'phase4_extras', 'phase5_polish', 'phase6_condense'].includes(progress.currentPhase ?? '')
    // It takes the outputs up as soon as it goes on from the questions.
    const begun = state === 'running' && progress.status === 'awaiting_outputs'
    if (writing || begun || state === 'done') throw new RunRefused(409, 'This run has already begun writing.')
    progress.outputSelection = readOutputs(body)
    const { allowForOutputs } = await import('./engineHost.js')
    // Notes that can't be read just now leave the limit as it was. The choice still counts.
    await allowForOutputs(this.parts, job).catch(() => {})
    return this.keep(job)
  }

  async pause(id: string): Promise<JobSummary> {
    const job = await this.find(id)
    if (job.saved.state !== 'running' && job.saved.state !== 'queued') throw new RunRefused(409, 'This run is not running.')
    return this.end(job, { state: 'paused', halt: { reason: 'user', message: 'Paused.', resetsAt: null } })
  }

  /** What is finished is kept, and Resume carries on from it. */
  async stop(id: string): Promise<JobSummary> {
    const job = await this.find(id)
    if (job.saved.state === 'done' || (job.saved.state === 'stopped' && !job.resuming)) throw new RunRefused(409, 'This run has already ended.')
    return this.end(job, { state: 'stopped', halt: null })
  }

  /** Carry a run on, with the provider and spending limit chosen in Settings
   *  now. Everything else stays as it was at Start. */
  /** `writers`: the AIs the page showed, where it asks for a run to begin. */
  async resume(id: string, body: { browser?: JobBrowserSettings }, writers?: string): Promise<JobSummary> {
    const job = await this.find(id)
    if (!['paused', 'interrupted', 'stopped'].includes(job.saved.state) && !job.held) {
      throw new RunRefused(409, 'This run is not paused.')
    }
    if (job.resuming) return summarise(job)
    const mine = (job.resuming = {})
    try {
      if (body.browser) {
        const { store, localAuth } = splitBrowserSettings(body.browser)
        Object.assign(job.saved.store, store)
        job.localAuth = localAuth
      }
      await this.prepare(job, true, writers)
      if (job.resuming !== mine) throw new RunRefused(409, 'This run was stopped.')
      return await this.queue(job)
    } finally {
      if (job.resuming === mine) job.resuming = null
    }
  }

  /** Forget a run that has ended, and delete its folder. A finished chronicle
   *  stays in Saved chronicles; a stopped run's parts go. */
  async remove(id: string): Promise<{ removed: true }> {
    const job = await this.find(id)
    if (!['done', 'stopped'].includes(job.saved.state) || job.resuming) {
      throw new RunRefused(409, 'This run has not ended. Stop it first.')
    }
    this.jobs.delete(id)
    try {
      // A write under way, or a late one, would put the folder back.
      await job.writer.close()
      await removeSavedRun(this.dir, id)
    } catch (err) {
      this.jobs.set(id, job)
      job.writer.reopen()
      throw err
    }
    return { removed: true }
  }

  /** Tomes is closing: leave the run under way as one that Resume carries on,
   *  and the ones behind it as a restart would find them. */
  async close(): Promise<void> {
    this.closing = true
    for (const job of this.jobs.values()) job.held = job.saved.state === 'queued'
    this.active?.end({ state: 'interrupted', halt: null })
    await Promise.allSettled([...this.jobs.values()].map((job) => job.onDisk()))
  }

  // ---- Inside --------------------------------------------------------------

  /** Take up runs that were put in the folder since the last look, as a restart
   *  would. The ones here already stay as they are. */
  async lookAgain(): Promise<void> {
    await this.load()
    await this.readFolder()
  }

  private async readFolder(): Promise<void> {
    for (const saved of await readSavedRuns(this.dir)) {
      if (this.jobs.has(saved.id)) continue
      // Nothing runs across a restart, whatever the file last said.
      if (saved.state === 'running') saved.state = 'interrupted'
      const job = this.hold(saved, undefined)
      job.held = saved.state === 'queued'
      this.jobs.set(saved.id, job)
    }
  }

  private load(): Promise<void> {
    this.loaded ??= this.readFolder().catch((err) => {
      this.loaded = null
      throw err
    })
    return this.loaded
  }

  private hold(saved: SavedRun, localAuth: unknown): Job {
    const writer = new RunWriter(this.dir, saved)
    return {
      saved,
      localAuth,
      writer,
      held: false,
      resuming: null,
      changed: () => writer.changed(),
      onDisk: () => writer.onDisk(),
    }
  }

  private async find(id: string): Promise<Job> {
    await this.load()
    const job = this.jobs.get(id)
    if (!job) throw new RunRefused(404, NO_SUCH_RUN)
    return job
  }

  private async settings(): Promise<Record<string, unknown>> {
    const res = await this.parts.api('/api/settings')
    if (!res.ok) throw new RunRefused(500, 'Your settings could not be read.')
    const settings = (await res.json()) as Record<string, unknown>
    // What comes back then is the defaults, without the user's spending limit.
    if (settings.settingsProblem) {
      throw new RunRefused(409, "Your settings file can't be read, so nothing was started. Put it right first: the notice at the top of Tomes says how.")
    }
    return settings
  }

  private async prepare(job: Job, resuming: boolean, writers?: string): Promise<void> {
    const { prepareRun, NotReady } = await import('./engineHost.js')
    const limitInSettings = Number((await this.settings()).runSpendCapUsd) || 0
    try {
      await prepareRun(this.parts, job, { limitInSettings, resuming, writers })
    } catch (err) {
      if (err instanceof NotReady) throw new RunRefused(409, err.message)
      throw err
    }
  }

  /** A change to a run nobody is working on, saved before it is reported. */
  private async keep(job: Job): Promise<JobSummary> {
    job.saved.progress.updatedAt = new Date().toISOString()
    job.changed()
    await job.onDisk().catch(cannotSave)
    return summarise(job)
  }

  private async queue(job: Job): Promise<JobSummary> {
    const { saved } = job
    // Stopped while it waited for the DM: that is where it goes back to.
    const waits = saved.progress.status === 'awaiting_dm' && toAsk(saved.progress.dmQuestions).length > 0
    saved.state = waits ? 'waiting-for-answers' : 'queued'
    saved.halt = null
    saved.queuedAt = new Date().toISOString()
    job.held = false
    job.changed()
    this.next()
    // So that an answer given is an answer kept. If it cannot be, the run
    // pauses for that before its next call and says so.
    await job.onDisk().catch(() => {})
    return summarise(job)
  }

  private end(job: Job, ending: Ending): Promise<JobSummary> {
    if (this.active?.job === job) this.active.end(ending)
    else Object.assign(job.saved, ending)
    job.held = false
    job.resuming = null
    return this.keep(job)
  }

  /** Start the run whose turn it is, if none is working. */
  private next(): void {
    if (this.active || this.closing) return
    const waiting = [...this.jobs.values()].filter((j) => j.saved.state === 'queued' && !j.held)
    if (waiting.length === 0) return
    const job = waiting.reduce((a, b) => (b.saved.queuedAt < a.saved.queuedAt ? b : a))
    job.saved.state = 'running'
    job.saved.startedAt ??= new Date().toISOString()
    job.changed()
    void this.work(job)
  }

  private async work(job: Job): Promise<void> {
    const { saved } = job
    const stop = new AbortController()
    // Counted by the timer, which stands still while the computer sleeps.
    let silentMinutes = 0
    let finish!: () => void
    // Ending a run does not wait for its last call to notice: a call that
    // never answers must not hold up a Pause, or the next run.
    const ended = new Promise<void>((resolve) => (finish = resolve))
    const end = (ending: Ending) => {
      if (stop.signal.aborted) return
      stop.abort()
      Object.assign(saved, ending)
      job.changed()
      finish()
    }
    this.active = { job, end }
    const watch = setInterval(() => {
      if (++silentMinutes < SILENCE_LIMIT_MINUTES) return
      end({ state: 'paused', halt: haltFor(new Error('The AI did not answer for an hour, so the run paused. Press Resume to try again.')) })
    }, 60_000)
    watch.unref()

    const run = async () => {
      const { carryOn } = await import('./engineHost.js')
      const hosted: HostedRun = {
        saved,
        localAuth: job.localAuth,
        changed: job.changed,
        onDisk: async () => {
          stop.signal.throwIfAborted()
          try {
            await job.onDisk()
          } catch (err) {
            // Ended here, not left to the engine, which may retry a call.
            end({ state: 'paused', halt: haltFor(err) })
            throw err
          }
        },
      }
      const at = await carryOn(this.parts, hosted, { signal: stop.signal, moved: () => (silentMinutes = 0) })
      end({ state: at === 'done' ? 'done' : 'waiting-for-answers', halt: null })
    }
    void run().catch((err) => {
      const halt = haltFor(err)
      if (halt.reason === 'spending-limit' && !saved.limitFromSettings) {
        halt.message = `Paused at $${saved.limitUsd.toFixed(2)}. Settings has no spending limit, so Tomes chose one from this run's estimate. Press Resume to allow as much again, or set your own limit in Settings.`
      }
      end({ state: 'paused', halt })
    })

    await ended
    clearInterval(watch)
    this.active = null
    // The reason in a word: an error's own text can hold part of the session.
    if (saved.state === 'paused') {
      sayWaiting(`${saved.reforge ? 'A Reforge' : isFollowUp(saved.kind) ? 'An addition to a chronicle' : 'A chronicle run'} is paused (${saved.halt?.reason}). Its finished parts are saved, and it costs nothing until you press Resume.`)
    } else if (saved.state === 'waiting-for-answers') {
      sayWaiting('A chronicle run is waiting for the DM to answer its questions. It is saved, and costs nothing while it waits.')
    }
    this.next()
    // Nothing new begins just before Tomes is gone.
    if (!this.active && !this.closing) for (const go of this.waitingForNone.splice(0)) go()
    this.finished(job)
  }
}

function cannotSave(err: unknown): never {
  if (isDiskFull(err)) throw new RunRefused(507, 'The disk is full, so nothing was started or changed. Free some space, then try again.')
  throw err
}

const spendOf = (saved: SavedRun): RunSpend | null =>
  (saved.store.run_spend as { current?: RunSpend | null } | undefined)?.current ?? null

function summarise({ saved, held }: Job): JobSummary {
  const { progress, halt } = saved
  return {
    id: saved.id,
    kind: saved.kind ?? 'chronicle',
    chronicleId: (saved.reforge ? saved.reforge.sourceId : isFollowUp(saved.kind) ? progress.savedChronicleId : null) ?? null,
    state: saved.state,
    phase: progress.currentPhase,
    done: progress.currentChunkIndex,
    total: progress.totalChunks,
    startedAt: saved.startedAt,
    updatedAt: progress.updatedAt,
    campaign: progress.campaign,
    sessionNumber: progress.sessionNumber,
    questions: saved.state === 'waiting-for-answers' ? toAsk(progress.dmQuestions).length : 0,
    held,
    reason: halt?.reason ?? null,
    resetsAt: halt?.resetsAt ?? null,
    spentUsd: meteredDollars(spendOf(saved)) + (saved.afterwardsUsd ?? 0),
    limitUsd: saved.metered ? saved.limitUsd : null,
    toCheck: saved.state === 'done' && Boolean(saved.toTell?.length || progress.fallbacks?.length || progress.refusals?.some((r) => !r.repaired)),
  }
}
