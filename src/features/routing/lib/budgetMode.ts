// The one-click routing recipes, and what each saves against the dearest one.
//
// The helpers are pure so the UI can render-test them without React state.

import type { CloudProvider } from '@/features/providers'
import type { GeminiTier, PhaseRouteEntry, RoutingDocument } from '@shared/engine/routing/routing'
import { estimateRunCost, type PhaseRouting } from '@shared/engine/providers/pricing'
import { CODEX_DEFAULT } from '@shared/models/codex'
import { GEMINI_FLASH, GEMINI_FLASH_LITE, GEMINI_PRO, OPENROUTER_DEEPSEEK_V4_PRO } from '@shared/models/catalogue'

/** Phases that the Hybrid Routing UI exposes as per-phase overrides. */
export const ROUTABLE_PHASES = ['phase1', 'phase2', 'phase3', 'phase4', 'phase6'] as const
type RoutablePhase = (typeof ROUTABLE_PHASES)[number]

/**
 * Gemini-specific "Smart Budget" recommendation. v1.1.0 policy: the Free
 * key is only used for Phase 4 (extras) — the smallest JSON-shaped phase,
 * where the ~10 RPM Free Flash quota is comfortable on a real session.
 * Every other phase runs on the Paid key. This reflects the practical
 * reality that Free-tier Gemini cannot carry the main pipeline (Free Pro
 * is 2 RPM; Free Flash on long grounding chunks still produced long
 * pacing pauses), and that the project ships as free/open-source whose
 * only cost is the user's chosen Paid API key.
 *
 * Per-phase rationale:
 *   - Phase 1 (ground)    : Paid Flash — substitution-heavy work; Flash
 *                           is enough quality and Paid avoids the 30s
 *                           pacing waits that made Free unusable.
 *   - Phase 2 (audit)     : Paid Flash — it usually returns `[]`, so its
 *                           cost is negligible (~$0.001/run), and Paid
 *                           avoids the pacing waits.
 *   - Phase 3 (chronicle) : Paid Pro — load-bearing quality phase;
 *                           Pro's narrative prose is the differentiator.
 *   - Phase 4 (extras)    : **Free Flash** — JSON extraction with low
 *                           input volume. The only phase that uses
 *                           your Free key under v1.1.0 policy. Tiny
 *                           output (~few KB) easily fits Free's quota
 *                           even on a long session. Falls back to Paid
 *                           when Google's free servers are overloaded.
 *   - Phase 6 (condense)  : Paid Flash-Lite — prose compression;
 *                           Flash-Lite at a fifth of the cost of Pro.
 *
 * Requires both a Paid Gemini key AND a Free Gemini key configured —
 * the UI gates the button on that condition. The Free→Paid retry in
 * `chunkedGenerate` (transient 5xx) is only active for Phase 4 under this
 * policy, since Phase 4 is the only phase that ever dispatches to Free.
 */
export const GEMINI_HYBRID_RECOMMENDED: Record<RoutablePhase, { tier: GeminiTier; model: string }> = {
  phase1: { tier: 'paid', model: GEMINI_FLASH },
  phase2: { tier: 'paid', model: GEMINI_FLASH },
  phase3: { tier: 'paid', model: GEMINI_PRO },
  phase4: { tier: 'free', model: GEMINI_FLASH },
  phase6: { tier: 'paid', model: GEMINI_FLASH_LITE },
}

/** Build the perPhase override map for the Gemini Smart Budget preset.
 *  Gemini-only — the function returns null for non-Gemini providers so
 *  the UI can hide / disable the button cleanly. */
export function buildGeminiSmartBudgetPerPhase(
  provider: CloudProvider,
): NonNullable<RoutingDocument['perPhase']> | null {
  if (provider !== 'gemini') return null
  const perPhase: NonNullable<RoutingDocument['perPhase']> = {}
  for (const phase of ROUTABLE_PHASES) {
    const rec = GEMINI_HYBRID_RECOMMENDED[phase]
    perPhase[phase] = {
      target: 'cloud',
      cloudProvider: 'gemini',
      geminiTier: rec.tier,
      modelId: rec.model,
    }
  }
  return perPhase
}

