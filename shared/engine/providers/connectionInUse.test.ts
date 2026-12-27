import { describe, expect, it } from 'vitest'
import { connectionInUse } from './cloudKeys.js'
import type { ProvidersSummary } from './providerSettings.js'

const here = (configured: ProvidersSummary['configured'], signedIn: ProvidersSummary['signedIn'] = []): ProvidersSummary => ({
  configured,
  signedIn,
  hasFallback: { gemini: false },
})
const used = (...args: Parameters<typeof connectionInUse>) => {
  const inUse = connectionInUse(...args)
  return inUse && `${inUse.option.id}${inUse.connected ? '' : ', not connected'}`
}
const none = { lastSelectedProvider: null }

describe('connectionInUse', () => {
  it.each([
    [here(['gemini', 'claudeCode'], ['claudeCode']), 'claude-code'],
    [here(['gemini', 'geminiFallback', 'openrouter', 'claudeCode', 'codex'], ['codex']), 'codex'],
    [here(['openrouter', 'claudeCode', 'codex'], ['claudeCode', 'codex']), 'claude-code'],
    // There, but nobody has signed in: a key goes first, as it can write.
    [here(['gemini', 'claudeCode']), 'gemini-paid'],
    // On a Mac the login can be out of sight, so the tool alone still counts.
    [here(['claudeCode']), 'claude-code'],
    [here(['gemini', 'geminiFallback']), 'gemini-paid'],
    [here([]), null],
    [null, null],
  ])('with nothing chosen, a plan that is signed in goes before any key (%#)', (summary, expected) => {
    expect(used(summary, none)).toBe(expected)
  })

  it('keeps what was chosen, whatever else is connected', () => {
    const all = here(['gemini', 'geminiFallback', 'openrouter', 'claudeCode', 'codex'], ['claudeCode', 'codex'])
    expect(used(all, { lastSelectedProvider: 'gemini', geminiTier: 'paid' })).toBe('gemini-paid')
    expect(used(all, { lastSelectedProvider: 'gemini', geminiTier: 'auto' })).toBe('gemini-paid')
    expect(used(all, { lastSelectedProvider: 'gemini', geminiTier: 'free' })).toBe('gemini-free')
    expect(used(all, { lastSelectedProvider: 'openrouter' })).toBe('openrouter')
    expect(used(all, { lastSelectedProvider: 'codex' })).toBe('codex')
  })

  it('never swaps a choice that cost nothing for a key that bills', () => {
    expect(used(here(['gemini']), { lastSelectedProvider: 'claudeCode' })).toBe('claude-code, not connected')
    expect(used(here(['gemini']), { lastSelectedProvider: 'gemini', geminiTier: 'free' })).toBe('gemini-free, not connected')
  })

  it('goes on with what is there when the chosen key has gone', () => {
    const paid = { lastSelectedProvider: 'gemini', geminiTier: 'paid' } as const
    expect(used(here(['openrouter']), paid)).toBe('openrouter')
    expect(used(here(['openrouter', 'claudeCode'], ['claudeCode']), paid)).toBe('claude-code')
    expect(used(here(['geminiFallback', 'claudeCode'], ['claudeCode']), paid)).toBe('gemini-free')
  })
})
