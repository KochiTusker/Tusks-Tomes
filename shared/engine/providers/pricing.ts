// Browser-accessible pricing + cost-estimation for the pipeline.
//
// Mirrors the rates in scripts/safety-probe/cost.mjs (kept as separate
// module to avoid coupling a browser bundle to a script). When Google /
// Anthropic / OpenAI update prices, edit BOTH files — the drift-guard
// test in cost.test.mjs locks down the script-side shape; a TS test
// here would lock down this side.
//
// All rates are USD per million tokens, the currency they are quoted and
// billed in. No exchange-rate conversion is applied anywhere.

import type { CloudProvider } from './profiles.js'
import type { GeminiTier } from './providers/gemini.js'
import { cloudProfileFor, cloudChunkSize, EXTRAS_EARLIER_MAX_CHARS, type CloudProfile } from './chunking.js'
import { isGemini4, maxOutputTokensFor } from './modelLimits.js'
import type { LiveRateResolver } from './liveRates.js'
import { shouldRetrieveVaultKb } from './modelLimits.js'
import { DEFAULT_RETRIEVAL_MAX_CHARS } from '../lore/vaultRetrieval.js'
import { COMPACT_KB_MAX_CHARS } from '../lore/kbCompact.js'
import { GEMINI_FLASH, GEMINI_FLASH_LITE, GEMINI_PRO } from '../../models/catalogue.js'
import { classifyGeminiTier } from '../../models/geminiTier.js'

export interface ModelRate {
  input: number
  output: number
  /** Cached prompt-prefix rate (Gemini explicit-cache; not all models have it). */
  cachedInput?: number
  /** A dearer rate for long prompts. Google bills EVERY token of a request at
   *  the higher rate once its prompt passes `aboveInputTokens`, so this is a
   *  step, not a marginal band. Only the Pro models have one today. */
  longContext?: {
    aboveInputTokens: number
    input: number
    output: number
    cachedInput?: number
  }
  /** A price the provider has announced ahead of time, and the day it starts. */
  from?: { date: string; input: number; output: number; cachedInput?: number }
}

/** Google's 200k-token step on the Pro models. */
const PRO_LONG_CONTEXT = 200_000

/**
 * Per-million-token USD pricing for Gemini models, Standard tier. Paid only —
 * Free is $0.
 *
 * Checked 2026-12-24 against Google's pricing page: check it again before a
 * release. A Gemini key is priced from this table; the live OpenRouter list
 * (liveRates.ts) stands in for a model with no row here, or when it has moved
 * well away from one (googlePrice). The authority for what a run
 * actually cost is the spend meter (spendMeter.ts), which prices Google's own
 * per-call token counts.
 *
 * What changed on 2026-12-15, and why each mattered:
 *   - 3.5 / 3.6 Flash were priced at 2.5 Flash rates ($0.30 / $2.50), a
 *     third or less of what they bill.
 *   - `gemini-3-pro` was priced at 2.5 Pro rates; it is gone, and 3.1 Pro
 *     bills $2 / $12, doubling past 200k tokens.
 *   - Gemini 4 (Hydrogen, Neon, Carbon, Argon) had no rows and fell through
 *     to the generic fallback.
 *   - The 2.5 cached-input rates were the old 25%-of-input figures; Google
 *     now charges 10%.
 *   - 2.0 Flash and Flash-Lite shut down on 2026-06-01 and are removed.
 */
const GEMINI_3_1_PRO: ModelRate = {
  input: 2.0, output: 12.0, cachedInput: 0.2,
  longContext: { aboveInputTokens: PRO_LONG_CONTEXT, input: 4.0, output: 18.0, cachedInput: 0.4 },
}
// An introductory price, which Google's pricing page says doubles in 2027.
const GEMINI_3_8_FLASH: ModelRate = {
  input: 0.75, output: 3.75, cachedInput: 0.075,
  from: { date: '2027-01-01', input: 1.5, output: 7.5, cachedInput: 0.15 },
}
const GEMINI_3_5_FLASH_LITE: ModelRate = { input: 0.30, output: 2.50, cachedInput: 0.03 }

