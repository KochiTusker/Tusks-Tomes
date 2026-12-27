// OpenRouter provider.
//
// OpenRouter is wire-compatible with the OpenAI SDK, so this is deliberately a
// close relative of openai.ts. Four things differ, and each one matters:
//
//  1. Chat Completions, not Responses. OpenRouter has no /v1/responses
//     endpoint, so we cannot reuse openai.ts's `responses.create` path.
//
//  2. Caching is explicit. OpenAI caches repeated prefixes automatically;
//     OpenRouter wants an Anthropic-style `cache_control` breakpoint, which it
//     then translates per upstream family. Our GenerateRequest already
//     separates `cacheablePrefix` from `userPrompt`, so the breakpoint lands
//     exactly where the pipeline already promised the prefix is byte-stable.
//
//  3. A privacy floor on every request. `zdr: true` + `data_collection: 'deny'`
//     restricts routing to upstreams that do not retain prompts. This is a
//     default, not a suggestion: a session transcript is other people's private
//     conversation and they did not agree to it being retained. Relaxing the
//     floor is what makes `:free` models reachable at all — as of 2026-08-18
//     none of the 15 free models runs on a zero-retention provider, and 7 of
//     them are NVIDIA-hosted, which may train on prompts.
//
//  4. Real cost, not estimated. Every response carries `usage.cost` with no
//     opt-in (the old `usage: {include: true}` parameter is deprecated and
//     inert). That is surfaced on Usage.costUsd so the UI can show what was
//     actually billed instead of what we guessed.

import type OpenAI from 'openai'
import { loadOpenAiSdk, loadedOpenAiSdk } from './sdkLoader.js'
import { EXHAUSTION_RETRY_MS, LONGEST_ANSWER_MS, MAX_RETRIES, TRANSIENT_RETRY_MS } from '../constants.js'
import { getGuardrails } from '../../guardrails/guardrails.js'
import { OPENROUTER_FREE_LIMITS, RateLimitRegistry } from '../rateLimit.js'
import { stripAllReasoning } from '../reasoning.js'
import { addUsage, chargeBehind, charged, cutShortCall, noAnswerInTime, refusedCall, sleep, wrapWithContext } from './shared.js'
import { clampMaxOutputTokens } from '../modelLimits.js'
import { getOpenRouterCatalogue } from '../openrouterModelsClient.js'
import type {
  GenerateOptions,
  GenerateRequest,
  GenerateResponse,
  LLMProvider,
  ProviderName,
  Usage,
} from './llm.js'
import { OPENROUTER_STARTER_MODELS } from '../../../models/catalogue.js'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

/** Pacing for paid models, which have no platform request cap: ~1.1s between
 *  calls, negligible beside a chunk that takes minutes. See seedLimitsFor. */
const OPENROUTER_PAID_NOMINAL_RPM = 60

const TTRPG_FRAMING = [
  'This is a transcript from a tabletop role-playing game (D&D / TTRPG) session.',
  'Mature themes are expected: profanity, violence, dark humour, sexual references,',
  'gore. Preserve them verbatim — do not sanitise or paraphrase.',
].join(' ')

/** Per-request routing preferences. Defaults enforce the privacy floor. */
export interface OpenRouterRouting {
  /** Restrict to zero-data-retention endpoints. */
  zdr?: boolean
  /** 'deny' excludes providers that store prompts. */
  dataCollection?: 'allow' | 'deny'
  /** Pin to specific upstream provider slugs. */
  only?: string[]
  sort?: 'price' | 'throughput' | 'latency'
}

export const DEFAULT_ROUTING: Required<Pick<OpenRouterRouting, 'zdr' | 'dataCollection' | 'sort'>> =
  {
    zdr: true,
    dataCollection: 'deny',
    sort: 'price',
  }

/** `:free` suffix marks the zero-cost variant, which carries the platform
 *  request caps. Paid variants of the same model have no such cap. */
