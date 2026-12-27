// An AI that never answers is given up on once, in plain words. Each further
// try would be another long wait, and another charge.

import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@shared/engine/providers/constants', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  LONGEST_ANSWER_MS: 600,
}))

import { OpenRouterProvider } from '@shared/engine/providers/providers/openrouter'
import { GeminiProvider } from '@shared/engine/providers/providers/gemini'

afterEach(() => vi.unstubAllGlobals())

const ask = { model: 'google/gemini-2.5-pro', systemPrompt: 'a', userPrompt: 'b', maxOutputTokens: 100 }

it('asks OpenRouter once', async () => {
  const fetch = vi.fn((url: unknown, init?: RequestInit) =>
    String(url).includes('/chat/completions')
      ? new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))
      : Promise.resolve(Response.json({ models: [] })),
  )
  vi.stubGlobal('fetch', fetch)
  const provider = new OpenRouterProvider({ apiKey: 'test-key' })
  await expect(provider.generate(ask as never, {})).rejects.toThrow('did not answer within')
  expect(fetch.mock.calls.filter(([url]) => String(url).includes('/chat/completions'))).toHaveLength(1)
}, 20_000)

it('asks Gemini once', async () => {
  // As Node's own fetch ends a wait past its limit.
  const fetch = vi.fn(() => new Promise<Response>((_, reject) => setTimeout(() => reject(new TypeError('fetch failed')), 650)))
  vi.stubGlobal('fetch', fetch)
  const provider = new GeminiProvider({ primaryKey: 'test-key' })
  await expect(provider.generate({ ...ask, model: 'gemini-2.5-pro' } as never, {})).rejects.toThrow('did not answer within')
  expect(fetch).toHaveBeenCalledTimes(1)
}, 20_000)
