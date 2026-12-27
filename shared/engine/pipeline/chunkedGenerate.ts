import { maxOutputTokensFor } from '../providers/modelLimits.js'
import { ensureProvidersInitialized, getActiveProvider, getCloudProvider, type GeminiTier } from '../providers/providers/index.js'
import { isTransientServerError } from '../providers/providers/gemini.js'
import { estimateTokensFromChars } from '../providers/rateLimit.js'
import { isLocalProvider } from '../providers/providers/settings.js'
import { recordReusedReply } from '../providers/spendMeter.js'
import { resolveChosenRestoreTarget } from './restoreTarget.js'
import { getFailsafeTarget, getClaudeFailsafeEnabled } from '../guardrails/claudeFailsafe.js'
import type { LLMProvider, ProviderEvent, GenerateRequest, GenerateResponse } from '../providers/providers/llm.js'
import type { CloudProvider } from '../providers/profiles.js'
import type { PhaseTarget } from '../routing/sessions.js'
import {
  detectRefusal,
  buildRefusalMarker,
  parseRefusalMarkers,
  genRefusalId,
} from './refusalDetection.js'
import { announceTierFallback, paceBeforeRerun, rerunOnProvider } from './refusalRerun.js'
import { sleepWithCountdown } from './countdown.js'
import type { PhaseId } from './types.js'
import { resolvePhaseModel, resolvePhaseProvider } from './phaseModel.js'
import type { PipelineEvent } from './pipelineEvents.js'
import { findSavedReply, isReusableReply, keyForRequest, saveReply } from './chunkReuse.js'
import { settingsInForce } from '../platform/settingsInForce.js'
import { PREP_PARALLEL_LIMIT, createPrepPool, type ChunkSink } from './parallelPrep.js'
import { splitWhereWeAre } from '../../contracts/sessionLedger.js'
import { withoutNeverShown } from '../../lib/neverShown.js'
import { isCutShort, passesSoon, refusalBehind } from '../providers/providers/shared.js'
import { joinAnswers, leavesOut, shortfall, stretchOf, withCutMark, type AnswerKind } from './wholeAnswer.js'
import { appFetch, currentRunContext, runLog } from '../platform/runContext.js'

type ChunkRequest = Pick<GenerateRequest, 'systemPrompt' | 'userPrompt'> &
  Partial<Pick<GenerateRequest, 'cacheablePrefix' | 'maxOutputTokens' | 'temperature' | 'responseFormat' | 'safetyMode'>>