export const GEMINI_PRICING: Record<'paid', Record<string, ModelRate>> = {
  paid: {
    // The 2.5 models answer only keys that used them before; kept for those.
    'gemini-2.5-pro': {
      input: 1.25, output: 10.00, cachedInput: 0.125,
      longContext: { aboveInputTokens: PRO_LONG_CONTEXT, input: 2.5, output: 15.0, cachedInput: 0.25 },
    },
    'gemini-2.5-flash':       { input: 0.30, output:  2.50, cachedInput: 0.03 },
    'gemini-2.5-flash-lite':  { input: 0.10, output:  0.40, cachedInput: 0.01 },
    'gemini-3-flash-preview':  { input: 0.50, output: 3.00, cachedInput: 0.05 },
    'gemini-3.1-flash-lite':   { input: 0.25, output: 1.50, cachedInput: 0.025 },
    [GEMINI_PRO]:              GEMINI_3_1_PRO,
    // Deprecated 2026-10-08; Google routes it to 3.6 Flash. Kept for runs
    // still pinned to it, at the price Google listed for it.
    'gemini-3.5-flash':        { input: 1.50, output: 9.00, cachedInput: 0.15 },
    [GEMINI_FLASH_LITE]:       GEMINI_3_5_FLASH_LITE,
    'gemini-3.6-flash':        GEMINI_3_8_FLASH,
    [GEMINI_FLASH]:            GEMINI_3_8_FLASH,
    // Gemini 4. Implicit caching only (cached input is 95% off), so the
    // pipeline's explicit prefix cache does not apply to these.
    'gemini-4-hydrogen':  { input: 1.50, output:  7.50, cachedInput: 0.075 },
    'gemini-helium':      { input: 1.50, output:  7.50, cachedInput: 0.075 },
    'gemini-4-neon':      { input: 3.00, output: 15.00, cachedInput: 0.15 },
    'gemini-4-carbon':    { input: 4.00, output: 20.00, cachedInput: 0.20 },
    'gemini-4-argon':     { input: 4.00, output: 20.00, cachedInput: 0.20 },
    // Floating aliases, priced as the newest model each points at. Google
    // moves them without a price change on our side, so a stale row here is
    // the likeliest way for an estimate to drift; the live catalogue path
    // resolves them to the newest version it lists instead.
    'gemini-pro-latest':        GEMINI_3_1_PRO,
    'gemini-flash-latest':      GEMINI_3_8_FLASH,
    'gemini-flash-lite-latest': GEMINI_3_5_FLASH_LITE,
  },
}

/** The rate that actually applies to one call: the long-context step when the
 *  prompt is past it, the base rate otherwise. */
export function effectiveRate(rate: ModelRate, inputTokens: number): ModelRate {
  const lc = rate.longContext
  if (!lc || inputTokens <= lc.aboveInputTokens) return rate
  return { input: lc.input, output: lc.output, cachedInput: lc.cachedInput ?? rate.cachedInput }
}

/** The rate in force today, for a model whose price is due to change. */
function rateToday(rate: ModelRate): ModelRate {
  const { from, ...now } = rate
  if (!from) return rate
  if (Date.now() < Date.parse(from.date)) return now
  return { input: from.input, output: from.output, cachedInput: from.cachedInput }
}

const FALLBACK_RATE: ModelRate = { input: 1.25, output: 10.00 }

/** rateFor, upgraded with catalogue awareness (see liveRates.ts for the
 *  resolver and the mapping rules). Identical to the static rateFor when
 *  `resolver` is null or has no answer — the offline path must not drift,
 *  and the characterisation test holds it there. */
export function liveRateFor(
  resolver: LiveRateResolver | null,
  provider: CloudProvider,
  tier: GeminiTier | undefined,
  model: string,
): ModelRate {
  if (provider === 'gemini' && tier === 'free') return { input: 0, output: 0, cachedInput: 0 }
  if (provider === 'claudeCode' || provider === 'codex') {
    return { input: 0, output: 0, cachedInput: 0 }
  }
  if (resolver) {
    if (provider === 'openrouter') {
      const hit = resolver.openrouter(model)
      if (hit) return hit
    }
    if (provider === 'gemini') {
      const hit = resolver.gemini(model)
      if (hit) return googlePrice(model, hit)
    }
  }
  return rateFor(provider, tier, model)
}

