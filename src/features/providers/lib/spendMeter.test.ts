// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  estimateCalibration,
  finishRunSpend,
  getRunSpend,
  meteredDollars,
  priceCall,
  recordSpend,
  startRunSpend,
} from './spendMeter'
import { buildLiveRateResolver } from './liveRates'
import type { OpenRouterModelInfo } from './openrouterModelsClient'

beforeEach(() => {
  localStorage.clear()
})

describe('priceCall — which evidence prices a call', () => {
  it('takes OpenRouter at its billed figure, not a rate', () => {
    expect(priceCall('openrouter', 'z-ai/glm-5.2', { inputTokens: 1e6, outputTokens: 1e6, costUsd: 0.42 }, null))
      .toEqual({ basis: 'billed', dollars: 0.42 })
  })

  it('counts Claude Code and Codex as included in the subscription', () => {
    expect(priceCall('claudeCode', 'sonnet', { inputTokens: 5e5, outputTokens: 1e5 }, null))
      .toEqual({ basis: 'subscription', dollars: 0 })
    expect(priceCall('codex', 'gpt-5', { inputTokens: 5e5, outputTokens: 1e5 }, null))
      .toEqual({ basis: 'subscription', dollars: 0 })
  })

  it('counts a Gemini free-tier call as free', () => {
    expect(priceCall('gemini', 'gemini-3.8-flash', { inputTokens: 1e6, outputTokens: 1e6, billing: 'free-tier' }, null))
      .toEqual({ basis: 'free-tier', dollars: 0 })
  })

  it("prices a paid Gemini call from Google's token counts, cached input at the cached rate", () => {
    // gemini-2.5-flash: $0.30 in, $0.03 cached, $2.50 out. outputTokens
    // already includes thinking, which bills as output.
    const r = priceCall(
      'gemini',
      'gemini-2.5-flash',
      { inputTokens: 1_000_000, cachedInputTokens: 400_000, outputTokens: 100_000, thinkingTokens: 80_000 },
      null,
    )
    expect(r.basis).toBe('computed')
    expect(r.dollars).toBeCloseTo(0.6 * 0.3 + 0.4 * 0.03 + 0.1 * 2.5, 6)
  })

  it("applies Pro's long-prompt step to the whole call once it is past 200k", () => {
    const short = priceCall('gemini', 'gemini-2.5-pro', { inputTokens: 200_000, outputTokens: 0 }, null)
    const long = priceCall('gemini', 'gemini-2.5-pro', { inputTokens: 200_001, outputTokens: 0 }, null)
    expect(short.dollars).toBeCloseTo(0.2 * 1.25, 6)
    expect(long.dollars).toBeCloseTo(0.200001 * 2.5, 6)
  })

  it('prefers the live catalogue rate for a Gemini id it lists', () => {
    const resolver = buildLiveRateResolver([
      { id: 'google/gemini-4-hydrogen', inputPerM: 1.5, outputPerM: 7.5, cachedInputPerM: 0.075 } as OpenRouterModelInfo,
    ])
    expect(priceCall('gemini', 'gemini-4-hydrogen', { inputTokens: 1e6, outputTokens: 0 }, resolver).dollars)
      .toBeCloseTo(1.5, 6)
  })
})

describe('the run ledger', () => {
  it('sums calls per model and basis, and keeps subscription calls visible at $0', () => {
    startRunSpend(1.0)
    recordSpend('openrouter', 'z-ai/glm-5.2', { inputTokens: 100, outputTokens: 10, costUsd: 0.1 })
    recordSpend('openrouter', 'z-ai/glm-5.2', { inputTokens: 100, outputTokens: 10, costUsd: 0.2 })
    recordSpend('claudeCode', 'sonnet', { inputTokens: 1000, outputTokens: 100 })
    const run = getRunSpend()!
    expect(run.lines).toHaveLength(2)
    const or = run.lines.find((l) => l.provider === 'openrouter')!
    expect(or.calls).toBe(2)
    expect(or.dollars).toBeCloseTo(0.3, 6)
    expect(run.lines.find((l) => l.provider === 'claudeCode')!.basis).toBe('subscription')
    expect(meteredDollars(run)).toBeCloseTo(0.3, 6)
  })

  it('survives a reload, because it lives in storage rather than memory', () => {
    startRunSpend(null)
    recordSpend('openrouter', 'm', { inputTokens: 1, outputTokens: 1, costUsd: 0.05 })
    expect(JSON.parse(localStorage.getItem('run_spend')!).current.lines[0].dollars).toBe(0.05)
  })

  it('never stores prompt text, only counts and dollars', () => {
    startRunSpend(null)
    recordSpend('openrouter', 'm', { inputTokens: 1, outputTokens: 1, costUsd: 0.05 })
    const keys = Object.keys(getRunSpend()!.lines[0]).sort()
    expect(keys).toEqual([
      'basis', 'cachedInputTokens', 'calls', 'dollars', 'inputTokens', 'model', 'outputTokens', 'provider', 'thinkingTokens',
    ])
  })
})

describe('estimateCalibration', () => {
  function run(estimate: number, actual: number) {
    startRunSpend(estimate)
    recordSpend('openrouter', 'm', { inputTokens: 1, outputTokens: 1, costUsd: actual })
    finishRunSpend()
  }

  it('waits for three finished runs before adjusting anything', () => {
    run(2, 1)
    run(2, 1)
    expect(estimateCalibration()).toBeNull()
    run(2, 1)
    expect(estimateCalibration()).toEqual({ factor: 0.5, runs: 3 })
  })

  it('uses the median, so one odd run does not move it', () => {
    run(2, 1)
    run(2, 1)
    run(2, 1)
    run(2, 40) // e.g. a run re-done three times
    expect(estimateCalibration()!.factor).toBeCloseTo(0.5, 6)
  })

  it('archives a finished run once, and never one that was abandoned', () => {
    run(2, 1)
    finishRunSpend() // a re-render after done must not count it twice
    startRunSpend(5) // abandoned: spends part of its estimate, never finishes
    recordSpend('openrouter', 'm', { inputTokens: 1, outputTokens: 1, costUsd: 0.1 })
    run(2, 1)
    run(2, 1)
    expect(estimateCalibration()).toEqual({ factor: 0.5, runs: 3 })
  })

  it('ignores runs that spent nothing on an API key', () => {
    startRunSpend(2)
    recordSpend('claudeCode', 'sonnet', { inputTokens: 1, outputTokens: 1 })
    finishRunSpend()
    run(2, 1)
    run(2, 1)
    expect(estimateCalibration()).toBeNull()
  })
})
