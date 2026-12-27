import { beforeEach, describe, expect, it, vi } from 'vitest'

// Each test gets a fresh copy of the loader, so "not loaded yet" is real.
beforeEach(() => {
  vi.resetModules()
})

describe('sdkLoader', () => {
  it('reports nothing loaded until an SDK is asked for', async () => {
    const sdk = await import('./sdkLoader.js')
    expect(sdk.loadedGeminiSdk()).toBeNull()
    expect(sdk.loadedOpenAiSdk()).toBeNull()
  })

  it('loads each SDK once and hands the same module to every caller', async () => {
    const sdk = await import('./sdkLoader.js')
    const [a, b] = await Promise.all([sdk.loadGeminiSdk(), sdk.loadGeminiSdk()])
    expect(a).toBe(b)
    expect(typeof a.GoogleGenAI).toBe('function')
    expect(sdk.loadedGeminiSdk()).toBe(a)
    // Loading one does not load the other.
    expect(sdk.loadedOpenAiSdk()).toBeNull()

    const openai = await sdk.loadOpenAiSdk()
    expect(typeof openai.default).toBe('function')
    expect(sdk.loadedOpenAiSdk()).toBe(openai)
  })

  it('tries again after a failed load instead of keeping the failure', async () => {
    let calls = 0
    vi.doMock('@google/genai', () => {
      calls++
      if (calls === 1) throw new Error('chunk failed to load')
      return { GoogleGenAI: class {} }
    })
    const sdk = await import('./sdkLoader.js')
    await expect(sdk.loadGeminiSdk()).rejects.toThrow()
    expect(sdk.loadedGeminiSdk()).toBeNull()
    vi.resetModules()
    // The module registry was reset above, so the second attempt re-runs
    // the factory; the loader itself must not have cached the rejection.
    await expect(sdk.loadGeminiSdk()).resolves.toHaveProperty('GoogleGenAI')
    vi.doUnmock('@google/genai')
  })
})
