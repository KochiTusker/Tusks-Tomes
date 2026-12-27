import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MODEL_REPLACED_EVENT } from '../../platform/runEvents.js'
import * as runContext from '../../platform/runContext.js'
import * as spend from '../spendMeter.js'
import { getProvider, refreshProviders } from './index.js'
import type { GenerateOptions, GenerateRequest, LLMProvider, ProviderName } from './llm.js'
import { wrapWithContext } from './shared.js'

const answer = { text: 'Done.', usage: { inputTokens: 1, outputTokens: 1 } }
const row = (id: string) => ({
  id, name: id, inputPerM: 1, outputPerM: 1, contextLength: 100_000, maxCompletionTokens: null,
  supportsStructuredOutputs: true, isModerated: false, isFree: false, inputModalities: ['text'], outputModalities: ['text'],
})

const googleGone = (model: string) =>
  new Error(`Gemini API call failed.\nModel: ${model}\n{"error":{"code":404,"message":"This model models/${model} is no longer available to new users.","status":"NOT_FOUND"}}`)
const googleUnknown = (model: string) => new Error(`{"error":{"code":404,"message":"models/${model} is not found for API version v1beta"}}`)
const router = (status: number, message: string) =>
  wrapWithContext(Object.assign(new Error(`${status} ${message}`), { status }), 'Phase 1, part 2')

let listed: string[]
let announced: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  listed = ['openai/gpt-oss-120b', 'deepseek/deepseek-v4-pro', 'google/gemini-3.8-flash', 'google/gemini-3.1-pro-preview']
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    Response.json(String(url).includes('/openrouter/models') ? { ok: true, models: listed.map(row) } : { gemini: 'k', openrouter: 'k' })))
  await refreshProviders()
  announced = vi.spyOn(runContext, 'announce').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Ask `model`, which fails with `err` while any other answers. */
async function ask(name: ProviderName, model: string, err: Error, opts?: GenerateOptions, times = 1) {
  const provider = getProvider(name)
  const call = vi.spyOn(Object.getPrototypeOf(provider) as LLMProvider, 'generate')
    .mockImplementation(async (req: GenerateRequest) => { if (req.model === model) throw err; return answer })
  call.mockClear()
  const request: GenerateRequest = { systemPrompt: 's', userPrompt: 'u', model, maxOutputTokens: 10 }
  let failed: unknown
  for (let i = 0; i < times; i++) await provider.generate(request, opts).catch((e) => { failed = e })
  return { asked: call.mock.calls.map(([req]) => req.model), calls: call.mock.calls, failed }
}
const said = () => announced.mock.calls.filter(([event]: unknown[]) => event === MODEL_REPLACED_EVENT).map(([, detail]: unknown[]) => detail)

it.each([
  ['gemini-2.0-flash', 'gemini-3.8-flash'],
  ['gemini-2.5-pro', 'gemini-3.1-pro-preview'],
  ['gemini-2.0-flash-lite', 'gemini-3.5-flash-lite'],
])('Google: %s gives way to %s, and says so', async (model, instead) => {
  const { asked, failed } = await ask('gemini', model, googleGone(model))
  expect(asked).toEqual([model, instead])
  expect(failed).toBeUndefined()
  expect(said()).toEqual([{ from: model, to: instead }])
})

it('Google: when the default itself is gone, the newest of its size answers', async () => {
  vi.spyOn(getProvider('gemini'), 'listModels').mockResolvedValue([
    'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-4-hydrogen', 'gemini-4-flash-image', 'gemini-9-flash-lite',
  ])
  expect((await ask('gemini', 'gemini-3.8-flash', googleUnknown('gemini-3.8-flash'))).asked).toEqual(['gemini-3.8-flash', 'gemini-4-hydrogen'])
})

it.each([
  ['x-ai/grok-retired', 'deepseek/deepseek-v4-pro'],
  ['x-ai/grok-3-mini', 'openai/gpt-oss-120b'],
  ['google/gemini-2.0-flash-001', 'google/gemini-3.8-flash'],
  ['~google/gemini-pro-latest', 'google/gemini-3.1-pro-preview'],
])('OpenRouter: %s gives way to %s', async (model, instead) => {
  expect((await ask('openrouter', model, router(404, `No endpoints found for ${model}.`))).asked).toEqual([model, instead])
})

it('OpenRouter: a name it no longer knows counts too', async () => {
  expect((await ask('openrouter', 'x-ai/old', router(400, 'x-ai/old is not a valid model ID'))).asked).toHaveLength(2)
})

it('OpenRouter: a free model never gives way to one that costs money', async () => {
  const gone = router(404, 'No endpoints found.')
  expect((await ask('openrouter', 'x-ai/grok-retired:free', gone)).asked).toHaveLength(1)
  listed.push('openai/gpt-oss-120b:free')
  expect((await ask('openrouter', 'x-ai/grok-retired:free', gone)).asked).toEqual(['x-ai/grok-retired:free', 'openai/gpt-oss-120b:free'])
})

it.each<[string, ProviderName, string, Error]>([
  ['the privacy settings leave no host for it', 'openrouter', 'x-ai/grok-retired', router(404, 'No endpoints found matching your data policy.')],
  ['it is still on the list', 'openrouter', 'openai/gpt-oss-120b', router(404, 'No endpoints found.')],
  ['the call failed some other way', 'openrouter', 'x-ai/grok-retired', router(400, 'Bad request')],
  ['the prefix cache ran out', 'gemini', 'gemini-2.5-pro', new Error('{"error":{"code":404,"message":"cachedContents/ab is not found","status":"NOT_FOUND"}}')],
  ['the key is refused', 'gemini', 'gemini-2.5-pro', new Error('{"error":{"code":403,"message":"Permission denied"}}')],
])('keeps the chosen model when %s', async (_why, name, model, err) => {
  const { asked, failed } = await ask(name, model, err)
  expect(asked).toEqual([model])
  expect(failed).toBe(err)
  expect(said()).toEqual([])
})

it('keeps the chosen model when the list cannot be read', async () => {
  listed = []
  expect((await ask('openrouter', 'x-ai/grok-retired', router(404, 'No endpoints found.'))).asked).toHaveLength(1)
})

it('goes straight to the stand-in for the parts that follow, says it once, and prices what answered', async () => {
  const record = vi.spyOn(spend, 'recordSpend')
  const { asked, calls } = await ask('gemini', 'gemini-2.0-flash', googleGone('gemini-2.0-flash'), { cachedContentHandle: 'cachedContents/ab' }, 3)
  expect(asked).toEqual(['gemini-2.0-flash', 'gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.8-flash'])
  expect(said()).toHaveLength(1)
  expect(record.mock.calls.map(([, model]) => model)).toEqual(Array(3).fill('gemini-3.8-flash'))
  // The cache was made for the other model, so the whole request goes along.
  expect(calls[1][1]?.cachedContentHandle).toBeUndefined()
})