/** What a phase hands chunkedGenerate. */
export interface ChunkedGenerateArgs {
  chunks: string[]
  /** `soFar`: what this same part's earlier pieces wrote, when it is asked
   *  for in pieces. */
  buildRequest: (chunk: string, index: number, total: number, soFar?: string) => ChunkRequest
  /** What the phase answers with, so that an answer which stops part-way is
   *  noticed and asked for again in smaller pieces (wholeAnswer.ts). Unset for
   *  a request that is not about a part of the session. */
  answers?: AnswerKind
  /** Per-phase: the request for a stretch of one part, between two fractions
   *  of it. Defaults to buildRequest over that stretch of the chunk; a phase
   *  with placeholder chunks gives its own. */
  buildPieceRequest?: (index: number, from: number, to: number) => ChunkRequest
  tier: 'pro' | 'flash'
  /** Optional per-phase model override from `RunSession.models` (Step 7). */
  modelOverride?: string
  /** Cloud-provider name from the run-start modal (Step 7 fix). Without this
   *  the dispatcher silently falls back to Gemini even when the user picked
   *  Claude / OpenAI. */
  cloudProvider?: CloudProvider
  /** Gemini-only tier preference: 'paid' / 'free' / 'auto'. */
  geminiTier?: GeminiTier
  /** Gemini-only: list of model ids that the Free key cannot reach. When
   *  `geminiTier === 'free'` and the per-phase model is in this list, the
   *  pipeline escalates to the Paid key for that phase. */
  geminiPaidOnlyModels?: string[]
  /** Optional per-phase target override from RunSession.routing (Step 15). */
  phaseTarget?: PhaseTarget
  startChunkIndex?: number
  onChunkDone: (absoluteIndex: number, text: string) => Promise<void> | void
  contextLabel: (absoluteIndex: number, total: number) => string
  signal?: AbortSignal
  onCountdown?: (msRemaining: number) => void
  delayMs?: number
  /** Forwarded into provider.generate so the pipeline can react to quota
   *  exhaustion / auto-fallback events the provider surfaces mid-call. */
  onProviderEvent?: (event: ProviderEvent) => void
  /** Fires when the provider pauses to retry after a transient error.
   *  The pipeline event forwarder turns this into a `retry_waiting`
   *  PipelineEvent so the UI can show a visible countdown. */
  onRetry?: (attempt: number, waitMs: number) => void
  /** Per-run "slow down" dial from the rate-limit dialog. 1.0 = natural
   *  provider pacing; 3.0 = three times slower. May be a literal number
   *  (fixed for the whole call) or a getter (read fresh before every
   *  chunk — used when the dialog flips the multiplier mid-run). */
  safetyMultiplier?: number | (() => number)
  /** Which provider repairs a chunk the subscription CLI refuses. Defaults to
   *  'gemini', preserving the behaviour from when Gemini was the only
   *  permissive provider wired up. Either way the resolver falls back to the
   *  other rather than skipping the repair entirely. */
  restorePrefer?: 'gemini' | 'openrouter'
  /** Gemini-only per-chunk thinking budget. 0 = DISABLED (cheaper).
   *  undefined = SDK default (model decides). Other providers ignore.
   *  Set per-phase by runPhaseN based on user-toggle + hardcoded
   *  per-phase defaults (Phase 3 chronicle ALWAYS undefined — voice
   *  protection). */
  thinkingBudget?: number
  /** Optional per-chunk skip predicate. When set and returns true for an
   *  absolute chunk index, the loop emits onChunkDone(index, skipText)
   *  synthetically without an API call. Used by Phase 2 to skip chunks
   *  whose grounded text is byte-identical to the raw input (nothing
   *  for audit to flag). The provider's cache lease is still created
   *  on a non-skipped chunk's prefix, so the cache remains valid for
   *  any non-skipped chunks downstream. */
  shouldSkip?: (absoluteIndex: number) => boolean
  /** Synthetic onChunkDone payload for skipped chunks. Default is "".
   *  Phase 2 passes "[]" so its JSON parser doesn't choke on empty. */
  skipText?: (absoluteIndex: number) => string
  /** Phase identifier — used by verbose error messages and the
   *  `tier_escalated` PipelineEvent. Optional for backward compatibility
   *  (legacy callers don't set it); when absent, errors omit the phase
   *  prefix and the escalation event doesn't fire. */
  phaseId?: PhaseId
  /** Lets chunkedGenerate emit pipeline-level events (currently
   *  `tier_escalated`) without round-tripping through onProviderEvent.
   *  Each runPhaseN wires this to its `callbacks.onEvent`. */
  onPipelineEvent?: (event: PipelineEvent) => void
  /** Per-phase: produces the chunk-output text injected when a Claude Code
   *  refusal is detected but NOT repaired in-run (failsafe off, no Gemini key,
   *  or Gemini also failed). Prose phases (3) return a visible banner + hidden
   *  TUSKS-REFUSAL tag (the default when this is omitted); Phase 1 returns the
   *  ungrounded passthrough (`chunk`) so downstream phases aren't polluted by a
   *  banner; JSON phases (2/4) return the empty sentinel (`[]`) so downstream
   *  parsing stays alive. When the returned text carries the tag it also
   *  becomes the RefusalRecord's splice marker. */
  refusalMarker?: (chunkIndex: number, total: number, id: string) => string
  /** Per-phase: the JSON value this phase answers with. Refusal detection
   *  then accepts any output that parses as it, however short — see
   *  RefusalCheckOptions. Unset for prose phases, which keep the length check. */
  expectJson?: '[' | '{'
  /** Per-phase: the grounded source span to record for a refused chunk so a
   *  later repair can re-process it. Defaults to `chunks[chunkIndex]`. Phases
   *  that pass placeholder chunks (Phase 2/4, which read content by index from
   *  separate raw/grounded arrays) override this to return the real span. */
  refusalSourceSpan?: (chunkIndex: number) => string
  /** Per-phase: the chunk-size target used to split this phase's input.
   *  Recorded on a refusal so a repair can deterministically re-derive sibling
   *  spans (e.g. Phase 2 re-chunks the raw transcript to pair with grounded). */
  chunkSizeChars?: number
  /** A prep phase (grounding, audit, extras, condense) whose chunks don't
   *  read each other's output, so "Run prep steps side by side" may send a
   *  few at once. Never set by the chronicle. */
  parallelPrep?: boolean
}

/** How many of this phase's chunks may be in flight at once: 1 unless the
 *  phase is a prep phase, the switch is on, the model is in the cloud and on
 *  a key whose limits leave room. A free Gemini key or a free OpenRouter
 *  model allows a handful of calls a minute, so side by side would only
 *  meet the limit sooner. */
function prepLimit(
  args: ChunkedGenerateArgs,
  provider: LLMProvider,
  usingLocal: boolean,
  model: string,
  remaining: number,
): number {
  if (!args.parallelPrep || !settingsInForce().parallelPrep || usingLocal || remaining < 2) return 1
  if ((provider as { isOnFreeKey?: () => boolean }).isOnFreeKey?.() === true) return 1
  if (args.cloudProvider === 'openrouter' && model.endsWith(':free')) return 1
  return Math.min(PREP_PARALLEL_LIMIT, remaining)
}

/** How long a chunk a subscription turned away for going too fast waits before
 *  it is sent once more. Its CLI does not say how long, and plans count by the
 *  minute. */
const PLAN_LIMIT_WAIT_MS = 60_000

/** Runs a prep phase's chunks a few at a time (parallelPrep.ts). Each chunk
 *  gets its own signal, so a failure can call off the chunks after it, and
 *  retry hooks that drop the pool to one at a time at the first rate limit. */