// ────────────────────────────────────────────────────────────────────
// Quality Budget — the middle tier. Pro for grounding/audit/chronicle/
// condense (the phases whose output quality matters most), Flash (NOT
// Flash-Lite) for extras (JSON extraction with enough nuance to dedup
// good quotes from filler dialogue). Aimed at ~half the cost of
// All-Pro with ~90% of the quality.
// ────────────────────────────────────────────────────────────────────

export const GEMINI_QUALITY_BUDGET_RECOMMENDED: Record<RoutablePhase, { tier: GeminiTier; model: string }> = {
  phase1: { tier: 'paid', model: GEMINI_PRO },         // sharper grounding, profanity preserved
  phase2: { tier: 'paid', model: GEMINI_PRO },         // smarter audit, fewer noisy questions
  phase3: { tier: 'paid', model: GEMINI_PRO },         // chronicle quality, unchanged from Smart Budget
  phase4: { tier: 'paid', model: GEMINI_FLASH },       // bumped from Flash-Lite — tighter quote/jest/gore picks
  phase6: { tier: 'paid', model: GEMINI_PRO },         // bumped from Flash-Lite — longer, denser condense
}


// ────────────────────────────────────────────────────────────────────
// Caption route — for users with NO local transcription.
//
// Someone without Whisper is importing YouTube captions, and a caption file
// carries no speaker labels at all: it is one undifferentiated stream of text.
// That moves the hard work onto the model. Phase 1 has to infer who is
// speaking from context alone, and Phase 2 is where the "who said this?"
// clarifications are generated — the questions that let the user fill the gaps
// the audio never provided.
//
// Flash is noticeably weaker at both. It under-asks: it guesses an attribution
// and moves on, and a confidently wrong speaker is far worse than a question.
// So this preset puts Pro on every judgement phase and leaves Flash only on
// Phase 4, which is bounded extraction rather than inference.
//
// Costs more than the Flash-heavy presets, and it should — this is the
// configuration where model quality is doing the job the recording didn't.
// ────────────────────────────────────────────────────────────────────

export const GEMINI_CAPTION_ROUTE_RECOMMENDED: Record<RoutablePhase, { tier: GeminiTier; model: string }> = {
  phase1: { tier: 'paid', model: GEMINI_PRO }, // infer speakers from context
  phase2: { tier: 'paid', model: GEMINI_PRO }, // ask good clarifying questions
  phase3: { tier: 'paid', model: GEMINI_PRO }, // narrative prose
  phase4: { tier: 'paid', model: GEMINI_FLASH }, // extraction — Flash is fine
  phase6: { tier: 'paid', model: GEMINI_PRO }, // condense without losing attribution
}

/** Per-phase routing for someone transcribing via YouTube captions rather
 *  than locally. Gemini only, Pro everywhere it matters. */
export function buildGeminiCaptionRoutePerPhase(): NonNullable<RoutingDocument['perPhase']> {
  const perPhase: NonNullable<RoutingDocument['perPhase']> = {}
  for (const phase of ROUTABLE_PHASES) {
    const rec = GEMINI_CAPTION_ROUTE_RECOMMENDED[phase]
    perPhase[phase] = {
      target: 'cloud',
      cloudProvider: 'gemini',
      geminiTier: rec.tier,
      modelId: rec.model,
    }
  }
  return perPhase
}

// ────────────────────────────────────────────────────────────────────
// All-Pro — the maximum quality tier. Everything on Gemini Pro.
// Matches the "old" pre-cost-cutting baseline.
// ────────────────────────────────────────────────────────────────────

export const GEMINI_ALL_PRO_RECOMMENDED: Record<RoutablePhase, { tier: GeminiTier; model: string }> = {
  phase1: { tier: 'paid', model: GEMINI_PRO },
  phase2: { tier: 'paid', model: GEMINI_PRO },
  phase3: { tier: 'paid', model: GEMINI_PRO },
  phase4: { tier: 'paid', model: GEMINI_PRO },
  phase6: { tier: 'paid', model: GEMINI_PRO },
}


