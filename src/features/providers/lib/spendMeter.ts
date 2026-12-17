// What a run actually cost, call by call.
//
// The estimator (pricing.ts estimateRunCost) predicts a run from character
// counts and fitted ratios. This module records what the providers report
// AFTER each call, so the app can show real spend next to the prediction and
// calibrate the next prediction against it. Every provider singleton reports
// here through one hook in the registry (providers/index.ts metered()), so a
// call made outside the chunk loop — a refusal repair, a restore pass, a
// persona draft — is counted too.
//
// How each call is priced, best evidence first:
//   'billed'        OpenRouter's usage.cost — the charge itself.
//   'computed'      Gemini on a paid key: Google's own per-call token counts
//                   (prompt, cached, and thinking billed as output) times the
//                   rate table, with the long-prompt step applied per call.
//   'free-tier'     Gemini on the free key. Google bills nothing.
//   'subscription'  Claude Code and Codex. Included in the user's plan, so
//                   it is shown as such rather than as $0 of API spend.
//   'local'         A model on the user's machine.
//
// A retry that failed is not recorded, because the provider bills nothing
// for a call that returned an error.

import type { ProviderName, Usage } from './providers/llm'
import type { ModelRate } from './pricing'
import { effectiveRate, liveRateFor } from './pricing'
import type { LiveRateResolver } from './liveRates'
import { safeGet, safeSet } from '@/platform/lib/storage'
import { LS_RUN_SPEND } from './constants'

export type SpendBasis = 'billed' | 'computed' | 'free-tier' | 'subscription' | 'local'

export type SpendLine = {
  provider: ProviderName
  model: string
  basis: SpendBasis
  calls: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  thinkingTokens: number
  /** USD. Zero for every basis but 'billed' and 'computed'. */
  dollars: number
}

export type RunSpend = {
  /** Unique per run, so a run is archived into the history exactly once. */
  id: string
  startedAt: string
  /** What the estimator predicted for this run at the moment it started, so
   *  the two can be compared once the run ends. Null when no estimate was
   *  shown (no cloud phase, or the run started from a resume). */
  estimateUsd: number | null
  /** The figure the Run button showed, which is the estimate scaled by
   *  estimateCalibration(). Calibration itself always uses estimateUsd. */
  shownEstimateUsd?: number | null
  lines: SpendLine[]
}

type SpendDoc = {
  current: RunSpend | null
  /** Finished runs, newest first, kept only as far as calibration needs. */
  history: Array<{ runId: string; estimateUsd: number; actualUsd: number }>
}

const HISTORY_LIMIT = 10
const EMPTY: SpendDoc = { current: null, history: [] }

let rates: LiveRateResolver | null = null
const listeners = new Set<() => void>()

// Read through storage every time rather than caching: two tabs running the
// app would otherwise each hold a copy and the last writer would erase the
// other's calls. A call is seconds apart at best, so the read costs nothing.
function load(): SpendDoc {
  const raw = safeGet<SpendDoc>(LS_RUN_SPEND, EMPTY)
  return {
    current: raw?.current && Array.isArray(raw.current.lines) ? raw.current : null,
    history: Array.isArray(raw?.history) ? raw.history.slice(0, HISTORY_LIMIT) : [],
  }
}

function save(next: SpendDoc): void {
  safeSet(LS_RUN_SPEND, next)
  for (const fn of listeners) fn()
}

/** Catalogue-backed rates for 'computed' lines. Set once the OpenRouter
 *  catalogue loads; the static table applies until then. */
export function setSpendRates(resolver: LiveRateResolver | null): void {
  rates = resolver
}

/** Price one call. Pure, and exported because the basis rules are the
 *  contract the UI words its labels around. */
