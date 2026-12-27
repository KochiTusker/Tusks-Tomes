import { describe, expect, it } from 'vitest'
import {
  MATURE_CONTENT_MEASURED_OK,
  MATURE_CONTENT_NATIVE_OK,
  handlesMatureContent,
} from '@shared/engine/providers/openrouterModelsClient'

describe('which models are known to carry mature content', () => {
  it('recognises a model by its catalogue id', () => {
    expect(handlesMatureContent('x-ai/grok-4.20')).toBe(true)
  })

  it('recognises the direct Gemini key, which is not in the catalogue at all', () => {
    // The catalogue only knows OpenRouter ids, so a user reading it would
    // conclude their own Gemini key was the one route that might sanitise
    // their session.
    expect(handlesMatureContent('gemini-3.1-pro-preview')).toBe(true)
    expect(handlesMatureContent('gemini-3.8-flash')).toBe(true)
    expect(handlesMatureContent('gemini-2.5-flash')).toBe(true)
  })

  it('claims nothing for a name whose model changes, or one released since the runs', () => {
    for (const id of [
      'gemini-pro-latest', 'gemini-flash-latest', 'gemini-flash-lite-latest',
      '~google/gemini-pro-latest', '~google/gemini-flash-latest',
      'gemini-4-hydrogen', 'gemini-helium', 'google/gemini-helium',
    ]) {
      expect(handlesMatureContent(id), id).toBe(false)
    }
  })

  it('says nothing about an unmeasured model rather than guessing', () => {
    // Absence means unmeasured, NOT refuses. Every moderated model tested
    // wrote the graphic passage without complaint, so the catalogue's
    // moderation flag is not a predictor and must not be treated as one.
    expect(handlesMatureContent('some/never-tested-model')).toBe(false)
  })

  it('keeps the two sources disjoint, so a model is listed once', () => {
    for (const id of MATURE_CONTENT_NATIVE_OK) {
      expect(MATURE_CONTENT_MEASURED_OK.has(id), id).toBe(false)
    }
  })
})