/** A Gemini key is billed by Google, and OpenRouter's list can sit a little
 *  above Google's own price. So the table stands for a model it knows, unless
 *  the live list has moved by more than a quarter, which is a price change the
 *  table has not caught up with. Where Google announced a change, the table has
 *  it already and the list may be late, so only a price well above the
 *  announced one counts. */
function googlePrice(model: string, live: ModelRate): ModelRate {
  const known = GEMINI_PRICING.paid[model]
  if (!known) return live
  const own = rateToday(known)
  const moved = (now: number, was: number) => now - was > was / 4 || (!known.from && was - now > was / 4)
  const last = known.from ?? own
  return moved(live.input, last.input) || moved(live.output, last.output) ? live : own
}

export function rateFor(provider: CloudProvider, tier: GeminiTier | undefined, model: string): ModelRate {
  if (provider === 'gemini') {
    if (tier === 'free') return { input: 0, output: 0, cachedInput: 0 }
    const exact = GEMINI_PRICING.paid[model]
    if (exact) return rateToday(exact)
    // An id we have no row for is priced as the CURRENT model of its tier.
    // Pricing it as 2.5 understated every newer generation by 2-3x.
    switch (classifyGeminiTier(model)) {
      case 'flash-lite': return GEMINI_PRICING.paid[GEMINI_FLASH_LITE]
      case 'flash': return rateToday(GEMINI_PRICING.paid[GEMINI_FLASH])
      case 'pro': return GEMINI_PRICING.paid[GEMINI_PRO]
      case 'pro-plus': return GEMINI_PRICING.paid['gemini-4-carbon']
      default: return FALLBACK_RATE
    }
  }
  // Claude Code and Codex bill against the user's subscription, not
  // per-token API credit — surface $0 in the cost estimator rather than a
  // guessed rate.
  if (provider === 'claudeCode') return { input: 0, output: 0, cachedInput: 0 }
  if (provider === 'codex') return { input: 0, output: 0, cachedInput: 0 }
  return FALLBACK_RATE
}

// ────────────────────────────────────────────────────────────────────
// Per-run cost estimation. Heuristic — assumes typical content density
// and provider-side prompt-cache hit rates. Rounds liberally so users
// don't read it as a guarantee.
// ────────────────────────────────────────────────────────────────────

const CHARS_PER_TOKEN = 4 // English average; off by 10-15% on punctuation-heavy text

/** Output tokens as a fraction of THIS PHASE'S per-chunk corpus (not the full
 *  per-call input, which includes the KB).
 *    - Phase 1 outputs grounded text ≈ its input. prompts.ts:389 rule 4:
 *      "Output a near 1:1 corrected version".
 *    - Phase 2 audit JSON is tiny, usually an empty array.
 *    - Phase 3 and Phase 6 are MEASURED, not reasoned about. See the note
 *      below — every previous value for Phase 3 was an argument from what the
 *      prompt asks for, and the prompt is not the output.
 *    - Phase 4 extras (jests/gore/quotes JSON) stays small. It was 0.05 before
 *      each jest and gore entry carried its own lines, which made the answers
 *      1.8 times as long (six runs each way on invented sessions).
 *
 *  Phase 3 and Phase 6, measured over completed runs held in a real chronicle
 *  library, each entry storing both the grounded transcript and the chronicle
 *  written from it:
 *
 *    chronicle ÷ grounded transcript   0.319 mean, 0.318 median (n=16)
 *    condense output ÷ chronicle       0.227 mean, 0.169 median (n=18)
 *
 *  Phase 3 sat at 0.90 before this, on the reasoning that the prompt tells the
 *  model not to summarise ("roughly the same level of detail as the transcript
 *  itself"). That instruction is honoured and the ratio is still ~0.32,
 *  because narration drops what makes spoken dialogue long: disfluency,
 *  repetition, cross-talk, and — when the source was an SBV — timestamps and
 *  speaker tags. An exhaustive retelling of three hours of speech is simply
 *  much shorter than the speech.
 *
 *  Phase 6's 0.22 is the measured mean, and it agrees with the product default:
 *  the Condense Slider ships at 20% (types.ts DEFAULT_OUTPUT_SELECTION), which
 *  is what most of those runs asked for. The spread is wide (0.11-0.63) because
 *  users move that slider, not because the model is inconsistent. */
