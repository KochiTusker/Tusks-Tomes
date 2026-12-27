// Token counts from local runners: Ollama's native reply and the
// OpenAI-compatible reply LM Studio, llama.cpp and Unsloth send. Before these
// were read, every local call was recorded as 0 tokens.

import { describe, expect, it } from 'vitest'
import { localUsage } from './local.js'

describe('localUsage', () => {
  it('reads Ollama prompt_eval_count and eval_count', () => {
    expect(localUsage('ollama-native', { response: 'x', prompt_eval_count: 8_200, eval_count: 640 })).toEqual({
      inputTokens: 8_200,
      outputTokens: 640,
    })
  })

  it('reads OpenAI-compatible usage, with the cached part when reported', () => {
    expect(
      localUsage('openai-compatible', {
        choices: [{ message: { content: 'x' } }],
        usage: { prompt_tokens: 9_000, completion_tokens: 700, prompt_tokens_details: { cached_tokens: 6_000 } },
      }),
    ).toEqual({ inputTokens: 9_000, cachedInputTokens: 6_000, outputTokens: 700 })
  })

  it('reads a runner that reports nothing as zero', () => {
    expect(localUsage('ollama-native', { response: 'x' })).toEqual({ inputTokens: 0, outputTokens: 0 })
    expect(localUsage('openai-compatible', { choices: [] })).toEqual({ inputTokens: 0, outputTokens: 0 })
  })
})