// ────────────────────────────────────────────────────────────────────
// Measured Hybrid — derived from a Session 29 A/B rather than from
// guesswork. Every figure below was measured on real chunks with real
// token counts, priced with shared/engine/providers/pricing.ts.
//
// What the test found:
//   - Thinking tokens bill at the OUTPUT rate. On Pro they were 55-80% of
//     Phase 3's billed output — the single largest line item, and never
//     previously measured.
//   - Disabling thinking is NOT safe: with thinking off, Flash misattributed
//     dialogue to the wrong character. Thinking stays ON everywhere here.
//   - With thinking ON, latest Flash matched latest Pro on chronicle quality
//     for 72-83% less. That is the trade this preset takes.
//
// Those were the prices and models of August 2026. What the preset saves today
// is worked out from today's prices: see geminiSavingPct().
// ────────────────────────────────────────────────────────────────────

export const GEMINI_MEASURED_HYBRID_RECOMMENDED: Record<RoutablePhase, { tier: GeminiTier; model: string }> = {
  phase1: { tier: 'paid', model: GEMINI_FLASH },  // mechanical substitution; Pro adds nothing
  phase2: { tier: 'paid', model: GEMINI_FLASH },  // short JSON audit
  phase3: { tier: 'paid', model: GEMINI_FLASH },  // matched Pro in the A/B, thinking ON
  phase4: { tier: 'paid', model: GEMINI_FLASH },  // already Flash in practice
  phase6: { tier: 'paid', model: GEMINI_FLASH },  // Flash read RICHER than Pro here
}

export function buildGeminiMeasuredHybridPerPhase(
  provider: CloudProvider,
): NonNullable<RoutingDocument['perPhase']> | null {
  if (provider !== 'gemini') return null
  const perPhase: NonNullable<RoutingDocument['perPhase']> = {}
  for (const phase of ROUTABLE_PHASES) {
    const rec = GEMINI_MEASURED_HYBRID_RECOMMENDED[phase]
    perPhase[phase] = { target: 'cloud', cloudProvider: 'gemini', geminiTier: rec.tier, modelId: rec.model }
  }
  return perPhase
}

// ══════════════════════════════════════════════════════════════════
// Preset ladder — the simple, non-advanced routing view.
//
// Each rung is a complete routing recipe applied with one click, annotated
// with a rough saving vs the MAXIMUM QUALITY baseline (latest pro-tier
// model on every phase, thinking on), all of them estimates. Builders that route phases to claudeCode / codex require
// the matching add-on to be loaded — the ladder UI gates availability;
// the builders themselves just emit the recipe.
// ══════════════════════════════════════════════════════════════════

export type SubscriptionTarget = 'claudeCode' | 'codex'

/** The strongest model per API provider for the Maximum Quality rung. */
const MAX_QUALITY_MODELS: Record<'gemini' | 'openrouter', string> = {
  gemini: GEMINI_PRO,
  // Namespaced id — OpenRouter passes Anthropic pricing straight through, so
  // this is the same model at the same rate, reached by a different key.
  openrouter: 'anthropic/claude-opus-4.8',
}

function cloudEntry(
  cloudProvider: CloudProvider,
  modelId: string,
  geminiTier?: GeminiTier,
): PhaseRouteEntry {
  return {
    target: 'cloud',
    cloudProvider,
    ...(cloudProvider === 'gemini' ? { geminiTier: geminiTier ?? 'paid' } : {}),
    modelId,
  }
}

function allPhasesEntry(entry: PhaseRouteEntry): NonNullable<RoutingDocument['perPhase']> {
  const perPhase: NonNullable<RoutingDocument['perPhase']> = {}
  for (const phase of ROUTABLE_PHASES) perPhase[phase] = { ...entry }
  return perPhase
}

/** Maximum Quality — the 0% baseline every other rung's saving is quoted
 *  against. Latest pro-tier model on every phase; thinking stays on (the
 *  Session 29 A/B showed disabling it causes dialogue misattribution). */
export function buildMaxQualityPerPhase(
  provider: CloudProvider,
): NonNullable<RoutingDocument['perPhase']> | null {
  if (provider !== 'gemini' && provider !== 'openrouter') return null
  return allPhasesEntry(cloudEntry(provider, MAX_QUALITY_MODELS[provider]))
}

/** A typical session, in characters: a three-hour recording's dialogue, and a
 *  furnished campaign's lore. */
export const TYPICAL_SESSION = { transcriptChars: 190_000, kbChars: 40_000 }