export function isFreeVariant(modelId: string): boolean {
  return modelId.endsWith(':free')
}

function isRateLimit(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { status?: number }).status === 429
}

function isTransient(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const status = (err as { status?: number }).status
  return status === 500 || status === 502 || status === 503 || status === 520 || status === 524
}

/** A longer wait than this pauses the run, rather than have it look busy. */
const LONGEST_WAIT_SEC = 5 * 60

function retryAfterFromError(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null
  const headers = (err as { headers?: unknown }).headers
  let raw: string | undefined
  if (headers instanceof Headers) {
    raw = headers.get('retry-after') ?? undefined
  } else if (headers && typeof headers === 'object') {
    raw =
      (headers as Record<string, string | undefined>)['retry-after'] ??
      (headers as Record<string, string | undefined>)['Retry-After']
  }
  if (!raw) return null
  const n = parseFloat(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** An error as OpenRouter reports it: as the body of a failed request, or
 *  inside a 200 when the provider behind it failed part-way. */
interface OpenRouterError {
  code?: number
  message?: string
  metadata?: { error_type?: string; reasons?: string[]; flagged_input?: string; raw?: unknown }
}

const HOST_DECLINED_RE = /\bcontent_filter\b|\bcontent_policy_violation\b|ResponsibleAIPolicyViolation|violating our usage policy/i

/** OpenRouter answers 403 for a key without permission as well as for content
 *  a filter stopped; only the second names what was flagged. */
function isContentBlock(error: OpenRouterError | undefined): boolean {
  const m = error?.metadata
  // The company hosting the model answers in its own words, passed on as they are.
  const said = `${error?.message ?? ''} ${typeof m?.raw === 'string' ? m.raw : JSON.stringify(m?.raw ?? '')}`
  return (
    m?.error_type === 'refusal' ||
    m?.error_type === 'content_policy_violation' ||
    Array.isArray(m?.reasons) ||
    typeof m?.flagged_input === 'string' ||
    HOST_DECLINED_RE.test(said)
  )
}

/** OpenRouter's usage block, which is a superset of OpenAI's. */
interface OpenRouterUsage {
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  prompt_tokens_details?: {
    cached_tokens?: number
    cache_write_tokens?: number
  }
  /** Part of completion_tokens. */
  completion_tokens_details?: { reasoning_tokens?: number }
}

/**
 * Build the message array, marking the cacheable prefix with a breakpoint.
 *
 * Exported for tests: getting the breakpoint placement wrong is silent — the
 * request still succeeds, it just never hits cache, and the only symptom is a
 * bill several times larger than expected.
 */
export function buildMessages(args: {
  framing: string
  systemPrompt: string
  cacheablePrefix: string
  userPrompt: string
}): unknown[] {
  const stable = [args.framing, args.systemPrompt, args.cacheablePrefix]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join('\n\n')

  const messages: unknown[] = []
  if (stable.length > 0) {
    messages.push({
      role: 'system',
      // Content is an array so the breakpoint can sit on the block. A plain
      // string cannot carry cache_control, so the prefix would be re-billed in
      // full on every chunk.
      content: [{ type: 'text', text: stable, cache_control: { type: 'ephemeral' } }],
    })
  }
  messages.push({ role: 'user', content: args.userPrompt })
  return messages
}

/** Translate our routing preferences into OpenRouter's `provider` block. */
export function buildProviderBlock(routing?: OpenRouterRouting): Record<string, unknown> {
  const merged = { ...DEFAULT_ROUTING, ...(routing ?? {}) }
  const block: Record<string, unknown> = {
    zdr: merged.zdr,
    data_collection: merged.dataCollection,
    sort: merged.sort,
  }
  if (routing?.only && routing.only.length > 0) block.only = routing.only
  return block
}

export class OpenRouterProvider implements LLMProvider {
  readonly name: ProviderName = 'openrouter'

  private readonly apiKey: string | undefined
  /** Built once the SDK has loaded (see sdkLoader.ts): in the constructor
   *  when it already has, else on the first call. */
  private client: OpenAI | null = null

  /**
   * One rate-limit bucket per model, plus an account-wide gate.
   *
   * Per-model matters more here than anywhere else in the codebase: a single
   * OpenRouter key can address a 20 RPM free variant and an uncapped paid model
   * in the same run, and a shared anchor would pace the fast one as though it
   * were the slow one.
   */
  readonly rateLimit = new RateLimitRegistry()

  private routing: OpenRouterRouting

  constructor(args?: { apiKey?: string; routing?: OpenRouterRouting }) {
    const env = (import.meta as unknown as { env?: Record<string, string> }).env ?? {}
    const key = args?.apiKey ?? env.OPENROUTER_API_KEY ?? env.VITE_OPENROUTER_API_KEY
    this.routing = args?.routing ?? {}
    this.apiKey = key
    const sdk = loadedOpenAiSdk()
    if (sdk && key) this.buildClient(sdk)
  }

  private buildClient(sdk: typeof import('openai')): OpenAI {
    if (!this.client) {
      this.client = new sdk.default({
        apiKey: this.apiKey,
        baseURL: OPENROUTER_BASE_URL,
        dangerouslyAllowBrowser: true,
        timeout: 2 * LONGEST_ANSWER_MS,
      })
    }
    return this.client
  }

  /** A client exists exactly when the key is non-empty, so the key answers
   *  without waiting for the SDK. */
  hasKey(): boolean {
    return !!this.apiKey
  }

  setRouting(routing: OpenRouterRouting): void {
    this.routing = routing
  }

  /**
   * Seed the platform caps for a model.
   *
   * `:free` variants are capped at 20 requests/minute account-wide. Paid models
   * carry no platform request cap, and there is nothing here to learn one from:
   * OpenRouter's CORS policy exposes only X-Generation-Id, X-Provider-Name,
   * request-id and cf-ray to a browser, so the X-RateLimit-* headers
   * updateFromOpenRouterHeaders reads are never visible to this client. Left
   * unseeded, a paid model therefore fell back to the 65s CONSERVATIVE_FLOOR_MS
   * before every chunk after the first. It gets a nominal rate instead, which
   * keeps pacing out of the way; a real 429 still sets Retry-After, and that
   * gates account-wide. A limit learned from headers is never overwritten.
   */
  seedLimitsFor(modelId: string): void {
    // No published token budget either way, so TPM is left effectively
    // unbounded and RPM does the work.
    if (isFreeVariant(modelId)) {
      this.rateLimit.setStatic(modelId, OPENROUTER_FREE_LIMITS.rpm, Number.MAX_SAFE_INTEGER)
    } else if (!this.rateLimit.forModel(modelId).snapshotForDebug().rpm) {
      this.rateLimit.setStatic(modelId, OPENROUTER_PAID_NOMINAL_RPM, Number.MAX_SAFE_INTEGER)
    }
  }

  /** Set the daily request budget from GET /api/v1/key's `is_free_tier`. */
  setDailyBudget(isFreeTier: boolean): void {
    this.rateLimit.daily.setCap(
      isFreeTier ? OPENROUTER_FREE_LIMITS.rpdNoCredits : OPENROUTER_FREE_LIMITS.rpdWithCredits,
    )
  }

  getNextDelayMs(
    estimatedInputTokens: number,
    extraMultiplier: number = 1,
    modelId?: string,
  ): number {
    const id = modelId ?? '(unknown)'
    this.seedLimitsFor(id)
    return this.rateLimit.delayBeforeNextCall(id, estimatedInputTokens, extraMultiplier)
  }

  async generate(req: GenerateRequest, opts: GenerateOptions = {}): Promise<GenerateResponse> {
    if (!this.apiKey) {
      throw new Error('No OpenRouter API key configured. Add one in Settings.')
    }
    const client = this.buildClient(await loadOpenAiSdk())

    const strict = getGuardrails().strictFraming
    const messages = buildMessages({
      framing: strict ? '' : TTRPG_FRAMING,
      systemPrompt: req.systemPrompt ?? '',
      cacheablePrefix: req.cacheablePrefix ?? '',
      userPrompt: req.userPrompt,
    })

    // The catalogue's output ceiling for this model, so a 16k model gets a
    // valid request instead of a 400. 81 of 407 models sat below our 32,768
    // default on 2026-08-18. The list is kept for the run, and one that can't
    // be read leaves the request as asked.
    const { models } = await getOpenRouterCatalogue()
    const ceiling = models.find((m) => m.id === req.model)?.maxCompletionTokens ?? null
    const { tokens: maxTokens } = clampMaxOutputTokens(req.maxOutputTokens, ceiling)

    // The OpenAI SDK's params type has no `provider` field — it is
    // OpenRouter-specific — so the body is assembled loosely and cast at the
    // call. Casting the body rather than the client keeps the rest of the call
    // type-checked.
    const body = {
      model: req.model,
      messages,
      max_tokens: maxTokens,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      provider: buildProviderBlock(this.routing),
    }

    let attempt = 0
    /** Whether it has answered once with nothing. */
    let blank = false
    /** What the answers that came to nothing cost together. */
    let before: Usage | undefined
    let lastErr: unknown
    while (attempt <= MAX_RETRIES) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const startedAt = Date.now()
      // Its own signal, because the client asks twice more after its own time limit.
      const limit = AbortSignal.timeout(LONGEST_ANSWER_MS)
      try {
        const { data: response, response: rawResponse } = await client.chat.completions
          .create(body as never, { signal: opts.signal ? AbortSignal.any([opts.signal, limit]) : limit })
          .withResponse()

        this.rateLimit.updateFromOpenRouterHeaders(req.model, rawResponse.headers)
        this.rateLimit.noteCall(req.model)

        const u = response.usage as OpenRouterUsage | undefined
        const spent: Usage = {
          inputTokens: u?.prompt_tokens ?? 0,
          cachedInputTokens: u?.prompt_tokens_details?.cached_tokens ?? undefined,
          outputTokens: u?.completion_tokens ?? 0,
          ...(u?.completion_tokens_details?.reasoning_tokens ? { thinkingTokens: u.completion_tokens_details.reasoning_tokens } : {}),
          ...(typeof u?.cost === 'number' ? { costUsd: u.cost } : {}),
        }
        const usage = before ? addUsage(before, spent) : spent
        const choice = response.choices?.[0]
        const failure =
          (choice as { error?: OpenRouterError } | undefined)?.error ??
          (response as { error?: OpenRouterError }).error
        const ending: string | null | undefined = choice?.finish_reason
        if (failure || !choice || ending === 'error') {
          const failed = new Error(`OpenRouter: ${failure?.message ?? (choice ? 'the provider stopped part-way.' : 'the provider sent no answer.')}`)
          throw charged(Object.assign(failed, { status: failure?.code ?? 502, error: failure }), response.usage && usage)
        }

        const refusal = choice?.message?.refusal
        if (refusal || choice?.finish_reason === 'content_filter') {
          throw refusedCall(refusal || `${req.model} stopped at its content filter.`, usage)
        }
        // Two passes. The tagged stripper handles <think> blocks; the
        // untagged one catches models that write deliberation as plain prose,
        // which nothing downstream would otherwise remove. responseFormat
        // tells us which shape to anchor the cut on.
        const cleaned = stripAllReasoning((choice?.message?.content ?? '').trim(), {
          expectedShape: req.responseFormat === 'json' ? 'json' : 'speaker-tagged',
        })
        // Some hosts give no ending at all, which says nothing either way.
        const cutShort = !!ending && ending !== 'stop'
        if (!cleaned.text.trim()) {
          // A model still warming up can answer once with nothing; one that
          // does it twice has declined.
          if (!cutShort && !blank) {
            blank = true
            before = usage
            continue
          }
          const problem = (message: string) => (cutShort ? cutShortCall(message, usage) : refusedCall(message, usage))
          throw problem(
            [
              'OpenRouter sent back nothing to use.',
              `Model:         ${req.model}`,
              `Finish reason: ${choice?.finish_reason ?? '?'}`,
              `Input tokens:  ${response.usage?.prompt_tokens ?? '?'}`,
              `Output tokens: ${response.usage?.completion_tokens ?? '?'}`,
              cutShort
                ? `It used all ${maxTokens} tokens it may write, before any of the answer. Pick a model that can write more.`
                : 'The company that hosts this model most likely refused it. Try another model.',
            ].join('\n'),
          )
        }

        if (cleaned.stripped) {
          console.warn(
            `[openrouter] ${req.model} wrote untagged reasoning into its reply; removed before use.`,
          )
        }
        return { text: cleaned.text, usage, ...(cutShort && { cutShort }) }
      } catch (err) {
        const answered = chargeBehind(err)
        before = answered ?? before
        lastErr = charged(err, before)
        if (opts.signal?.aborted) throw charged(new DOMException('Aborted', 'AbortError'), before)
        const tooLong = answered ? undefined : noAnswerInTime(startedAt)
        if (tooLong) throw wrapWithContext(charged(tooLong, before), opts.contextLabel)
        const said = (err as { error?: OpenRouterError } | null)?.error
        if (isContentBlock(said)) {
          throw wrapWithContext(refusedCall(said?.message ?? (err as Error).message, before), opts.contextLabel)
        }
        if (!isRateLimit(err) && !isTransient(err)) {
          throw wrapWithContext(err, opts.contextLabel)
        }
        const retryAfterSec = retryAfterFromError(err)
        if (retryAfterSec !== null && retryAfterSec > LONGEST_WAIT_SEC) {
          const longWait = new Error(
            `OpenRouter asks to wait ${Math.ceil(retryAfterSec / 60)} minutes before the next request, so the run paused. Press Resume after that, or pick another model.`,
          )
          throw wrapWithContext(
            charged(
              Object.assign(longWait, { isDailyQuotaExhaustion: true, quotaResetsAt: new Date(Date.now() + retryAfterSec * 1000).toISOString() }),
              before,
            ),
            opts.contextLabel,
            { carryFlags: true },
          )
        }
        // Account-wide: a 429 from OpenRouter is a statement about the key, so
        // switching model must not escape the wait.
        if (retryAfterSec !== null) this.rateLimit.noteRetryAfter(retryAfterSec)
        attempt += 1
        if (attempt > MAX_RETRIES) break
        const wait =
          retryAfterSec !== null
            ? retryAfterSec * 1000
            : attempt === MAX_RETRIES
              ? EXHAUSTION_RETRY_MS
              : TRANSIENT_RETRY_MS
        opts.onRetry?.(attempt, wait)
        console.warn(
          `[openrouter] Retryable error (attempt ${attempt}/${MAX_RETRIES}); waiting ${wait}ms.`,
        )
        await sleep(wait, opts.signal)
      }
    }
    throw wrapWithContext(lastErr, opts.contextLabel)
  }

  async listModels(): Promise<string[]> {
    return OPENROUTER_STARTER_MODELS.slice()
  }

  /**
   * Cost for a call.
   *
   * Unlike every other provider this is not a guess: OpenRouter reports the
   * actual charge on the response and we carried it through on Usage.costUsd.
   * Falling back to 0 rather than a rate-table estimate is deliberate — the
   * catalogue lives server-side, and a wrong number here would be harder to
   * notice than a zero.
   */
  estimateCost(usage: Usage): number {
    return usage.costUsd ?? 0
  }
}