async function runSideBySide(
  args: ChunkedGenerateArgs,
  from: number,
  total: number,
  limit: number,
  runChunk: (i: number, sink: ChunkSink, args: ChunkedGenerateArgs) => Promise<void>,
): Promise<void> {
  runLog('pipeline', { event: 'prep_side_by_side', phase: args.phaseId, limit, chunks: total - from })
  const waitedOut = new Set<number>()
  const pool = createPrepPool({
    from,
    total,
    limit,
    signal: args.signal,
    sink: {
      done: args.onChunkDone,
      defer: (report) => report(),
    },
    runChunk: (i, sink, signal) =>
      runChunk(i, sink, {
        ...args,
        signal,
        onRetry: (attempt, waitMs) => {
          pool.slowDown('retry')
          args.onRetry?.(attempt, waitMs)
        },
        onProviderEvent: (event) => {
          if (event.kind === 'quota_exhausted') pool.slowDown('quota')
          args.onProviderEvent?.(event)
        },
        // A chunk's pipeline events (a Claude Code refusal is recorded from
        // one) are held with its results, so a chunk that is called off
        // records nothing and the order matches one at a time.
        onPipelineEvent: args.onPipelineEvent
          ? (event) =>
              sink.defer(() => {
                try {
                  args.onPipelineEvent!(event)
                } catch (listenerErr) {
                  console.warn('[chunkedGenerate] onPipelineEvent listener threw:', listenerErr)
                }
              })
          : undefined,
      }).catch(async (err: unknown) => {
        // One at a time, a plan's limit pauses the run. Side by side it may be
        // the three at once that met it, so the chunk waits and goes again
        // alone; met twice, it pauses the run as ever.
        if (waitedOut.has(i) || !passesSoon(err)) throw err
        waitedOut.add(i)
        pool.slowDown('rate_limit')
        await sleepWithCountdown(PLAN_LIMIT_WAIT_MS, signal, args.onCountdown)
        throw Object.assign(new Error('turned away for going too fast', { cause: err }), { status: 429 })
      }),
    onSlowDown: (reason) => {
      runLog('pipeline', { event: 'prep_one_at_a_time', phase: args.phaseId, reason })
      if (!args.phaseId) return
      try {
        args.onPipelineEvent?.({ type: 'prep_one_at_a_time', phase: args.phaseId, reason })
      } catch (listenerErr) {
        console.warn('[chunkedGenerate] onPipelineEvent (prep_one_at_a_time) listener threw:', listenerErr)
      }
    },
  })
  await pool.run()
}

/** The provider and model this phase's chunks go to: a local instance the
 *  phase routes to, the run's cloud provider (moving a paid-only Gemini model
 *  from the Free key to the Paid one), or the legacy active provider. */
export function resolveChunkProvider(
  args: Pick<
    ChunkedGenerateArgs,
    'tier' | 'modelOverride' | 'phaseTarget' | 'cloudProvider' | 'geminiTier' | 'geminiPaidOnlyModels' | 'phaseId' | 'onPipelineEvent'
  >,
): {
  provider: LLMProvider
  model: string
  isLocalTarget: boolean
} {
  const phaseTarget = resolvePhaseProvider(args.phaseTarget)
  let provider: LLMProvider
  let model: string
  if (phaseTarget) {
    provider = phaseTarget.provider
    model = phaseTarget.model
  } else if (args.cloudProvider) {
    // Explicit cloud provider from RunSession.
    model = resolvePhaseModel(args.modelOverride, args.tier)
    // Gemini Free semantics: prefer the Free key, escalate to Paid when
    // this phase's model is paid-only. The list of paid-only model ids is
    // computed at session-build time and passed through unchanged.
    let resolvedGeminiTier = args.geminiTier
    let escalatedFreeToPaid = false
    if (
      args.cloudProvider === 'gemini' &&
      resolvedGeminiTier === 'free' &&
      args.geminiPaidOnlyModels?.includes(model)
    ) {
      resolvedGeminiTier = 'paid'
      escalatedFreeToPaid = true
    }
    provider = getCloudProvider(args.cloudProvider, { geminiTier: resolvedGeminiTier })
    // Hard fail when escalation is needed but no Paid key is configured.
    // Without this guard, the call would dispatch to a Gemini singleton with
    // no key and the user would see a generic SDK error. Be explicit.
    if (escalatedFreeToPaid && !(provider as { hasKey?: () => boolean }).hasKey?.()) {
      const phasePrefix = args.phaseId
        ? `${args.phaseId.replace('_', ' ')}: `
        : ''
      throw new Error(
        `${phasePrefix}model "${model}" is paid-only on the Free Gemini key, ` +
          `but no Paid Gemini key is configured. Add one in Settings → AI and models (Paid tier slot) ` +
          `or pick a Flash model for this phase.`,
      )
    }
    if (escalatedFreeToPaid && args.phaseId && args.onPipelineEvent) {
      // Surface the escalation so the UI can toast "Phase N model X requires
      // Paid — dispatching to the Paid singleton for this phase." Lets the
      // user understand WHY their Free-tier run is hitting Paid quota.
      runLog('pipeline', {
        event: 'tier_escalated',
        phase: args.phaseId,
        model,
        fromTier: 'free',
        toTier: 'paid',
        reason: 'paid_only_model_on_free_tier',
      })
      try {
        args.onPipelineEvent({
          type: 'tier_escalated',
          phase: args.phaseId,
          model,
          fromTier: 'free',
          toTier: 'paid',
          reason: 'paid_only_model_on_free_tier',
        })
      } catch (e) {
        console.warn('[chunkedGenerate] onPipelineEvent listener threw:', e)
      }
    }
  } else {
    // Legacy path — provider id read from `provider_settings` localStorage.
    provider = getActiveProvider()
    model = resolvePhaseModel(args.modelOverride, args.tier)
  }
  return { provider, model, isLocalTarget: !!phaseTarget?.isLocal }
}

