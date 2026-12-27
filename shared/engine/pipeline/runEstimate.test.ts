import { describe, expect, it } from 'vitest'
import type { OpenRouterModelInfo } from '../providers/openrouterModelsClient.js'
import type { RunSession } from '../routing/sessions.js'
import { estimateMomentsCost, estimateSessionCost, stepCosts, stepsFor } from './runEstimate.js'
import { DEFAULT_OUTPUT_SELECTION } from './types.js'

const phase = { model: 'maker/writer', cloudProvider: 'openrouter', phaseTarget: { target: 'cloud' } }
const session = { phases: { phase1: phase, phase2: phase, phase3: phase, phase4: phase, phase6: phase } } as unknown as RunSession
const catalogue = (contextLength: number) => [{ id: 'maker/writer', contextLength }] as OpenRouterModelInfo[]

const size = { transcriptChars: 200_000, kbChars: 3_000_000, liveRates: null, models: catalogue(1_000_000), settings: {} }
const estimate = (outputs = {}, over = {}) => {
  const est = estimateSessionCost(session, { ...DEFAULT_OUTPUT_SELECTION, ...outputs }, { ...size, ...over })!
  return { phases: est.perPhase.map((p) => p.phase), dollars: est.totalDollars }
}

describe('what a run should cost', () => {
  it('counts the steps for what is ticked, and no others', () => {
    expect(estimate().phases).toEqual(['phase1_ground', 'phase2_audit', 'phase3_chronicle', 'phase4_extras'])
    expect(estimate({ extras: false }).phases).not.toContain('phase4_extras')
    expect(estimate({ condensed: true }).dollars).toBeGreaterThan(estimate().dollars)
    // The quick recap is made by the same step.
    expect(stepsFor({ ...DEFAULT_OUTPUT_SELECTION, quickRecap: true })).toContain('phase6_condense')
  })

  it('counts the second look where the table laughed, by how much there is to read again', () => {
    const night = (laughs: number) =>
      Array.from({ length: 4_000 }, (_, i) => `[PC-Alpha] We argue with the mule, part ${i}.${i % 40 < 1 && i / 40 < laughs ? ' [table laughed]' : ''}`).join('\n')
    const listed = { openrouter: () => ({ input: 1, output: 2 }), gemini: () => null }
    const cost = (laughs: number, outputs = {}) => estimate(outputs, { kbChars: 0, liveRates: listed, transcript: night(laughs) }).dollars
    const quiet = estimate({}, { kbChars: 0, liveRates: listed }).dollars
    expect(cost(0)).toBe(quiet)
    expect(cost(5)).toBeGreaterThan(quiet)
    expect(cost(60)).toBeGreaterThan(cost(5))
    expect(cost(60, { extras: false })).toBe(cost(0, { extras: false }))
  })

  it('counts less of the notes when Settings or the model narrows them', () => {
    const whole = estimate().dollars
    expect(estimate({}, { models: [] }).dollars).toBe(whole)
    const narrowed = estimate({}, { settings: { retrieveVaultKb: true } }).dollars
    expect(narrowed).toBeLessThan(whole / 2)
    expect(estimate({}, { settings: { loreCards: true } }).dollars).toBe(narrowed)
    expect(estimate({}, { models: catalogue(200_000) }).dollars).toBe(narrowed)
  })
})

describe('Gemini 4 left to think over the quotes', () => {
  const on = (cloudProvider: string, model: string) =>
    ({ phases: { ...session.phases, phase4: { model, cloudProvider, geminiTier: 'paid', phaseTarget: { target: 'cloud' } } } }) as unknown as RunSession
  const quotes = (s: RunSession, settings = {}, transcript = '') =>
    estimateSessionCost(s, DEFAULT_OUTPUT_SELECTION, { ...size, settings, transcript })!.perPhase.find((p) => p.phase === 'phase4_extras')!.outputTokens

  it('costs more, unless Settings says to think little', () => {
    const key = on('gemini', 'gemini-4-hydrogen')
    const left = quotes(key)
    expect(quotes(key, { perPhaseThinking: { phase4: true } })).toBe(left)
    expect(quotes(key, { perPhaseThinking: { phase4: false } })).toBeLessThan(left / 3)
  })

  it('costs as much more for finding the things that happened, which thinks by the same setting', () => {
    const key = on('gemini', 'gemini-4-hydrogen')
    const moments = (settings = {}) => estimateMomentsCost(key, size.transcriptChars, null, settings)!.totalOutputTokens
    expect(moments()).toBe(quotes(key))
    expect(moments({ perPhaseThinking: { phase4: false } })).toBeLessThan(moments() / 3)
  })

  it('adds the second look at the laughs to that, and does not hide it inside', () => {
    const key = on('gemini', 'gemini-4-hydrogen')
    const laughed = Array.from({ length: 60 }, (_, i) => `[PC-Alpha] We argue with the mule, part ${i}. [table laughed]`).join('\n')
    const more = (settings = {}) => quotes(key, settings, laughed) - quotes(key, settings)
    expect(more()).toBeGreaterThan(0)
    expect(more()).toBe(more({ perPhaseThinking: { phase4: false } }))
  })

  it('costs more through OpenRouter too', () => {
    expect(quotes(on('openrouter', 'google/gemini-4-hydrogen'))).toBeGreaterThan(1.5 * quotes(on('openrouter', 'maker/writer')))
  })
})

describe('what each step costs and who pays', () => {
  const cloud = (cloudProvider: string, model: string, geminiTier?: string) =>
    ({ model, cloudProvider, geminiTier, phaseTarget: { target: 'cloud' } })
  const mixed = {
    phases: {
      phase1: { model: '', phaseTarget: { target: 'local' } },
      phase2: cloud('claudeCode', 'sonnet'),
      phase3: cloud('openrouter', 'maker/writer'),
      phase4: cloud('gemini', 'gemini-pro-latest', 'free'),
      phase6: cloud('codex', 'default'),
    },
    geminiPaidOnlyModels: ['gemini-pro-latest'],
  } as unknown as RunSession
  const outputs = { ...DEFAULT_OUTPUT_SELECTION, condensed: true }
  const listed = { openrouter: () => ({ input: 1, output: 2 }), gemini: () => null }

  it('charges only what an API key pays for, and the steps add up', () => {
    const est = estimateSessionCost(mixed, outputs, { ...size, liveRates: listed })!
    const steps = stepCosts(mixed, outputs, est)
    expect(steps.map((s) => s.paidBy)).toEqual(['computer', 'claudePlan', 'key', 'key', 'chatgptPlan'])
    expect(steps.reduce((n, s) => n + (s.paidBy === 'key' ? s.dollars : 0), 0)).toBeCloseTo(est.totalDollars, 10)
  })

  it('says when a price is not known, and leaves a free key free', () => {
    const est = estimateSessionCost(mixed, outputs, size)!
    expect(stepCosts(mixed, outputs, est)[2]).toMatchObject({ paidBy: 'key', priceKnown: false })
    const free = { ...mixed, geminiPaidOnlyModels: [] } as RunSession
    expect(stepCosts(free, outputs, est)[3].paidBy).toBe('freeKey')
    const freeModel = { phases: { ...session.phases, phase3: { ...phase, model: 'maker/writer:free' } } } as unknown as RunSession
    expect(stepCosts(freeModel, outputs, est)[2].paidBy).toBe('freeModel')
  })
})
