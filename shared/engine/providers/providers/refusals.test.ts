// However a connection says that the AI declined, the pipeline sees the same
// thing, and an ordinary failure is never mistaken for one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getOpenRouterCatalogue } from '../openrouterModelsClient.js'
import type { CloudProvider } from '../profiles.js'
import { getCloudProvider, refreshProviders } from './index.js'
import { stoppedAtLimit } from './local.js'
import { chargeBehind, isCutShort, refusalBehind } from './shared.js'

const req = { model: 'x-ai/grok-4.20', systemPrompt: '', userPrompt: 'hello', maxOutputTokens: 32_768, safetyMode: 'permissive' as const }
const reply = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Every AI call is answered with the next of `answers`; returns what was sent. */
async function answering(answers: Array<() => Response>, models: object[] = []) {
  const sent: Array<Record<string, unknown>> = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.endsWith('/api/provider-keys')) return reply({ openrouter: 'k', gemini: 'k' })
    if (url.includes('/api/openrouter/models')) return reply({ models })
    sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return answers[Math.min(sent.length, answers.length) - 1]()
  }))
  await refreshProviders()
  return sent
}

const failureOf = (provider: CloudProvider) =>
  getCloudProvider(provider, { geminiTier: 'paid' })
    .generate(req, { contextLabel: 'Part 1' })
    .then(() => null, (err: Error) => err)

const choice = (c: object) => reply({ choices: [{ finish_reason: 'stop', message: { content: '' }, ...c }], usage: { prompt_tokens: 9, completion_tokens: 3, cost: 0.01 } })
const filtered = { error: { code: 403, message: 'Input was flagged', metadata: { reasons: ['violence'], flagged_input: 'an axe' } } }

afterEach(() => vi.unstubAllGlobals())

describe('a call the AI declined', () => {
  it.each<[string, CloudProvider, () => Response]>([
    ['OpenRouter: a refusal field', 'openrouter', () => choice({ message: { content: null, refusal: 'No.' } })],
    ['OpenRouter: a content filter', 'openrouter', () => choice({ finish_reason: 'content_filter' })],
    ['OpenRouter: a moderation 403', 'openrouter', () => reply(filtered, 403)],
    ['OpenRouter: the same inside a 200', 'openrouter', () => reply(filtered)],
    ['OpenRouter: nothing, twice', 'openrouter', () => choice({})],
    ['OpenRouter: only its thinking, twice', 'openrouter', () => choice({ message: { content: '<think>Hmm.</think>' } })],
    ['OpenRouter: the filter of the company hosting it', 'openrouter', () => reply({ error: { code: 400, message: 'Provider returned error', metadata: { raw: '{"error":{"code":"content_filter"}}' } } }, 400)],
    ['OpenRouter: that company\'s own words', 'openrouter', () => reply({ error: { code: 400, message: 'Invalid prompt: flagged as potentially violating our usage policy.' } }, 400)],
    ['Gemini: a blocked prompt', 'gemini', () => reply({ promptFeedback: { blockReason: 'OTHER' } })],
    ['Gemini: a stopped answer', 'gemini', () => reply({ candidates: [{ finishReason: 'SAFETY' }] })],
    ['Gemini: stopped part-way', 'gemini', () => reply({ candidates: [{ finishReason: 'PROHIBITED_CONTENT', content: { parts: [{ text: 'The axe rose and' }] } }] })],
    ['Gemini: a block whose token count reads like a status code', 'gemini', () => reply({ promptFeedback: { blockReason: 'OTHER' }, usageMetadata: { promptTokenCount: 14290 } })],
    ['Gemini: nothing, twice', 'gemini', () => reply({ candidates: [{ finishReason: 'STOP' }] })],
    ['Claude Code: only its thinking', 'claudeCode', () => reply({ text: '<think>Hmm.</think>' })],
    ['Codex: only its thinking', 'codex', () => reply({ text: '<think>Hmm.</think>' })],
    ['Claude Code', 'claudeCode', () => reply({ error: 'declined', code: 'refused' }, 422)],
    ['Codex', 'codex', () => reply({ error: 'declined', code: 'refused' }, 422)],
  ])('%s', async (_name, provider, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await answering([answer])
    const err = await failureOf(provider)
    expect(err?.message).toContain('[Part 1]')
    expect(refusalBehind(err)).not.toBeNull()
  })

  it.each([
    ['an answer that is all thinking, up to the limit', [() => choice({ finish_reason: 'length' })], 1],
    ['a blank answer, then a failure', [() => choice({}), () => reply({ error: { code: 401, message: 'No.' } }, 401)], 1],
    ['a blank answer, then a moderation block', [() => choice({}), () => reply(filtered, 403)], 1],
    ['an answer whose host broke off', [() => reply({ choices: [{ error: { code: 400, message: 'No.' }, message: { content: 'The axe' } }], usage: { prompt_tokens: 9, completion_tokens: 3, cost: 0.01 } })], 1],
  ])('is counted though nothing came of it: %s', async (_name, answers, times) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await answering(answers)
    expect(chargeBehind(await failureOf('openrouter'))).toMatchObject({ inputTokens: 9 * times, outputTokens: 3 * times, costUsd: 0.01 * times })
  })

  it('counts a broken-off answer that a second try made good', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await answering([() => choice({ finish_reason: 'error' }), () => choice({ message: { content: 'The axe fell.' } })])
    const asked = getCloudProvider('openrouter').generate(req)
    await vi.runAllTimersAsync()
    expect((await asked).usage).toMatchObject({ inputTokens: 18, outputTokens: 6, costUsd: 0.02 })
    vi.useRealTimers()
  })

  it('carries what it cost, when the provider said', async () => {
    await answering([() => choice({ finish_reason: 'content_filter' })])
    expect(chargeBehind(await failureOf('openrouter'))).toMatchObject({ inputTokens: 9, outputTokens: 3, costUsd: 0.01 })
  })
})