const checkedProse = (to: ChunkSink): ChunkSink => ({
  ...to,
  done: (i, text) => to.done(i, withoutNeverShown(text)),
})

/** What there is of an answer that reached its limit before a word of it. */
const NOTHING_YET: Pick<GenerateResponse, 'text' | 'cutShort'> = { text: '', cutShort: true }

/**
 * Per-chunk generation driver shared by every phase. Each phase builds a
 * GenerateRequest for the chunk; we call the active provider once per chunk,
 * pace between calls (cloud only; local servers aren't rate-limited), and
 * forward partial output via onChunkDone.
 */
export async function chunkedGenerate(args: ChunkedGenerateArgs): Promise<void> {
  await ensureProvidersInitialized()
  const total = args.chunks.length
  const startIdx = args.startChunkIndex ?? 0
  const { provider, model, isLocalTarget } = resolveChunkProvider(args)
  const usingLocal = isLocalTarget || (!args.cloudProvider && isLocalProvider())

  // "Skip unchanged chunks" (chunkReuse.ts): read once, so a run that is
  // already going keeps the behaviour it started with.
  const reuse = settingsInForce().reuseChunkReplies

  // Per-phase prefix cache lease (Gemini today; Claude/OpenAI auto-cache
  // via headers so they don't expose createPrefixCache). Cache pays off
  // when there are ≥ 2 chunks — for a single-chunk phase, the create +
  // delete round trips would cost more than they save. The cacheable
  // prefix is invariant across chunks in a given phase (KB + contextual
  // hints), so we sample the first chunk's buildRequest to extract it.
  // With reuse on, the lease is opened at the first chunk that actually
  // goes to the model, so a phase answered entirely from saved replies
  // pays for no cache; otherwise it is opened before the first chunk.
  let cachedContentHandle: string | null = null
  // Opened once: chunks running side by side all wait for the same lease.
  let prefixCacheOpening: Promise<void> | null = null
  const openPrefixCache = (fromIdx: number): Promise<void> =>
    (prefixCacheOpening ??= createPrefixCacheFrom(fromIdx))
  const createPrefixCacheFrom = async (fromIdx: number): Promise<void> => {
    const chunksRemaining = total - fromIdx
    if (
      !usingLocal &&
      chunksRemaining > 1 &&
      typeof provider.createPrefixCache === 'function'
    ) {
      try {
        const probeBase = args.buildRequest(args.chunks[fromIdx], fromIdx, total)
        const probeReq: GenerateRequest = {
          maxOutputTokens: maxOutputTokensFor(provider.name, model),
          safetyMode: 'permissive',
          ...probeBase,
          model,
        }
        const prefixChars =
          (probeReq.systemPrompt?.length ?? 0) + (probeReq.cacheablePrefix?.length ?? 0)
        // K.2.3 / W6 — defensive skip when the probe has an empty
        // cacheable prefix (e.g. Phase 2 audit prompts that don't ship a
        // KB section). Creating a cache for zero bytes is wasted round-
        // trips: Google/SDK reject empty cachedContent, and even when the
        // call succeeds the resulting handle saves nothing on subsequent
        // chunks. Skip and log.
        if (prefixChars === 0) {
          runLog('cache', {
            event: 'cache_skipped',
            reason: 'empty_prefix',
            phase: args.phaseId,
            model,
            chunksRemaining,
          })
        } else {
          cachedContentHandle = await provider.createPrefixCache(probeReq)
          runLog('cache', {
            event: cachedContentHandle ? 'cache_created' : 'cache_skipped',
            phase: args.phaseId,
            model,
            handle: cachedContentHandle,
            prefixChars,
            chunksRemaining,
          })
        }
      } catch (err) {
        // createPrefixCache is supposed to swallow its own errors and
        // return null, but defense in depth — never let a cache attempt
        // sink the whole phase.
        console.warn('[chunkedGenerate] createPrefixCache threw:', err)
        runLog('cache', {
          event: 'cache_create_error',
          phase: args.phaseId,
          model,
          errorPreview: String((err as Error)?.message ?? err).slice(0, 200),
        })
        cachedContentHandle = null
      }
    }
  }
  if (!reuse) await openPrefixCache(startIdx)

  // One chunk, start to finish. `sink` is where its results go: straight to
  // the phase one at a time, or held for their turn when chunks run side by
  // side (parallelPrep.ts). `args` is the phase's own, or a copy whose signal
  // and retry hooks belong to this chunk.
  const runChunk = async (i: number, to: ChunkSink, args: ChunkedGenerateArgs): Promise<void> => {
    // Prose is checked here. Lists are where they are read, and a grounded
    // transcript is the table's own words.
    const sink = args.expectJson || args.phaseId === 'phase1_ground' ? to : checkedProse(to)
    // Per-chunk skip path. Phase 2 uses this when raw === grounded for a
    // chunk — no work for the audit to do, so we save the round trip.
    // We still emit chunk_done so the UI progress bar advances.
    if (args.shouldSkip?.(i)) {
      const synthetic = args.skipText?.(i) ?? ''
      await sink.done(i, synthetic)
      return
    }
    const baseReq = args.buildRequest(args.chunks[i], i, total)
    const req: GenerateRequest = {
      maxOutputTokens: maxOutputTokensFor(provider.name, model),
      safetyMode: 'permissive',
      ...baseReq,
      model,
      // thinkingBudget applies only when the caller (runPhaseN) set it.
      // Undefined = let the SDK / model decide (existing behaviour).
      // Gemini provider conditionally spreads thinkingConfig; other
      // providers ignore.
      ...(args.thinkingBudget !== undefined ? { thinkingBudget: args.thinkingBudget } : {}),
    }

    const source = args.refusalSourceSpan?.(i) ?? args.chunks[i]
    const lacking = (reply: Pick<GenerateResponse, 'text' | 'cutShort'>, about = source) =>
      args.answers ? shortfall(reply.text, about, args.answers, { cutShort: reply.cutShort, expectJson: args.expectJson }) : null

    // A reply saved for this exact request on an earlier run stands in for
    // the call: no pacing, no prefix cache, nothing charged.
    const replyKey = reuse ? keyForRequest(provider, req) : null
    if (replyKey) {
      const saved = await findSavedReply(replyKey)
      if (saved !== null && !lacking({ text: saved })) {
        runLog('chunk', {
          event: 'chunk_reused',
          phase: args.phaseId,
          index: i,
          totalChunks: total,
          model,
          outputChars: saved.length,
        })
        recordReusedReply()
        await sink.done(i, saved)
        return
      }
    }
    if (reuse) await openPrefixCache(i)

    // Pace BEFORE the call. The provider's RateLimitState tracks the last
    // call timestamp + the harvested rate-limit headers, so the right
    // spacing is whatever it returns. Local providers and `args.delayMs`
    // overrides skip the provider math.
    const promptChars =
      (req.systemPrompt?.length ?? 0) +
      (req.cacheablePrefix?.length ?? 0) +
      (req.userPrompt?.length ?? 0)
    const estimatedInputTokens = estimateTokensFromChars(promptChars)
    await pace(async () => {
      let delay: number
      if (args.delayMs !== undefined) {
        delay = args.delayMs
      } else if (usingLocal) {
        delay = 0
      } else {
        const mult =
          typeof args.safetyMultiplier === 'function'
            ? args.safetyMultiplier()
            : args.safetyMultiplier ?? 1
        delay = provider.getNextDelayMs?.(estimatedInputTokens, mult, model) ?? 0
      }
      if (delay > 0) {
        await sleepWithCountdown(delay, args.signal, args.onCountdown)
      }
    })

    // Per-chunk timing for the diagnostic stream. The chunk_started
    // event includes the prompt size + token estimate so the user can
    // see "phase 3 chunk 12 sent 8.4kB / 2400 tokens to gemini-2.5-pro";
    // the chunk_finished pair includes latency + output size so a hang
    // is localized to a specific chunk index.
    const chunkStartTs = Date.now()
    runLog('chunk', {
      event: 'chunk_started',
      phase: args.phaseId,
      index: i,
      totalChunks: total,
      model,
      tier: args.geminiTier,
      promptChars,
      estimatedTokens: estimatedInputTokens,
      cachedHandle: cachedContentHandle ?? null,
    })
    const refusalIn = (reply: string) =>
      detectRefusal(reply, req.userPrompt?.length, {
        expectJson: args.expectJson,
        // A copy is about as long as its source; a refusal is not.
        ...(args.phaseId === 'phase1_ground' && reply.length >= args.chunks[i].length / 2 ? { copiedFrom: args.chunks[i] } : {}),
      })
    const isRefusal = (check: ReturnType<typeof detectRefusal>) =>
      check.refused && (args.cloudProvider === 'claudeCode' || check.reason === 'refusal_phrase')
    /** What goes in a refused part's place, once it is recorded: what the
     *  opt-in failsafe's AI wrote (Claude Code's refusals only), or else a mark
     *  the user can have repaired by another of their AIs. Prose gets a banner,
     *  grounding the text as it was, a list an empty one. `kept` is prose the AI
     *  wrote before it stopped: it stays, with the mark after it. */
    const standIn = async (refusedText: string, reason = 'declined', kept = ''): Promise<string> => {
      let replacementText = ''
      if (args.cloudProvider === 'claudeCode' && getClaudeFailsafeEnabled()) {
        // Who repairs a refusal is resolved rather than hardcoded: a
        // user with no Gemini key used to get no repair at all, and the
        // refusal became a durable hole in the chronicle. See
        // restoreTarget.ts for why DeepSeek V4 Pro is the OpenRouter pick.
        // The user's chosen repair model, falling back to whatever is
        // actually configured. Both halves matter: a preference for a
        // provider with no key must not mean no repair at all.
        const target = resolveChosenRestoreTarget(getFailsafeTarget())
        const gem = target
          ? getCloudProvider(target.provider, { geminiTier: args.geminiTier ?? 'auto' })
          : null
        if (target && gem) {
          const gemModel = target.model
          try {
            await paceBeforeRerun(args, gem, req)
            // What Tomes never has written is not handed on to be tried elsewhere.
            const gemRes = await rerunOnProvider(
              args,
              gem,
              { ...req, userPrompt: withoutNeverShown(req.userPrompt), model: gemModel, safetyMode: 'permissive' },
              args.contextLabel(i, total) + ` [${target.label} — claude refusal]`,
            )
            if (gemRes.text.trim() && !refusalIn(gemRes.text).refused && !leavesOut(lacking(gemRes))) {
              // What the review page finds and edits is what was written.
              replacementText = sink === to ? gemRes.text : withoutNeverShown(gemRes.text)
              runLog('chunk', {
                event: 'claude_refusal_repaired',
                phase: args.phaseId,
                index: i,
                gemModel,
                outputChars: replacementText.length,
              })
            }
          } catch (gemErr) {
            if (stopsTheRun(gemErr)) throw gemErr
            runLog('pipeline', {
              event: 'claude_refusal_repair_failed',
              phase: args.phaseId,
              index: i,
              error: (gemErr as Error)?.message ?? String(gemErr),
            })
          }
        }
      }

      const repaired = replacementText.length > 0
      let text = replacementText
      let refusalId: string | undefined
      let marker = ''
      if (!repaired) {
        // Unrepaired: inject the per-phase chunk output. Prose phases get
        // a visible banner + hidden tag (default); Phase 1 gets the
        // ungrounded passthrough; JSON phases get the empty sentinel. The
        // injected text REPLACES the refused text in the output so the
        // refusal/blank never silently lands in the document.
        refusalId = genRefusalId()
        const injected = kept
          ? withCutMark(kept, i, total, refusalId)
          : args.refusalMarker
            ? args.refusalMarker(i, total, refusalId)
            : buildRefusalMarker(args.phaseId ?? 'phase3_chronicle', i, total, refusalId)
        text = injected
        // The record's splice anchor is the injected text ONLY when it
        // carries our tag (prose banner). Phase 1 passthrough / JSON
        // sentinels have no unique anchor → empty marker (manifest-only).
        marker = parseRefusalMarkers(injected).includes(refusalId) ? injected : ''
      }

      // vlog stays light (no full text — it would bloat the diagnose
      // ring); the full texts ride the UI event only.
      runLog('pipeline', {
        event: 'auto_fallback',
        phase: args.phaseId,
        index: i,
        totalChunks: total,
        reason: 'claude_refusal',
        refusalReason: reason,
        repaired,
      })
      try {
        args.onPipelineEvent?.({
          type: 'auto_fallback',
          phase: args.phaseId!,
          provider: provider.name,
          reason: 'claude_refusal',
          chunkIndex: i,
          totalChunks: total,
          transcriptExcerpt: args.refusalSourceSpan ? args.refusalSourceSpan(i) : args.chunks[i],
          refusedText,
          replacementText,
          repaired,
          refusalId,
          marker,
          chunkSizeChars: args.chunkSizeChars,
        })
      } catch (listenerErr) {
        console.warn('[chunkedGenerate] onPipelineEvent (claude_refusal) listener threw:', listenerErr)
      }
      return text
    }
    /** A reply as it goes in the output. An empty or tiny one is only taken for
     *  a refusal from Claude Code; words that refuse are, from any AI. */
    const orStandIn = async (reply: Pick<GenerateResponse, 'text' | 'cutShort'>, by: LLMProvider): Promise<string> => {
      const check = refusalIn(reply.text)
      if (isRefusal(check) && !reply.cutShort) return standIn(reply.text, check.reason)
      const short = lacking(reply)
      if (!short) return reply.text
      const tell = (event: string) => runLog('chunk', { event, phase: args.phaseId, index: i, totalChunks: total, model, short })
      tell('chunk_cut_short')
      const whole = await inPieces(by, 0, 1)
      if (whole !== null && !(short === 'thin' && lacking({ text: whole }) === 'thin')) {
        tell('chunk_written_in_pieces')
        return whole
      }
      // Prose that says something is kept, and named as short of the session. A
      // copy or a list is not: the text as it was, or none, takes its place.
      const prose = args.answers === 'prose' ? withoutNeverShown(splitWhereWeAre(reply.text).prose).trim() : ''
      return standIn(reply.text, 'cut_short', prose.length > source.length / 20 ? prose : '')
    }
    /** The stretch of this part between two fractions of it, asked for in two
     *  halves, and a half that is cut again in two more; null when a piece still
     *  comes back short, or is refused. */
    const inPieces = async (by: LLMProvider, from: number, to: number, before = ''): Promise<string | null> => {
      const middle = (from + to) / 2
      const written: string[] = []
      for (const [a, b] of [[from, middle], [middle, to]]) {
        const about = stretchOf(source, a, b)
        if (!about.trim()) return null
        const soFar = joinAnswers([before, ...written].filter(Boolean), args.expectJson)
        const piece = args.buildPieceRequest?.(i, a, b) ?? args.buildRequest(stretchOf(args.chunks[i], a, b), i, total, soFar)
        const pieceReq: GenerateRequest = { ...req, ...piece }
        await pace(() => paceBeforeRerun(args, by, pieceReq).then(() => {}))
        let reply: Pick<GenerateResponse, 'text' | 'cutShort'>
        try {
          reply = await rerunOnProvider(args, by, pieceReq, `${args.contextLabel(i, total)} (in smaller pieces)`)
        } catch (err) {
          if (stopsTheRun(err)) throw err
          if (refusalBehind(err)) return null
          if (!isCutShort(err)) throw err
          reply = NOTHING_YET
        }
        const short = lacking(reply, about)
        if (!short && isRefusal(refusalIn(reply.text))) return null
        // A quarter is the smallest piece worth asking for.
        const text = short !== 'cut' ? reply.text : to - from === 1 ? await inPieces(by, a, b, soFar) : null
        if (text === null) return null
        written.push(text)
      }
      return joinAnswers(written, args.expectJson)
    }
    /** A stopped run and its spending limit are never taken for a refusal. */
    const stopsTheRun = (e: unknown) =>
      args.signal?.aborted === true || (e as { isRunSpendCap?: boolean })?.isRunSpendCap === true
    let text: string
    // Only a reply the model gave as asked is saved for reuse: a refused,
    // repaired or skipped chunk is asked again on the next run.
    let reusable = false
    try {
      const result = await provider.generate(req, {
        signal: args.signal,
        contextLabel: args.contextLabel(i, total),
        onProviderEvent: args.onProviderEvent,
        onRetry: args.onRetry,
        cachedContentHandle: cachedContentHandle ?? undefined,
      })
      text = result.text
      reusable = true
      runLog('chunk', {
        event: 'chunk_finished',
        phase: args.phaseId,
        index: i,
        totalChunks: total,
        latencyMs: Date.now() - chunkStartTs,
        outputChars: text.length,
        usage: result.usage,
      })

      const written = await orStandIn(result, provider)
      reusable = written === text
      text = written
    } catch (err) {
      // Past its limit before it wrote anything.
      if (args.answers && isCutShort(err)) {
        await sink.done(i, await orStandIn(NOTHING_YET, provider))
        return
      }
      let failure: unknown = err

      // Free→Paid fallback for transient 5xx. When a chunk routed to the
      // Free Gemini singleton exhausts its retries on an UNAVAILABLE/503
      // (Google's "this model is currently experiencing high demand"),
      // reissue the same chunk via the Paid singleton if one is configured.
      // This unsticks Smart Budget runs (which pin Phase 1+2 to Free Flash)
      // when Google's free tier has a bad afternoon — the alternative is
      // ~74 brittle calls per Session-24-sized run with any single 503
      // killing everything. Costs ~$0.001 per rescued chunk. Only fires
      // for explicit-Free dispatch (the 'auto' tier already has its own
      // swap path; 'paid' has nothing to fall back to). A part Google blocked
      // for what is in it is never sent to the other key: it is a refused part.
      const isFreeGeminiTransient =
        args.cloudProvider === 'gemini' &&
        args.geminiTier === 'free' &&
        !refusalBehind(err) &&
        isTransientServerError(err)
      if (isFreeGeminiTransient) {
        const paidProvider = getCloudProvider('gemini', { geminiTier: 'paid' })
        const paidHasKey = (paidProvider as { hasKey?: () => boolean }).hasKey?.() ?? false
        if (paidHasKey) {
          runLog('pipeline', {
            event: 'auto_fallback',
            phase: args.phaseId,
            index: i,
            totalChunks: total,
            model,
            fromTier: 'free',
            toTier: 'paid',
            reason: 'free_transient_5xx',
            errorPreview: String((err as Error)?.message ?? err).slice(0, 200),
          })
          announceTierFallback(
            args.onPipelineEvent,
            { phase: args.phaseId!, reason: 'free_transient_5xx', chunkIndex: i, model },
            {
              site: 'free_transient_5xx_auto_fallback',
              warning: '[chunkedGenerate] onPipelineEvent (auto_fallback) listener threw:',
            },
          )
          // K.2.1 / B3 — pace BEFORE the paid retry so Paid's
          // RateLimitState is respected on the transient-5xx
          // escalation path.
          const paidPaceDelay = await paceBeforeRerun(args, paidProvider, req)
          const retryStartTs = Date.now()
          // Reissue with the same req object — caches keyed to the Free
          // singleton don't carry over to Paid, but the prefix is small
          // enough on Phase 1+2 (compact KB) that one uncached call costs
          // pennies. Don't pass cachedContentHandle for the paid retry.
          try {
            const result = await rerunOnProvider(
              args,
              paidProvider,
              req,
              args.contextLabel(i, total) + ' [paid fallback]',
            )
            text = result.text
            runLog('chunk', {
              event: 'chunk_finished',
              phase: args.phaseId,
              index: i,
              totalChunks: total,
              latencyMs: Date.now() - retryStartTs,
              outputChars: text.length,
              usage: result.usage,
              fallbackFrom: 'free',
              fallbackTo: 'paid',
              paidPaceDelayMs: paidPaceDelay,
            })
            await sink.done(i, await orStandIn(result, paidProvider))
            return
          } catch (paidErr) {
            if (args.answers && isCutShort(paidErr)) {
              await sink.done(i, await orStandIn(NOTHING_YET, paidProvider))
              return
            }
            runLog('chunk', {
              event: 'chunk_error',
              phase: args.phaseId,
              index: i,
              totalChunks: total,
              latencyMs: Date.now() - chunkStartTs,
              errorName: (paidErr as Error)?.name ?? 'Error',
              errorPreview: String((paidErr as Error)?.message ?? paidErr).slice(0, 200),
              fallbackAttempted: 'free_to_paid',
            })
            // The paid key's own answer decides: a refusal marks the chunk below.
            failure = paidErr
          }
        }
      }
      // The AI declined this chunk, or its provider's filter did. Asking again
      // gives the same answer, so the chunk is marked and the run carries on.
      const blocked = (failure as Error & { isProhibitedContent?: boolean })?.isProhibitedContent === true
      const declined = blocked ? (failure as Error) : refusalBehind(failure)
      if (declined && !usingLocal) {
        const blockReason = (failure as Error & { prohibitedBlockReason?: string }).prohibitedBlockReason
        runLog('chunk', {
          event: 'chunk_soft_skipped',
          phase: args.phaseId,
          index: i,
          totalChunks: total,
          latencyMs: Date.now() - chunkStartTs,
          reason: blocked ? 'prohibited_content' : 'refused',
          blockReason,
          model,
          tier: args.geminiTier,
        })
        // Capture-on-block: when the user has opted into persisting the
        // rejected chunk's full prompt body (DiagnosticsCard toggle), POST
        // it to the diagnose endpoint so future probe runs can use this
        // exact content as a ground-truth fixture. Fire-and-forget; never
        // block the run. Default OFF — capture only fires when
        // the user has explicitly enabled it for the diagnostic session.
        if (blocked && currentRunContext().diagnostics.keepBlockedChunks()) {
          const fullPrompt =
            (req.systemPrompt ?? '') +
            (req.cacheablePrefix ? '\n\n' + req.cacheablePrefix : '') +
            (req.userPrompt ?? '')
          void appFetch('/api/diagnose/capture-blocked-chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              phase: args.phaseId,
              index: i,
              totalChunks: total,
              model,
              tier: args.geminiTier,
              blockReason,
              prompt: fullPrompt,
            }),
            keepalive: true,
          }).catch((captureErr) => {
            // Capture failure must never affect the run: log and swallow.
            console.warn('[chunkedGenerate] capture-blocked-chunk failed:', captureErr)
          })
        }
        await sink.done(i, await standIn(declined.message.slice(0, 1_000)))
        return
      }
      if (failure !== err) throw failure
      runLog('chunk', {
        event: 'chunk_error',
        phase: args.phaseId,
        index: i,
        totalChunks: total,
        latencyMs: Date.now() - chunkStartTs,
        errorName: (err as Error)?.name ?? 'Error',
        errorPreview: String((err as Error)?.message ?? err).slice(0, 200),
      })
      throw err
    }
    if (replyKey && reusable && isReusableReply(text, req, args.expectJson)) await saveReply(replyKey, text)
    await sink.done(i, text)
  }

  // Prep phases may send a few chunks at once ("Run prep steps side by side",
  // G6). Each call still waits for its pacing delay, worked out one chunk at
  // a time; providers count that delay from the last reply, not the last
  // request, so the rate-limit fallback (parallelPrep.ts) covers the rest.
  const sideBySide = prepLimit(args, provider, usingLocal, model, total - startIdx)
  let paceChain: Promise<void> = Promise.resolve()
  const pace = (fn: () => Promise<void>): Promise<void> => {
    if (sideBySide <= 1) return fn()
    const turn = paceChain.then(fn)
    paceChain = turn.catch(() => undefined)
    return turn
  }

  try {
    if (sideBySide <= 1) {
      const direct: ChunkSink = {
        done: args.onChunkDone,
        defer: (report) => report(),
      }
      for (let i = startIdx; i < total; i++) {
        if (args.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        await runChunk(i, direct, args)
      }
    } else {
      await runSideBySide(args, startIdx, total, sideBySide, runChunk)
    }
  } finally {
    if (cachedContentHandle && typeof provider.deletePrefixCache === 'function') {
      runLog('cache', {
        event: 'deletePrefixCache',
        handle: cachedContentHandle,
        phase: args.phaseId,
      })
      await provider.deletePrefixCache(cachedContentHandle).catch((err) => {
        runLog('cache', {
          event: 'deletePrefixCache_error',
          handle: cachedContentHandle,
          errorPreview: String((err as Error)?.message ?? err).slice(0, 200),
        })
      })
    }
  }
}

