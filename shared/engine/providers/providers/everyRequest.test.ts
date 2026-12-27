import { afterEach, expect, it, vi } from 'vitest'
import { NEVER_WRITTEN } from '../../../lib/neverShown.js'
import { getProvider, localInstanceProvider } from './index.js'
import type { GenerateRequest, LLMProvider, ProviderName } from './llm.js'

afterEach(() => vi.restoreAllMocks())

const request: GenerateRequest = { systemPrompt: 'Any persona.', userPrompt: 'Any prompt.', model: 'any-model', maxOutputTokens: 10 }

async function sent(provider: LLMProvider): Promise<string> {
  const call = vi.spyOn(Object.getPrototypeOf(provider) as LLMProvider, 'generate').mockResolvedValue({ text: '', usage: { inputTokens: 0, outputTokens: 0 } })
  await provider.generate(request)
  return call.mock.calls[0][0].userPrompt
}

it.each<ProviderName>(['gemini', 'claudeCode', 'codex', 'openrouter', 'local'])('ends every %s request with the rule', async (name) => {
  expect(await sent(getProvider(name))).toBe(`Any prompt.\n\n${NEVER_WRITTEN}`)
})

it('ends a request to a local runner picked for one step with it too', async () => {
  expect(await sent(localInstanceProvider({ baseUrl: 'http://127.0.0.1:1', modelId: 'any' }))).toBe(`Any prompt.\n\n${NEVER_WRITTEN}`)
})