export function priceCall(
  provider: ProviderName,
  model: string,
  usage: Usage,
  resolver: LiveRateResolver | null = rates,
): { basis: SpendBasis; dollars: number } {
  if (provider === 'claudeCode' || provider === 'codex') return { basis: 'subscription', dollars: 0 }
  if (provider === 'local') return { basis: 'local', dollars: 0 }
  if (typeof usage.costUsd === 'number') return { basis: 'billed', dollars: usage.costUsd }
  if (provider === 'gemini' && usage.billing === 'free-tier') return { basis: 'free-tier', dollars: 0 }
  const base: ModelRate = liveRateFor(resolver, provider === 'gemini' ? 'gemini' : 'openrouter', 'paid', model)
  const rate = effectiveRate(base, usage.inputTokens)
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens)
  const dollars =
    ((usage.inputTokens - cached) * rate.input +
      cached * (rate.cachedInput ?? rate.input) +
      usage.outputTokens * rate.output) /
    1_000_000
  return { basis: 'computed', dollars }
}

/** Record one successful call against the current run. */
export function recordSpend(provider: ProviderName, model: string, usage: Usage): void {
  const d = load()
  const { basis, dollars } = priceCall(provider, model, usage)
  const current: RunSpend = d.current ?? newRun(null, null)
  const lines = current.lines.slice()
  const i = lines.findIndex((l) => l.provider === provider && l.model === model && l.basis === basis)
  const prev: SpendLine =
    i >= 0
      ? lines[i]
      : { provider, model, basis, calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, thinkingTokens: 0, dollars: 0 }
  const next: SpendLine = {
    ...prev,
    calls: prev.calls + 1,
    inputTokens: prev.inputTokens + (usage.inputTokens || 0),
    cachedInputTokens: prev.cachedInputTokens + (usage.cachedInputTokens || 0),
    outputTokens: prev.outputTokens + (usage.outputTokens || 0),
    thinkingTokens: prev.thinkingTokens + (usage.thinkingTokens || 0),
    dollars: prev.dollars + dollars,
  }
  if (i >= 0) lines[i] = next
  else lines.push(next)
  save({ ...d, current: { ...current, lines } })
}

/** Start a fresh run. The previous run is dropped from view; it reached the
 *  calibration history only if it finished. A run abandoned half-way spent
 *  part of its estimate, and counting it would bias every later estimate low. */
export function startRunSpend(estimateUsd: number | null, shownEstimateUsd: number | null = estimateUsd): void {
  const d = load()
  save({ current: newRun(estimateUsd, shownEstimateUsd), history: d.history })
}

/** Close the current run into the history, e.g. when it finishes. Leaves it
 *  visible as `current` so the summary still shows after the run. */
export function finishRunSpend(): void {
  const d = load()
  save({ current: d.current, history: archive(d) })
}

function newRun(estimateUsd: number | null, shownEstimateUsd: number | null): RunSpend {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: new Date().toISOString(),
    estimateUsd,
    shownEstimateUsd,
    lines: [],
  }
}

function archive(d: SpendDoc): SpendDoc['history'] {
  const c = d.current
  if (!c || c.estimateUsd === null || c.estimateUsd <= 0) return d.history
  const actualUsd = meteredDollars(c)
  if (actualUsd <= 0) return d.history
  // Archive each run once: a run already recorded at finish is not added
  // again when the next run starts.
  if (d.history.some((h) => h.runId === c.id)) return d.history
  return [{ runId: c.id, estimateUsd: c.estimateUsd, actualUsd }, ...d.history].slice(0, HISTORY_LIMIT)
}

/** Dollars actually charged to an API key in this run. */
export function meteredDollars(run: RunSpend | null): number {
  if (!run) return 0
  return run.lines.reduce((acc, l) => acc + l.dollars, 0)
}

export function getRunSpend(): RunSpend | null {
  return load().current
}

/**
 * How far the estimator has been off on this install, as actual ÷ estimate,
 * from the median of recent finished runs. Null until three runs exist, so
 * one odd run (a skipped Condense, a dev-mode slice) cannot rescale every
 * estimate after it. Clamped, because a factor past 10x in either direction
 * says the runs were not comparable rather than that the estimate is wrong.
 */
export function estimateCalibration(): { factor: number; runs: number } | null {
  const h = load().history
  if (h.length < 3) return null
  const ratios = h.map((r) => r.actualUsd / r.estimateUsd).sort((a, b) => a - b)
  const mid = Math.floor(ratios.length / 2)
  const median = ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2
  return { factor: Math.min(10, Math.max(0.1, median)), runs: h.length }
}

export function subscribeRunSpend(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