const PHASE_OUTPUT_RATIO_VS_CORPUS: Record<string, number> = {
  phase1_ground:    1.00,
  phase2_audit:     0.02,
  phase3_chronicle: 0.32,
  phase4_extras:    0.09,
  phase6_condense:  0.22,
}

/** Fraction of the full KB each CLOUD phase ships. Verified against the actual
 *  prompt builders, not against the comments describing them:
 *    - Phases 1, 2 and 4: compactKb, ~10% of the full KB (kbForPhase in
 *      kbCompact.ts).
 *    - Phases 3 and 6: the FULL lore, unless retrieval narrows it
 *      (loreCharsFor below). */
const PHASE_KB_RATIO: Record<string, number> = {
  phase1_ground:    0.10,
  phase2_audit:     0.10,
  phase3_chronicle: 1.00,
  phase4_extras:    0.10,
  phase6_condense:  1.00,
}

/**
 * Upper bound on the lore a phase carries, where the pipeline enforces one.
 *
 * Ground, Audit and Extras send the compact glossary, which stops growing at a
 * fixed number of terms. Without this ceiling a vault-sized lore source was
 * billed as though each of them scaled with it.
 */
const PHASE_KB_CAP_CHARS: Record<string, number> = {
  phase1_ground: COMPACT_KB_MAX_CHARS,
  phase2_audit: COMPACT_KB_MAX_CHARS,
  phase4_extras: COMPACT_KB_MAX_CHARS,
}

/** The lore each call of a phase sends. The chronicle and Condense send all of
 *  it, with every part, unless it is narrowed by choice or because the model
 *  has no room for it: the same rule the phases go by. */
function loreCharsFor(
  phase: string,
  kbChars: number,
  call: { chunkChars: number; narrowed: boolean; contextTokens: number | null },
): number {
  if (PHASE_KB_RATIO[phase] === 1) {
    const { retrieve } = shouldRetrieveVaultKb({
      userEnabled: call.narrowed,
      kbChars,
      chunkChars: call.chunkChars,
      overheadChars: PROMPT_OVERHEAD_CHARS,
      contextLength: call.contextTokens,
    })
    return retrieve ? Math.min(kbChars, DEFAULT_RETRIEVAL_MAX_CHARS) : kbChars
  }
  return Math.min(kbChars * (PHASE_KB_RATIO[phase] ?? 0), PHASE_KB_CAP_CHARS[phase] ?? Number.POSITIVE_INFINITY)
}

/** The rest of a prompt: the instructions, the DM's answers, the prior tail. */
const PROMPT_OVERHEAD_CHARS = 2000

/** What the second look answers with for each laugh it is shown. In a trial on a
 *  real stretch, 7 of 36 laughs brought something new, in about 1,000 tokens. */
const TOKENS_PER_LAUGH = 30

/** Phase 2 ships the raw chunk AND the grounded chunk in the same prompt
 *  (prompts.ts:412-421, built at pipeline.ts:1686-1691), so its per-chunk
 *  corpus input is double. Every other phase sends one copy. */
const PHASE_CORPUS_MULTIPLIER: Record<string, number> = {
  phase2_audit: 2,
}

/**
 * Thinking tokens per call, by phase, expressed as a multiple of the phase's
 * VISIBLE output.
 *
 * These came out of the billing reconciliation of 2026-08-18 as the residual
 * that closed a 4.5x gap, and they are still the least-measured numbers in
 * this file. Two things now bound them, because a residual with nothing
 * holding it is how a different error hid here for months:
 *
 *   1. maxOutputTokensFor (modelLimits.ts) is sent as maxOutputTokens on every
 *      call, so no single call can bill more output than that. The estimate
 *      clamps to it rather than taking the ratio on trust. Under the ratios
 *      shipped before 2026-09-16 a chronicle call modelled 71,775 output
 *      tokens against a 32,768 ceiling — 2.2x more than the pipeline will
 *      accept. Nothing caught it, because the total still matched billing:
 *      the corpus ratio was ~2.8x high and this residual had absorbed it.
 *      The clamp is what makes that contradiction visible next time.
 *   2. The corpus ratios above are measured now, so this residual is no
 *      longer free to move to cover an error in them.
 *
 * Thinking is on by default for every phase, and hardcoded on for the
 * chronicle with no user override (pipeline.ts resolveThinkingBudget), so
 * these are the defaults a user actually gets rather than a worst case.
 *
 * A ratio of 0 means thinking is off or negligible for that phase.
 */