/** A recipe in the shape the cost estimator takes. A step on this computer
 *  costs no API credit, so it is left out. */
export function routingToPrice(perPhase: NonNullable<RoutingDocument['perPhase']>): Record<string, PhaseRouting> {
  const PHASE_IDS: Record<RoutablePhase, string> = {
    phase1: 'phase1_ground',
    phase2: 'phase2_audit',
    phase3: 'phase3_chronicle',
    phase4: 'phase4_extras',
    phase6: 'phase6_condense',
  }
  const out: Record<string, PhaseRouting> = {}
  for (const phase of ROUTABLE_PHASES) {
    const entry = perPhase[phase]
    if (entry?.target !== 'cloud') continue
    out[PHASE_IDS[phase]] = { provider: entry.cloudProvider ?? 'gemini', tier: entry.geminiTier, model: entry.modelId ?? '' }
  }
  return out
}

/** How much less a Gemini recipe costs than Gemini Pro on every step, for a
 *  typical session at today's prices. */
export function geminiSavingPct(perPhase: NonNullable<RoutingDocument['perPhase']>): number {
  const cost = (p: typeof perPhase) => estimateRunCost({ ...TYPICAL_SESSION, routing: routingToPrice(p) }).totalDollars
  const dearest = allPhasesEntry(cloudEntry('gemini', MAX_QUALITY_MODELS.gemini))
  return Math.round((1 - cost(perPhase) / cost(dearest)) * 100)
}

// ══════════════════════════════════════════════════════════════════
// OpenRouter rungs
//
// Both are built from the 2026-08-18/19 bake-offs rather than from price
// lists, and both state plainly where the evidence stops.
//
// Per-phase picks, and why:
//
//   Ground   Qwen3 30B A3B — graded B, at roughly a twenty-fifth of the
//            reference price, with output length and every speaker tag
//            preserved exactly. Ground is the largest block of calls in a
//            session, so this is where cheap actually shows up in the bill.
//   Audit    the same model. Audit was NOT measured — no model has a grade on
//            it — so this is inference from the sibling mechanical phase, not
//            a result. Flagged rather than dressed up.
//   Chronicle DeepSeek V4 Pro — graded B+, the best non-Gemini chronicle
//            measured. Note it did NOT beat Gemini, which took A-; it is
//            close, and far cheaper.
//   Extras   GLM 5.2 — graded B-, against C- for both Gemini tiers. This is
//            the one phase where OpenRouter models genuinely outperform
//            Gemini rather than merely undercutting it.
//   Condense ungraded. Uses the Chronicle pick, prose being the closest
//            proxy available.
// ══════════════════════════════════════════════════════════════════

/** Best-graded OpenRouter model per phase. */
const OPENROUTER_BEST: Record<RoutablePhase, string> = {
  phase1: 'qwen/qwen3-30b-a3b-instruct-2507',
  phase2: 'qwen/qwen3-30b-a3b-instruct-2507',
  phase3: OPENROUTER_DEEPSEEK_V4_PRO,
  phase4: 'z-ai/glm-5.2',
  phase6: OPENROUTER_DEEPSEEK_V4_PRO,
}

/** All phases on OpenRouter. One key, no Gemini, no subscription CLI. */
export function buildOpenRouterBestPerPhase(): NonNullable<RoutingDocument['perPhase']> {
  return {
    phase1: cloudEntry('openrouter', OPENROUTER_BEST.phase1),
    phase2: cloudEntry('openrouter', OPENROUTER_BEST.phase2),
    phase3: cloudEntry('openrouter', OPENROUTER_BEST.phase3),
    phase4: cloudEntry('openrouter', OPENROUTER_BEST.phase4),
    phase6: cloudEntry('openrouter', OPENROUTER_BEST.phase6),
  }
}

export const OPENROUTER_BEST_SAVING_PCT = 93
/** Subscription CLI on the mechanical phases, OpenRouter for everything else
 *  — including the repair when the CLI refuses a chunk. That last part is the
 *  point of this rung: the failsafe used to require a Gemini key, so this
 *  recipe was previously impossible to run without one. */
