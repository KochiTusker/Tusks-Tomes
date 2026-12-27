// The catalogue-rate resolver's mapping rules, against a synthetic
// catalogue shaped like the real one (google/ ids, previews, batch and
// image variants). The rules are deliberately conservative — these tests
// exist mostly to prove what the resolver REFUSES to guess.

import { describe, expect, it } from 'vitest'
import { buildLiveRateResolver } from './liveRates.js'
import { effectiveRate, estimateRunCost, liveRateFor, rateFor } from './pricing.js'
import type { OpenRouterModelInfo } from './openrouterModelsClient.js'

function m(id: string, inputPerM: number, outputPerM: number, cachedInputPerM?: number) {
  return { id, inputPerM, outputPerM, cachedInputPerM } as OpenRouterModelInfo
}

/** Mirrors the shape (and the traps) of the real catalogue on 2026-08-19. */
const CATALOGUE: OpenRouterModelInfo[] = [
  m('google/gemini-3.7-flash', 0.375, 1.875, 0.0375),
  m('google/gemini-3.6-flash', 0.75, 3.75, 0.075),
  m('google/gemini-3.5-flash-lite', 0.3, 2.5, 0.03),
  m('google/gemini-3.1-pro-preview', 2, 12, 0.2),
  m('google/gemini-2.5-pro', 1.25, 10, 0.125),
  m('google/gemini-2.5-flash', 0.3, 2.5, 0.03),
  // Traps: none of these may ever be picked.
  m('google/gemini-3.7-flash:batch', 0.1875, 0.9375),
  m('google/gemini-3.1-flash-image', 0.5, 3),
  m('google/gemini-3-pro-image', 2, 12),
  m('google/gemini-3.1-pro-preview-customtools', 2, 12),
  // Non-Gemini entries for the exact-id path.
  m('deepseek/deepseek-v4-flash', 0.038, 0.14),
  m('z-ai/glm-5.2', 0.36, 1.12),
]

const resolver = buildLiveRateResolver(CATALOGUE)!

describe('gemini mapping — floating aliases track the newest version', () => {
  it('gemini-flash-latest → 3.7-flash, skipping batch/image traps', () => {
    expect(resolver.gemini('gemini-flash-latest')).toMatchObject({ input: 0.375, output: 1.875 })
  })
  it('gemini-pro-latest → 3.1-pro-preview (the only 3.x pro text entry)', () => {
    expect(resolver.gemini('gemini-pro-latest')).toMatchObject({ input: 2, output: 12 })
  })
  it('gemini-flash-lite-latest stays in its own family — never plain flash', () => {
    expect(resolver.gemini('gemini-flash-lite-latest')).toMatchObject({ input: 0.3, output: 2.5, cachedInput: 0.03 })
  })
})

describe('gemini mapping — pinned ids never guess across versions', () => {
  it('gemini-2.5-pro → exact catalogue 2.5-pro', () => {
    expect(resolver.gemini('gemini-2.5-pro')).toMatchObject({ input: 1.25, output: 10 })
  })
  it('gemini-3.1-pro (no plain entry) → the 3.1 preview, same version only', () => {
    expect(resolver.gemini('gemini-3.1-pro')).toMatchObject({ input: 2, output: 12 })
  })
  it('gemini-3-pro (version absent from catalogue) → null, static fallback decides', () => {
    expect(resolver.gemini('gemini-3-pro')).toBeNull()
    const rate = liveRateFor(resolver, 'gemini', 'paid', 'gemini-3-pro')
    expect(rate).toEqual(rateFor('gemini', 'paid', 'gemini-3-pro'))
  })
  it('an unparseable id → null', () => {
    expect(resolver.gemini('gemma-3-27b')).toBeNull()
  })
})

describe('liveRateFor — precedence and zero-cost invariants', () => {
  it('openrouter ids price at their exact catalogue rate', () => {
    expect(liveRateFor(resolver, 'openrouter', undefined, 'deepseek/deepseek-v4-flash'))
      .toMatchObject({ input: 0.038, output: 0.14 })
  })
  it('an openrouter id missing from the catalogue falls back to the static rate', () => {
    expect(liveRateFor(resolver, 'openrouter', undefined, 'vendor/never-heard-of-it'))
      .toEqual(rateFor('openrouter', undefined, 'vendor/never-heard-of-it'))
  })
  it('free Gemini and both CLIs stay at zero even with a catalogue present', () => {
    expect(liveRateFor(resolver, 'gemini', 'free', 'gemini-pro-latest').input).toBe(0)
    expect(liveRateFor(resolver, 'claudeCode', undefined, 'sonnet').output).toBe(0)
    expect(liveRateFor(resolver, 'codex', undefined, 'default').output).toBe(0)
  })
  it('a null resolver is byte-identical to the static path', () => {
    expect(liveRateFor(null, 'gemini', 'paid', 'gemini-pro-latest'))
      .toEqual(rateFor('gemini', 'paid', 'gemini-pro-latest'))
  })
})