describe('a call that failed for another reason', () => {
  it.each<[string, CloudProvider, () => Response]>([
    ['OpenRouter: a key without permission', 'openrouter', () => reply({ error: { code: 403, message: 'Key not allowed' } }, 403)],
    ['OpenRouter: no room left for the answer', 'openrouter', () => choice({ finish_reason: 'length' })],
    ['OpenRouter: a request the host could not read', 'openrouter', () => reply({ error: { code: 400, message: 'Provider returned error', metadata: { raw: 'max_tokens is too large' } } }, 400)],
    ['Gemini: no room left for the answer', 'gemini', () => reply({ candidates: [{ finishReason: 'MAX_TOKENS' }] })],
    ['Claude Code: signed out', 'claudeCode', () => reply({ error: 'Not logged in' }, 502)],
    ['Codex: signed out', 'codex', () => reply({ error: 'Not logged in' }, 502)],
  ])('%s', async (_name, provider, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await answering([answer])
    const err = await failureOf(provider)
    expect(err).toBeInstanceOf(Error)
    expect(refusalBehind(err)).toBeNull()
  })
})

describe('an answer that stops at the limit', () => {
  it.each<[string, CloudProvider, () => Response]>([
    ['OpenRouter', 'openrouter', () => choice({ finish_reason: 'length', message: { content: 'The axe rose and' } })],
    ['Gemini', 'gemini', () => reply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'The axe rose and' }] } }] })],
    ['Claude Code', 'claudeCode', () => reply({ text: 'The axe rose and', cutShort: true })],
    ['OpenRouter, an ending of its own', 'openrouter', () => choice({ finish_reason: 'max_output_reached', message: { content: 'The axe rose and' } })],
    ['OpenRouter, back in its thoughts', 'openrouter', () => choice({ finish_reason: 'length', message: { content: 'The axe rose and <think>Now the' } })],
    ['Gemini, for another reason', 'gemini', () => reply({ candidates: [{ finishReason: 'OTHER', content: { parts: [{ text: 'The axe rose and' }] } }] })],
  ])('%s: comes back marked', async (_name, provider, answer) => {
    await answering([answer])
    const res = await getCloudProvider(provider, { geminiTier: 'paid' }).generate(req)
    expect(res).toMatchObject({ text: 'The axe rose and', cutShort: true })
  })

  it.each<[string, CloudProvider, () => Response]>([
    ['OpenRouter', 'openrouter', () => choice({ finish_reason: 'length' })],
    ['OpenRouter, still thinking', 'openrouter', () => choice({ finish_reason: 'length', message: { content: '<think>The axe rose, so' } })],
    // Its token count reads like a rate limit, which would be waited out.
    ['Gemini', 'gemini', () => reply({ candidates: [{ finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 14290 } })],
    ['Claude Code', 'claudeCode', () => reply({ error: "Claude's response exceeded the 32000 output token maximum." }, 502)],
  ])('%s: with nothing written, says it was the limit, once', async (_name, provider, answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sent = await answering([answer])
    expect(isCutShort(await failureOf(provider))).toBe(true)
    expect(sent).toHaveLength(1)
  })

  it('a local runner says so in either of two ways', () => {
    expect(stoppedAtLimit({ done_reason: 'length' })).toEqual({ cutShort: true })
    expect(stoppedAtLimit({ choices: [{ finish_reason: 'length' }] })).toEqual({ cutShort: true })
    expect(stoppedAtLimit({ choices: [{ finish_reason: 'stop' }] })).toEqual({})
  })
})

describe('OpenRouter', () => {
  it('takes an answer with no ending given as it is', async () => {
    await answering([() => choice({ finish_reason: null, message: { content: 'The axe fell.' } })])
    expect(await getCloudProvider('openrouter', { geminiTier: 'paid' }).generate(req)).not.toHaveProperty('cutShort')
  })

  it('stops, and says until when, if it is told to wait for long', async () => {
    const busy = () => new Response(JSON.stringify({ error: { code: 429, message: 'Slow down' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3600' } })
    await answering([busy])
    const err = await failureOf('openrouter')
    expect(err).toMatchObject({ isDailyQuotaExhaustion: true, quotaResetsAt: expect.any(String), message: expect.stringContaining('60 minutes') })
  })

  it('asks once more after a blank answer, which a model still warming up can give', async () => {
    const sent = await answering([() => choice({}), () => choice({ message: { content: 'The axe fell.' } })])
    const res = await getCloudProvider('openrouter', { geminiTier: 'paid' }).generate(req)
    expect(res.text).toBe('The axe fell.')
    expect(res.usage).toMatchObject({ inputTokens: 18, outputTokens: 6, costUsd: 0.02 })
    expect(sent).toHaveLength(2)
  })

  it('asks for no more than the model can write', async () => {
    const sent = await answering([() => choice({ message: { content: 'ok' } })], [{ id: req.model, maxCompletionTokens: 16_000 }])
    await getOpenRouterCatalogue({ force: true })
    await getCloudProvider('openrouter', { geminiTier: 'paid' }).generate(req)
    expect(sent[0].max_tokens).toBeLessThanOrEqual(16_000)
  })
})