const PHASE_THINKING_RATIO_VS_OUTPUT: Record<string, number> = {
  // Mechanical phases. Thinking is on by default but the task is shallow, so
  // the model spends little on it. Users who enable the
  // disableThinkingOnGrounding toggle get 0 here.
  phase1_ground: 0.3,
  // Tiny output, but the comparison itself invites deliberation, so thinking
  // dwarfs the few tokens of JSON that come out.
  phase2_audit: 4.0,
  // The expensive one, and the one that cannot be turned off. Derived from the
  // billing reconciliation above.
  phase3_chronicle: 4.8,
  phase4_extras: 2.0,
  phase6_condense: 1.5,
}

/**
 * The least a writing phase bills in output tokens for each chunk, thinking
 * included. A model thinks for thousands of tokens however little it was
 * given, so on a short session a ratio of the transcript is several times too
 * low. Measured on three sessions of about 2,500 characters, billed by
 * OpenRouter: 8,000 to 28,000 tokens for the chronicle, 7,000 for the extras,
 * 6,000 for the condensed version. The chronicle's is the middle of its range:
 * how long a model thinks is its own, and a run is allowed twice its estimate
 * (defaultRunLimit). In a long session the chronicle's own figure is above this.
 * Applied to OpenRouter only, which is where it was measured.
 */
const PHASE_MIN_BILLED_OUTPUT_TOKENS: Record<string, number> = {
  phase3_chronicle: 18_000,
  phase4_extras: 7000,
  phase6_condense: 6000,
}

/**
 * What Gemini 4 bills in output tokens for the extras, thinking included: so
 * much for each part, and so much for each character of transcript. Left to
 * itself it thinks four times as much as it writes there, far more than the
 * ratios above allow. Fitted to one finished run on Hydrogen: 401,793
 * characters in seven parts, 245,320 tokens (198,270 of them thinking), the
 * final sort included. The amount for a part is the extras' own from
 * PHASE_MIN_BILLED_OUTPUT_TOKENS, so a short session is not priced as a long
 * one. The other steps are not measured on Gemini 4.
 */
const GEMINI_4_EXTRAS_OUTPUT = { perPart: 7000, perChar: 0.49 }

/** Phase 6 input is the chronicle, not the transcript. Same measurement as
 *  PHASE_OUTPUT_RATIO_VS_CORPUS.phase3_chronicle above, and necessarily the
 *  same number — Phase 6's corpus IS Phase 3's output, so the two cannot
 *  disagree. They did: this was 0.90 while Phase 3's output ratio was also
 *  0.90, which was at least consistent, but both described a chronicle 2.8x
 *  longer than the ones on disk. Keep them equal. */
const PHASE6_INPUT_RATIO_OF_TRANSCRIPT = 0.32

/** Billed tokens per token the chunk plan implies.
 *
 *  A run bills for attempts, not for chunks. Retries after a transient 5xx or
 *  timeout re-send the whole prompt and re-generate the whole output, and a
 *  session re-run bills again from scratch; neither appears in a chunk count.
 *  The pipeline retries every phase (MAX_RETRIES in constants.ts) and the
 *  diagnose suite carries a signature for retry storms precisely because they
 *  happen without being visible — see softErrorSignatures.ts:hidden_500_retries.
 *
 *  This is the one term here still fitted rather than measured, and it exists
 *  because the alternative was worse. With the measured corpus ratios and the
 *  per-call output ceiling both enforced, a single pass over the planned
 *  chunks cannot reach the billing on record: even on the longest real
 *  transcript the ceiling caps Phase 3 well below the observed bills. No
 *  thinking ratio can close that, because the ceiling binds first. Extra
 *  billed calls are the only mechanism left.
 *
 *  2.0 is deliberately a round number. What it needs to be depends on how long
 *  the billed sessions' transcripts were, and that was not recorded — across
 *  the real range it spans roughly 1.8x (a long session) to 4.2x (a short
 *  one). 2.0 reproduces the observed bill for a session in the upper third of
 *  that range, which is where the observed bills most plausibly sat. Treat it as an order of magnitude, not a measurement, and do not tune
 *  it to make some other number come out right — that is the mistake this
 *  file is recovering from. */
