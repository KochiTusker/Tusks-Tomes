// Which models Campaign Wrapped warns about, by the grades the steps already have.

import { expect, it } from 'vitest'
import type { OpenRouterModelInfo } from '@/features/providers'
import { suits } from './suits'

const model = (id: string, more: Partial<OpenRouterModelInfo> = {}) =>
  ({ id, name: id, contextLength: 200_000, maxCompletionTokens: 32_000, supportsStructuredOutputs: true, inputPerM: 1, outputPerM: 2, inputModalities: ['text'], outputModalities: ['text'], ...more }) as OpenRouterModelInfo
const LIST = [model('maker/unknown'), model('maker/no-lists', { supportsStructuredOutputs: false }), model('maker/small', { contextLength: 8_000 }), model('maker/free:free', { isFree: true }), model('moonshotai/kimi-k2.6'), model('moonshotai/kimi-k3'), model('x-ai/grok-4.20'), model('z-ai/glm-5.2')]

it('says nothing about one that did well', () => {
  expect(suits('z-ai/glm-5.2', LIST).trouble).toBeNull()
})

it.each([
  ['maker/unknown', /hasn’t been tested.*You pay for what it uses either way/],
  ['maker/free:free', /hasn’t been tested.*stop part way\.$/],
  ['maker/no-lists', /can’t do this/],
  ['maker/small', /can’t do this/],
  ['moonshotai/kimi-k2.6', /did badly/],
  ['maker/typed-wrong', /isn’t in OpenRouter’s list/],
])('warns about %s, and names tested ones that need no special settings', (id, said) => {
  expect(suits(id, LIST)).toMatchObject({ trouble: expect.stringMatching(said), better: ['z-ai/glm-5.2', 'x-ai/grok-4.20'] })
})

it('takes a routing ending for the model it belongs to', () => {
  expect(suits('z-ai/glm-5.2:nitro', LIST).trouble).toBeNull()
})

it('lists the tested ones first, and none that can’t do it', () => {
  const { offered } = suits('', LIST)
  expect(offered[0]).toBe('z-ai/glm-5.2')
  expect(offered).toContain('maker/unknown')
  expect(offered).not.toContain('maker/no-lists')
  expect(offered).not.toContain('maker/small')
})

it('says nothing while the list, or the model, is not known', () => {
  expect(suits('maker/unknown', [])).toEqual({ trouble: null, better: [], offered: [] })
  expect(suits('', LIST).trouble).toBeNull()
})
