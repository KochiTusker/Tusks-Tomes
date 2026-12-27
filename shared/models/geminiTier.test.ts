import { describe, expect, it } from 'vitest'
import {
  classifyGeminiTier,
  geminiVersionOf,
  GEMINI_TIER_LABELS,
  GEMINI_TIER_ORDER,
  isSpecialtyGeminiModel,
  TIER_PROBE_PRIORITY,
} from './geminiTier'

describe('classifyGeminiTier', () => {
  it('tests lite before flash, so the cheapest tier does not collapse into flash', () => {
    expect(classifyGeminiTier('gemini-2.5-flash-lite')).toBe('flash-lite')
    expect(classifyGeminiTier('gemini-flash-lite-latest')).toBe('flash-lite')
    expect(classifyGeminiTier('gemini-2.5-flash')).toBe('flash')
    expect(classifyGeminiTier('GEMINI-2.5-PRO')).toBe('pro')
  })

  it('maps the Gemini 4 element names onto the tier each is priced as', () => {
    expect(classifyGeminiTier('gemini-4-hydrogen')).toBe('flash')
    expect(classifyGeminiTier('gemini-4-neon')).toBe('pro')
    expect(classifyGeminiTier('gemini-4-carbon')).toBe('pro-plus')
    expect(classifyGeminiTier('gemini-4-argon')).toBe('pro-plus')
    expect(classifyGeminiTier('google/gemini-4-argon')).toBe('pro-plus')
    // An element we have not seen is shown as Uncategorised, never guessed.
    expect(classifyGeminiTier('gemini-4-xenon')).toBe('other')
  })

  it('puts anything unrecognised, or empty, in other', () => {
    expect(classifyGeminiTier('gemini-4-ultra')).toBe('other')
    expect(classifyGeminiTier('')).toBe('other')
  })
})

describe('geminiVersionOf', () => {
  it('reads the version so the newest model sorts first', () => {
    expect(geminiVersionOf('gemini-3.8-flash')).toBe(3.8)
    expect(geminiVersionOf('gemini-4-hydrogen')).toBe(4)
    expect(geminiVersionOf('gemini-flash-latest')).toBe(0)
  })
})

describe('tier tables', () => {
  it('labels, orders and prioritises every tier, with other last', () => {
    expect(GEMINI_TIER_ORDER).toEqual(['pro-plus', 'pro', 'flash', 'flash-lite', 'other'])
    expect(GEMINI_TIER_ORDER.map((t) => GEMINI_TIER_LABELS[t])).toEqual([
      'Pro+ Tier',
      'Pro Tier',
      'Flash Tier',
      'Flash Lite Tier',
      'Uncategorised',
    ])
    expect(GEMINI_TIER_ORDER.map((t) => TIER_PROBE_PRIORITY[t])).toEqual([0, 1, 2, 3, 4])
  })
})

describe('isSpecialtyGeminiModel', () => {
  it('flags image, speech, live, music, embedding and agent models', () => {
    for (const id of [
      'gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-image',
      'gemini-3.1-flash-lite-image', 'nano-banana-pro-preview', 'gemini-nano-banana-3',
      'gemini-4-live', 'gemini-4-live-translate', 'gemini-2.5-flash-native-audio-latest',
      'gemini-3.5-transcribe', 'gemini-embedding-2', 'lyria-4', 'gemini-omni-1.5-flash', 'gemini-robotics-er-2-preview',
      'gemini-2.5-computer-use-preview-10-2025', 'deep-research-preview-04-2026',
      'antigravity-preview-latest', 'aqa', 'genie-4',
    ]) {
      expect(isSpecialtyGeminiModel(id), id).toBe(true)
    }
  })

  it('keeps every text model, and any family it does not recognise', () => {
    for (const id of [
      'gemini-4-argon', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen',
      'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-lite-latest',
      'gemini-3.1-pro-preview-customtools', 'gemini-pro-latest', 'gemma-4-31b-it',
      'gemini-decision-1', 'gemini-5-xenon',
    ]) {
      expect(isSpecialtyGeminiModel(id), id).toBe(false)
    }
  })
})

describe('element names with no number', () => {
  it('files Gemini Helium under Flash, ahead of Hydrogen', () => {
    for (const id of ['gemini-helium', 'google/gemini-helium', '~google/gemini-helium-latest']) {
      expect(classifyGeminiTier(id), id).toBe('flash')
    }
    expect(geminiVersionOf('gemini-helium')).toBeGreaterThan(geminiVersionOf('gemini-4-hydrogen'))
    expect(isSpecialtyGeminiModel('gemini-helium')).toBe(false)
  })
})