export const BILLED_TOKENS_PER_PLANNED_TOKEN = 2.0

export interface PhaseRouting {
  provider: CloudProvider
  /** Gemini-only; non-Gemini providers can omit. */
  tier?: GeminiTier | 'paid'
  model: string
}

export interface PhaseCostEstimate {
  phase: string
  /** Chunks the run PLANS to process. Not the number of calls it will bill —
   *  see BILLED_TOKENS_PER_PLANNED_TOKEN. Summed by callsForRun against a
   *  daily request cap, and shown in the picker as "chunks per phase". */
  chunks: number
  /** Token counts are what the phase is expected to BILL, retry and re-run
   *  overhead included, so they line up with a provider dashboard rather than
   *  with the chunk plan. */
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  dollars: number
  model: string
  tier: string
  /** False when neither the live list nor the table has this model's price, so
   *  `dollars` rests on a stand-in rate. */
  priceKnown: boolean
}

export interface RunCostEstimate {
  perPhase: PhaseCostEstimate[]
  totalDollars: number
  totalInputTokens: number
  totalOutputTokens: number
}

const PHASE_TO_CHUNK_PHASE: Record<string, 'p1' | 'p2' | 'p3' | 'p4' | 'p6'> = {
  phase1_ground:    'p1',
  phase2_audit:     'p2',
  phase3_chronicle: 'p3',
  phase4_extras:    'p4',
  phase6_condense:  'p6',
}

/** Heuristic cost estimate for a full pipeline run. Inputs are byte-count
 *  measurements you already have at run-build time. Returns per-phase +
 *  total breakdown in USD. ~10-20% error vs actual. */
