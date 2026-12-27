import { describe, expect, it } from 'vitest'
import { isPaidOnlyGeminiModel } from './geminiAvailability.js'

describe('isPaidOnlyGeminiModel', () => {
  describe('Gemini 3.x — Pro is paid-only, Flash has a free tier', () => {
    it('flags gemini-3-pro', () => {
      expect(isPaidOnlyGeminiModel('gemini-3-pro-preview')).toBe(true)
      expect(isPaidOnlyGeminiModel('gemini-3.1-pro-preview')).toBe(true)
    })
    it('does not flag the 3.x Flash and Flash-Lite models', () => {
      expect(isPaidOnlyGeminiModel('gemini-3-flash-preview')).toBe(false)
      expect(isPaidOnlyGeminiModel('gemini-3.8-flash')).toBe(false)
      expect(isPaidOnlyGeminiModel('gemini-3.1-flash-lite')).toBe(false)
    })
  })

  describe('Gemini 4 — only Hydrogen has a free tier', () => {
    it('flags Neon, Carbon and Argon', () => {
      expect(isPaidOnlyGeminiModel('gemini-4-neon')).toBe(true)
      expect(isPaidOnlyGeminiModel('gemini-4-carbon')).toBe(true)
      expect(isPaidOnlyGeminiModel('gemini-4-argon')).toBe(true)
    })
    it('does not flag Hydrogen', () => {
      expect(isPaidOnlyGeminiModel('gemini-4-hydrogen')).toBe(false)
    })
  })

  describe('Gemini 2.5 Pro — paid-only as of 2026 free-tier policy', () => {
    it('flags the GA gemini-2.5-pro', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.5-pro')).toBe(true)
    })
    it('flags gemini-2.5-pro previews', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.5-pro-preview-03-25')).toBe(true)
    })
    it('does not over-match unrelated 2.5 models', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.5-flash')).toBe(false)
      expect(isPaidOnlyGeminiModel('gemini-2.5-flash-lite')).toBe(false)
    })
  })

  describe('Other paid-only families', () => {
    it('flags deep-research', () => {
      expect(isPaidOnlyGeminiModel('deep-research-preview')).toBe(true)
    })
    it('flags computer-use preview', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.5-computer-use-preview')).toBe(true)
    })
    it('flags gemini-pro-latest alias', () => {
      expect(isPaidOnlyGeminiModel('gemini-pro-latest')).toBe(true)
    })
    it('flags robotics models', () => {
      expect(isPaidOnlyGeminiModel('gemini-robotics-preview')).toBe(true)
    })
    it('flags nano-banana-pro', () => {
      expect(isPaidOnlyGeminiModel('nano-banana-pro-v1')).toBe(true)
    })
  })

  describe('Free-tier-available models', () => {
    it('does not flag gemini-2.0-flash', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.0-flash')).toBe(false)
    })
    it('does not flag gemma baselines', () => {
      expect(isPaidOnlyGeminiModel('gemma-2-9b-it')).toBe(false)
    })
    it('does not flag gemini-2.5-flash family', () => {
      expect(isPaidOnlyGeminiModel('gemini-2.5-flash')).toBe(false)
      expect(isPaidOnlyGeminiModel('gemini-2.5-flash-lite')).toBe(false)
    })
  })
})
