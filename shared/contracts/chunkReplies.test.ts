import { describe, expect, it } from 'vitest'
import { chunkReplyKey, isChunkReplyKey, type ChunkReplyKeyParts } from './chunkReplies'

const BASE: ChunkReplyKeyParts = {
  provider: 'gemini',
  model: 'model-alpha',
  systemPrompt: 'rules',
  cacheablePrefix: 'lore',
  userPrompt: 'chunk text',
  maxOutputTokens: 8192,
  temperature: 0.4,
  responseFormat: 'text',
  safetyMode: 'permissive',
  thinkingBudget: 0,
}

describe('chunk reply keys', () => {
  it('is the same for the same request, and well formed', async () => {
    const a = await chunkReplyKey(BASE)
    expect(a).toBe(await chunkReplyKey({ ...BASE }))
    expect(isChunkReplyKey(a)).toBe(true)
  })

  it('changes when any part of the request or who answers it changes', async () => {
    const base = await chunkReplyKey(BASE)
    const variants: Array<Partial<ChunkReplyKeyParts>> = [
      { provider: 'openrouter' },
      { model: 'model-beta' },
      { systemPrompt: 'rules!' },
      { cacheablePrefix: undefined },
      { userPrompt: 'chunk text.' },
      { maxOutputTokens: 4096 },
      { temperature: undefined },
      { responseFormat: 'json' },
      { safetyMode: 'default' },
      { thinkingBudget: undefined },
    ]
    const keys = await Promise.all(variants.map((v) => chunkReplyKey({ ...BASE, ...v })))
    for (const k of keys) expect(k).not.toBe(base)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('does not run fields together (moving text between parts changes the key)', async () => {
    const a = await chunkReplyKey({ ...BASE, systemPrompt: 'ab', cacheablePrefix: 'c' })
    const b = await chunkReplyKey({ ...BASE, systemPrompt: 'a', cacheablePrefix: 'bc' })
    expect(a).not.toBe(b)
  })

  it('is SHA-256 of the request: digests computed with node:crypto, across block boundaries and non-ASCII text', () => {
    // shared/ may not import node:, so the expected digests were computed once
    // with createHash('sha256') over the same JSON payload and pasted here.
    const cases: Array<[string, string]> = [
      ['', 'dfc90b1a0b74db7e620bb5eec3f76f4c5823d1b878d05632c9a7a9406cb24806'],
      ['a', '60eeacaba4571689578be1013020828829c3556a0ad651cf1fa0361a32edb439'],
      ['x'.repeat(55), '8cb0fb382e39ff217f20f500611ff88445cb786dba5ad8fb076cf6850c5861b9'],
      ['x'.repeat(56), '73ca43b5254b46c7ef6c444fd5d92c89836c1e1b2eabc37f4b96252a8539fe8f'],
      ['x'.repeat(64), 'bdd1ccc535d809259e0b3bbe6892de76b434ed253c5451e4dc920fbabb85eed1'],
      ['é ✓ 漢'.repeat(500), 'dccbded4c6eac9703fe08c5d3709042d47c004e8d88063a0df7b3384aadc63b4'],
    ]
    for (const [userPrompt, digest] of cases) expect(chunkReplyKey({ ...BASE, userPrompt })).toBe(digest)
  })

  it('accepts only 64 lower-case hex characters', () => {
    expect(isChunkReplyKey('a'.repeat(64))).toBe(true)
    for (const bad of ['A'.repeat(64), 'a'.repeat(63), '../' + 'a'.repeat(61), 'g'.repeat(64), 42, null]) {
      expect(isChunkReplyKey(bad)).toBe(false)
    }
  })
})