export function estimateRunCost(args: {
  routing: Record<string, PhaseRouting>
  transcriptChars: number
  /** The chronicle's own length, once there is one: what Condense reads. */
  chronicleChars?: number
  kbChars: number
  /** The phases whose lore Settings narrows. Unset: none. */
  narrowedLore?: readonly string[]
  /** What Extras reads again where the table laughed: one entry for each
   *  request, given how much one may hold. Unset: nothing. */
  secondLooks?: (maxChars: number) => ReadonlyArray<{ chars: number; laughs: number }>
  /** A model's context window, or null when it isn't known. */
  contextTokens?: (route: PhaseRouting) => number | null
  /** Phase 3 prompt-cache hit ratio. Gemini explicit-cache amortises the
   *  KB across chunks. Default 0.85 — first chunk fills the cache, rest
   *  hit it. Override to 0 to disable cache for a worst-case estimate. */
  cacheHitRatio?: number
  /** Set false for a provider or routing where reasoning is switched off.
   *  Defaults to true, matching the pipeline's own defaults. */
  thinkingEnabled?: boolean
  /** False when Gemini is told to think little over the quotes. */
  quotesThinking?: boolean
  /** Catalogue-backed rates (see liveRates.ts). When present, OpenRouter
   *  models price at their real catalogue rate and Gemini models at the
   *  catalogue's google/ rates — the operator's decision of 2026-08-19.
   *  When absent, the static tables above apply unchanged. */
  liveRates?: LiveRateResolver | null
}): RunCostEstimate {
  const cacheHit = args.cacheHitRatio ?? 0.85
  const perPhase: PhaseCostEstimate[] = []
  let totalDollars = 0
  let totalInputTokens = 0
  let totalOutputTokens = 0

  for (const [phase, route] of Object.entries(args.routing)) {
    const chunkPhase = PHASE_TO_CHUNK_PHASE[phase]
    if (!chunkPhase) continue

    const profile: CloudProfile = cloudProfileFor(route.provider, route.tier as GeminiTier | undefined)
    // Use flagship sizing as the default — accurate enough for an estimate
    const chunkSize = profile.startsWith('gemini')
      ? cloudChunkSize(profile, chunkPhase, route.model.toLowerCase().includes('flash') ? 'fast' : 'flagship')
      : cloudChunkSize(profile, chunkPhase, 'flagship')

    // Phase 6 processes the chronicle, not the transcript. Other phases
    // process the transcript itself.
    const phaseInputCorpusChars =
      phase === 'phase6_condense'
        ? (args.chronicleChars ?? args.transcriptChars * PHASE6_INPUT_RATIO_OF_TRANSCRIPT)
        : args.transcriptChars
    const chunks = Math.max(1, Math.ceil(phaseInputCorpusChars / chunkSize))

    // Per-chunk input = corpus portion (doubled on Phase 2, which ships raw
    // AND grounded) + KB portion + static prompt overhead.
    const perChunkCorpusChars = Math.min(chunkSize, phaseInputCorpusChars / chunks)
    const kbCharsThisPhase = loreCharsFor(phase, args.kbChars, {
      chunkChars: perChunkCorpusChars,
      narrowed: args.narrowedLore?.includes(phase) ?? false,
      contextTokens: args.contextTokens?.(route) ?? null,
    })
    // Extras looks back over the part before, in every part but the first.
    const earlierChars =
      phase === 'phase4_extras' ? (Math.min(EXTRAS_EARLIER_MAX_CHARS, perChunkCorpusChars) * (chunks - 1)) / chunks : 0
    const perChunkInputChars =
      perChunkCorpusChars * (PHASE_CORPUS_MULTIPLIER[phase] ?? 1) +
      earlierChars +
      kbCharsThisPhase +
      PROMPT_OVERHEAD_CHARS
    const perChunkInputTokens = Math.ceil(perChunkInputChars / CHARS_PER_TOKEN)

    // Cached input applies to phases that ship a cacheablePrefix and run more
    // than one chunk — 1, 3 and 6 (pipeline.ts:345-400 creates the lease only
    // when chunksRemaining > 1 and the prefix is non-empty). Phases 2 and 4
    // send no prefix at all, so they hit the `empty_prefix` skip and never
    // cache. Before 2026-08-18 this was gated on Phase 3 alone, whose KB ratio
    // is 0.00 — so cachedInputTokens evaluated to 0 for every phase and prompt
    // caching went entirely unmodelled.
    const CACHEABLE_PHASES = new Set(['phase1_ground', 'phase3_chronicle', 'phase6_condense'])
    const cacheablePrefixChars = kbCharsThisPhase + (CACHEABLE_PHASES.has(phase) ? PROMPT_OVERHEAD_CHARS : 0)
    const cachedInputTokens =
      CACHEABLE_PHASES.has(phase) && chunks > 1
        ? Math.ceil(cacheablePrefixChars / CHARS_PER_TOKEN) * Math.floor(chunks * cacheHit)
        : 0

    // Output is a fraction of this phase's corpus portion, not of the full
    // per-call input (which the KB dominates on Phase 6).
    const perChunkOutputTokens = Math.ceil(
      (perChunkCorpusChars / CHARS_PER_TOKEN) * (PHASE_OUTPUT_RATIO_VS_CORPUS[phase] ?? 0.05),
    )
    // Thinking bills at the output rate. Ignoring it understated real spend by
    // ~4.5x against measured billing — see PHASE_THINKING_RATIO_VS_OUTPUT.
    //
    // Clamped to what one call can actually bill. The pipeline sends
    // a maximum (maxOutputTokensFor) with every request, so a per-call
    // figure above it describes a call the provider would have truncated. An
    // unclamped ratio let this file carry a chronicle call of 71,775 output
    // tokens for months; the clamp turns that class of error into a visible
    // shortfall against billing instead of a silent match.
    const thinkingRatio = args.thinkingEnabled === false
      ? 0
      : (PHASE_THINKING_RATIO_VS_OUTPUT[phase] ?? 0)
    const perChunkThinkingTokens = Math.ceil(perChunkOutputTokens * thinkingRatio)
    const perChunkBilledOutput = Math.min(
      maxOutputTokensFor(route.provider, route.model),
      perChunkOutputTokens + perChunkThinkingTokens,
    )

    // Retries and re-runs bill again for the same chunk, on both sides of the
    // call. `chunks` stays the PLANNED count — it is what the UI means by
    // "chunks per phase" and what callsForRun (runPreflight.ts) counts against
    // a daily request cap — so the overhead lands on tokens only.
    const billed = (n: number) => Math.round(n * BILLED_TOKENS_PER_PLANNED_TOKEN)
    // The second look carries the lore and the picks so far with every request,
    // and answers for some of the laughs only: most are picked already.
    const looks = phase === 'phase4_extras' ? (args.secondLooks?.(chunkSize) ?? []) : []
    const pickedChars = phaseInputCorpusChars * (PHASE_OUTPUT_RATIO_VS_CORPUS[phase] ?? 0)
    const looksInputTokens = looks.reduce(
      (n, { chars }) => n + Math.ceil((chars + pickedChars + kbCharsThisPhase + PROMPT_OVERHEAD_CHARS) / CHARS_PER_TOKEN),
      0,
    )
    const looksOutputTokens = looks.reduce(
      (n, { laughs }) => n + Math.min(maxOutputTokensFor(route.provider, route.model), Math.ceil(laughs * TOKENS_PER_LAUGH * (1 + thinkingRatio))),
      0,
    )
    const billedInputTokens = billed(perChunkInputTokens * chunks + looksInputTokens)
    const billedCachedInputTokens = billed(cachedInputTokens)
    const billedOutputTokens = Math.max(
      billed(perChunkBilledOutput * chunks),
      route.provider === 'openrouter' && thinkingRatio > 0 ? (PHASE_MIN_BILLED_OUTPUT_TOKENS[phase] ?? 0) * chunks : 0,
      phase === 'phase4_extras' && thinkingRatio > 0 && args.quotesThinking !== false && isGemini4(route.model)
        ? Math.round(GEMINI_4_EXTRAS_OUTPUT.perPart * chunks + GEMINI_4_EXTRAS_OUTPUT.perChar * phaseInputCorpusChars)
        : 0,
    ) + billed(looksOutputTokens)

    const rate = effectiveRate(
      liveRateFor(args.liveRates ?? null, route.provider, route.tier as GeminiTier | undefined, route.model),
      perChunkInputTokens,
    )
    const cachedRate = rate.cachedInput ?? rate.input
    const uncachedInputTokens = Math.max(0, billedInputTokens - billedCachedInputTokens)
    const dollars =
      (uncachedInputTokens * rate.input +
        billedCachedInputTokens * cachedRate +
        billedOutputTokens * rate.output) /
      1_000_000

    perPhase.push({
      phase,
      chunks,
      inputTokens: billedInputTokens,
      outputTokens: billedOutputTokens,
      cachedInputTokens: billedCachedInputTokens,
      dollars,
      model: route.model,
      tier: String(route.tier ?? 'paid'),
      priceKnown:
        route.provider === 'openrouter'
          ? !!args.liveRates?.openrouter(route.model)
          : route.provider !== 'gemini' || !!(GEMINI_PRICING.paid[route.model] ?? args.liveRates?.gemini(route.model)),
    })
    totalDollars += dollars
    totalInputTokens += billedInputTokens
    totalOutputTokens += billedOutputTokens
  }

  perPhase.sort((a, b) => a.phase.localeCompare(b.phase))
  return { perPhase, totalDollars, totalInputTokens, totalOutputTokens }
}

/** Format dollars as a short USD string. */
export function formatDollars(d: number): string {
  if (!Number.isFinite(d)) return '$?'
  if (d < 0.01) return `$${d.toFixed(4)}`
  if (d < 1) return `$${d.toFixed(2)}`
  return `$${d.toFixed(2)}`
}

/*
 * Costs are shown in USD throughout, the currency every rate here is quoted
 * and billed in. A converted figure would multiply a real number by a rate
 * that cannot stay current, and would not match the provider's dashboard.
 */