describe('gemini mapping — exact catalogue ids', () => {
  it('prices an id the family rules cannot parse from its google/ entry', () => {
    const r = buildLiveRateResolver([m('google/gemini-4-hydrogen', 1.5, 7.5, 0.075)])!
    expect(r.gemini('gemini-4-hydrogen')).toMatchObject({ input: 1.5, output: 7.5 })
  })
  it('returns null for an element name the catalogue does not list', () => {
    expect(resolver.gemini('gemini-4-hydrogen')).toBeNull()
  })
})

describe('estimateRunCost with live rates', () => {
  const args = {
    transcriptChars: 240_000,
    kbChars: 100_000,
    routing: {
      phase3_chronicle: { provider: 'gemini' as const, tier: 'paid' as const, model: 'gemini-pro-latest' },
      phase4_extras: { provider: 'openrouter' as const, model: 'deepseek/deepseek-v4-flash' },
    },
  }
  it('the catalogue moves both providers off the static rates', () => {
    const offline = estimateRunCost(args)
    const live = estimateRunCost({ ...args, liveRates: resolver })
    const phase3 = (e: typeof live) => e.perPhase.find((p) => p.phase === 'phase3_chronicle')!.dollars
    const phase4 = (e: typeof live) => e.perPhase.find((p) => p.phase === 'phase4_extras')!.dollars
    // Gemini pro: the static table was $1.25/$10 against a live $2/$12. It
    // now carries 3.1 Pro's own rate, so the two paths agree.
    expect(phase3(live)).toBeCloseTo(phase3(offline), 6)
    // OpenRouter deepseek: generic $1.25/$10 fallback → real $0.038/$0.14.
    expect(phase4(live)).toBeLessThan(phase4(offline) / 10)
  })
})

describe('a short session on OpenRouter', () => {
  const run = (provider: 'openrouter' | 'gemini', transcriptChars: number) =>
    estimateRunCost({ routing: { phase3_chronicle: { provider, model: 'm' } }, transcriptChars, kbChars: 0 }).perPhase[0]

  it('is not priced as though a model thinks less for being given less', () => {
    expect(run('openrouter', 2500).outputTokens).toBe(18_000)
    // A long session's own figure is above the floor and is left alone.
    expect(run('openrouter', 180_000).outputTokens).toBeGreaterThan(100_000)
    expect(run('gemini', 2500).outputTokens).toBeLessThan(18_000)
  })
})

describe('a Gemini key is priced by Google, not by the OpenRouter list', () => {
  const price = (listed: [number, number], model = 'gemini-3.1-flash-lite') =>
    liveRateFor(buildLiveRateResolver([m(`google/${model}`, ...listed)]), 'gemini', 'paid', model)

  it('keeps the table when the list sits a little above it', () => {
    expect(price([0.275, 1.65])).toMatchObject({ input: 0.25, output: 1.5 })
  })
  it('follows the list once it has moved by more than a quarter', () => {
    expect(price([0.5, 3])).toMatchObject({ input: 0.5, output: 3 })
  })
  it('keeps a change Google announced, however late the list is with it', () => {
    expect(price([0.2, 1], 'gemini-3.8-flash')).toMatchObject(rateFor('gemini', 'paid', 'gemini-3.8-flash'))
  })
  it('follows a price well above the announced one', () => {
    expect(price([3, 15], 'gemini-3.8-flash')).toMatchObject({ input: 3, output: 15 })
  })
  it('charges a long prompt at the dearer rate the list gives', () => {
    const tiered = { ...m('vendor/big', 1, 2), pricingTiers: [{ minPromptTokens: 200_000, inputPerM: 3, outputPerM: 6 }] }
    const rate = liveRateFor(buildLiveRateResolver([tiered]), 'openrouter', undefined, 'vendor/big')
    expect(effectiveRate(rate, 300_000)).toMatchObject({ input: 3, output: 6 })
    expect(effectiveRate(rate, 100_000)).toMatchObject({ input: 1, output: 2 })
  })
})