export function buildOpenRouterHybridPerPhase(
  sub: SubscriptionTarget,
): NonNullable<RoutingDocument['perPhase']> {
  const subFast = sub === 'claudeCode' ? 'haiku' : CODEX_DEFAULT
  const subMain = sub === 'claudeCode' ? 'sonnet' : CODEX_DEFAULT
  return {
    phase1: cloudEntry(sub, subMain),
    phase2: cloudEntry(sub, subFast),
    phase3: cloudEntry('openrouter', OPENROUTER_BEST.phase3),
    phase4: cloudEntry('openrouter', OPENROUTER_BEST.phase4),
    phase6: cloudEntry('openrouter', OPENROUTER_BEST.phase6),
  }
}

export const OPENROUTER_HYBRID_SAVING_PCT = 94
export const MAX_QUALITY_SAVING_PCT = 0
/** Balanced — grounding + audit offloaded to the subscription CLI (free),
 *  prose phases on Gemini. Pro stays on the prose phases; the
 *  all-Flash variant this used to offer was byte-identical to Measured
 *  Hybrid, so it lives there instead. Gemini thinking budgets stay at their
 *  defaults — the Session 29 A/B showed disabling thinking causes dialogue
 *  misattribution, so no rung turns it off. */
export function buildBalancedPerPhase(
  sub: SubscriptionTarget,
): NonNullable<RoutingDocument['perPhase']> {
  const subFast = sub === 'claudeCode' ? 'haiku' : CODEX_DEFAULT
  const subMain = sub === 'claudeCode' ? 'sonnet' : CODEX_DEFAULT
  return {
    phase1: cloudEntry(sub, subMain),
    phase2: cloudEntry(sub, subFast),
    phase3: cloudEntry('gemini', GEMINI_PRO),
    phase4: cloudEntry('gemini', GEMINI_FLASH),
    phase6: cloudEntry('gemini', GEMINI_PRO),
  }
}

/** Measured Hybrid — the best cost/quality balance found in the Session 29
 *  A/B: subscription CLI for the mechanical phases, latest paid Flash
 *  (thinking ON) for every prose/judgement phase. Flash matched Pro on
 *  chronicle quality in blind comparison at 72-83% less per chunk. */
export function buildMeasuredHybridSubPerPhase(
  sub: SubscriptionTarget,
): NonNullable<RoutingDocument['perPhase']> {
  const subFast = sub === 'claudeCode' ? 'haiku' : CODEX_DEFAULT
  const subMain = sub === 'claudeCode' ? 'sonnet' : CODEX_DEFAULT
  return {
    phase1: cloudEntry(sub, subMain),
    phase2: cloudEntry(sub, subFast),
    phase3: cloudEntry('gemini', GEMINI_FLASH),
    phase4: cloudEntry('gemini', GEMINI_FLASH),
    phase6: cloudEntry('gemini', GEMINI_FLASH),
  }
}

/** Free — every phase on the subscription CLI. No API keys, no per-token
 *  cost. Ships with an explicit measured quality caveat — see the summary. */
export function buildFreeSubscriptionPerPhase(
  sub: SubscriptionTarget,
): NonNullable<RoutingDocument['perPhase']> {
  const subFast = sub === 'claudeCode' ? 'haiku' : CODEX_DEFAULT
  const subMain = sub === 'claudeCode' ? 'sonnet' : CODEX_DEFAULT
  return {
    phase1: cloudEntry(sub, subMain),
    phase2: cloudEntry(sub, subFast),
    phase3: cloudEntry(sub, subMain),
    phase4: cloudEntry(sub, subMain),
    phase6: cloudEntry(sub, subMain),
  }
}

export const FREE_SUBSCRIPTION_SAVING_PCT = 100
// ════════════════════════════════════════════════════════════════════
// Claude presets — mirror of the Gemini three-preset structure.
// Cheapest:  Haiku everywhere. Sonnet chronicle as the bare-min quality
//            anchor. Cost is dominated by Sonnet's chronicle.
// Balanced:  Haiku grounding/audit/extras, Sonnet chronicle/condense.
// Best:      Opus chronicle/condense, Sonnet grounding/audit, Haiku extras
//            (Opus on every phase is overkill; chronicle is the load-bearing
//             quality phase, condense benefits from frontier prose).
// ════════════════════════════════════════════════════════════════════