/** How a phase routes one extra request of its own: its connection and model.
 *  No pipeline events and no phase, so a refusal or a fallback on it is never
 *  reported as one of the phase's parts. */
export type SingleRequestRoute = Pick<
  ChunkedGenerateArgs,
  | 'tier'
  | 'modelOverride'
  | 'phaseTarget'
  | 'cloudProvider'
  | 'geminiTier'
  | 'geminiPaidOnlyModels'
  | 'signal'
  | 'safetyMultiplier'
  | 'onCountdown'
  | 'onProviderEvent'
  | 'onRetry'
>

/** One request beside a phase's parts, for something the phase can do without:
 *  '' when it is refused or fails. A cancelled run and the run's spending
 *  limit still stop the run, as any request does. */
export async function singleRequest(args: {
  prompt: string
  route: SingleRequestRoute
  label: string
  /** The run log's name for a failure. */
  failedEvent: string
  maxOutputTokens?: number
  expectJson?: '[' | '{'
}): Promise<string> {
  const { prompt, route, label, failedEvent, maxOutputTokens, expectJson } = args
  let reply = ''
  try {
    await chunkedGenerate({
      ...route,
      chunks: [prompt],
      buildRequest: (userPrompt) => ({ systemPrompt: '', userPrompt, ...(maxOutputTokens ? { maxOutputTokens } : {}) }),
      onChunkDone: (_i, text) => {
        reply = text
      },
      contextLabel: () => label,
      expectJson,
      refusalMarker: () => '',
    })
  } catch (err) {
    if (route.signal?.aborted || (err as { isRunSpendCap?: boolean }).isRunSpendCap === true) throw err
    runLog('pipeline', { event: failedEvent, error: String((err as Error)?.message ?? err).slice(0, 200) })
  }
  return reply
}
