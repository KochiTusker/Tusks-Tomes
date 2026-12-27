// Characterisation tests — these pin the CURRENT cost-estimation behaviour
// so that the live-rates change (OpenRouter catalogue pricing for both
// OpenRouter AND Gemini) shows up as a visible, deliberate test diff rather
// than silent drift in someone's cost estimate.
//
// They are not "correctness" tests: they assert what estimateRunCost does
// today. The no-catalogue path must keep producing exactly these numbers
// after the change — that is the offline fallback contract.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { estimateRunCost } from './pricing.js'

// Google has announced a price change; these figures are the ones before it.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
})
afterAll(() => vi.useRealTimers())

const FIXTURE = {
  transcriptChars: 240_000, // ~3-hour session
  kbChars: 100_000,
  routing: {
    phase1_ground: { provider: 'gemini' as const, tier: 'paid' as const, model: 'gemini-flash-latest' },
    phase2_audit: { provider: 'claudeCode' as const, model: 'haiku' },
    phase3_chronicle: { provider: 'gemini' as const, tier: 'paid' as const, model: 'gemini-pro-latest' },
    phase4_extras: { provider: 'openrouter' as const, model: 'deepseek/deepseek-v4-flash' },
    phase6_condense: { provider: 'gemini' as const, tier: 'paid' as const, model: 'gemini-flash-lite-latest' },
  },
}

describe('estimateRunCost — static-table path (no catalogue)', () => {
  it('pins the per-phase and total dollars', () => {
    const est = estimateRunCost(FIXTURE)
    const byPhase = Object.fromEntries(est.perPhase.map((p) => [p.phase, p.dollars.toFixed(4)]))
    // Pinned against the static tables. If a deliberate rate change moves
    // these, update the expectation in the same commit and say which rates
    // moved.
    //
    // Repinned 2026-09-16 for the cost-model refit. No provider rate changed;
    // three modelling terms did. What moved, and why:
    //   phase1, phase4   exactly 2x — their ratios are untouched, so this is
    //                    BILLED_TOKENS_PER_PLANNED_TOKEN alone.
    //   phase3           3.2081 -> 2.3794. The corpus ratio dropped 2.8x to
    //                    the measured value, then the overhead put 2x back.
    //   phase6           also down: its corpus is the chronicle, which is now
    //                    modelled at its real size.
    // A phase moving by something other than 2x is the signal worth reading
    // here — it means a ratio moved, not just the overhead.
    //
    // Repinned 2026-12-15 for the price-table refresh. No modelling term
    // changed; the three floating aliases now price as the models Google
    // points them at:
    //   phase1  gemini-flash-latest       $0.30/$2.50 -> $0.75/$3.75 (3.8 Flash)
    //   phase3  gemini-pro-latest         $1.25/$10   -> $2/$12      (3.1 Pro)
    //   phase6  gemini-flash-lite-latest  $0.10/$0.40 -> $0.30/$2.50 (3.5 Flash-Lite)
    // phase4 (OpenRouter, generic fallback) and phase2 (subscription) are
    // unchanged, which is the check that only rates moved.
    //
    // Repinned 2026-12-24: the least a part of the extras bills on OpenRouter
    // went from 5,000 tokens to the 7,000 measured (phase4 only).
    // And again the same day: every part of the extras but the first now also
    // reads up to 10,000 characters of the part before (phase4 only).
    expect(byPhase).toMatchInlineSnapshot(`
      {
        "phase1_ground": "0.6944",
        "phase2_audit": "0.0000",
        "phase3_chronicle": "3.0452",
        "phase4_extras": "0.8138",
        "phase6_condense": "0.0811",
      }
    `)
    expect(est.totalDollars.toFixed(4)).toMatchInlineSnapshot(`"4.6345"`)
  })

  it('free-tier Gemini and both subscription CLIs price at zero', () => {
    const est = estimateRunCost({
      transcriptChars: 100_000,
      kbChars: 0,
      routing: {
        phase1_ground: { provider: 'gemini', tier: 'free', model: 'gemini-flash-latest' },
        phase2_audit: { provider: 'claudeCode', model: 'sonnet' },
        phase3_chronicle: { provider: 'codex', model: 'default' },
      },
    })
    expect(est.totalDollars).toBe(0)
  })
})
