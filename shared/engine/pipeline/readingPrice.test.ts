// Whose key pays when an AI reads a session, and about how much.
import { beforeEach, expect, it, vi } from 'vitest'
import type { CloudProvider } from '../providers/profiles.js'
import type { RunSession } from '../routing/sessions.js'

const have = vi.hoisted(() => ({ paidKey: true, repairedBy: null as string | null }))
vi.mock('../providers/providers/index.js', async (load) => ({ ...(await load<object>()), getCloudProvider: () => ({ hasKey: () => have.paidKey }) }))
vi.mock('../guardrails/claudeFailsafe.js', async (load) => ({ ...(await load<object>()), getClaudeFailsafeEnabled: () => have.repairedBy !== null }))
vi.mock('./restoreTarget.js', () => ({ resolveChosenRestoreTarget: () => ({ provider: have.repairedBy, model: 'm', label: 'l' }) }))
import { readingPrice, repairSaid } from './readingPrice.js'

const price = (cloudProvider: CloudProvider, more: { geminiTier?: 'free' | 'paid' | 'auto'; onlyPaid?: boolean } = {}) => {
  const phase4 = { phaseTarget: { target: 'cloud' }, cloudProvider, geminiTier: more.geminiTier, model: 'gemini-2.5-pro' }
  return readingPrice({ phases: { phase4 }, geminiPaidOnlyModels: more.onlyPaid ? ['gemini-2.5-pro'] : [] } as unknown as RunSession, null, {})
}
it('says whose key does what the AI declines or a free key cannot do', () => {
  expect(repairSaid('claudeCode')).toBe('')
  expect(repairSaid('codex')).toBe('')
  expect(repairSaid('gemini', 'free')).toContain('goes to your paid one')
  expect(repairSaid('gemini', 'paid')).toBe('')
  have.repairedBy = 'gemini'
  expect(repairSaid('claudeCode')).toBe('What Claude declines goes to your paid Gemini key, which you pay for by use.')
  have.repairedBy = 'openrouter'
  expect(repairSaid('claudeCode')).toContain('your OpenRouter key')
  have.repairedBy = 'gemini'
  have.paidKey = false
  expect(repairSaid('claudeCode')).toBe('')
  expect(repairSaid('gemini', 'free')).toBe('')
})

beforeEach(() => Object.assign(have, { paidKey: true, repairedBy: null }))

it('is nothing on a plan, unless what Claude declines goes to a paid key', () => {
  expect(price('claudeCode')).toEqual({ paidBy: [], usd: 0 })
  expect(price('codex')).toEqual({ paidBy: [], usd: 0 })
  have.repairedBy = 'openrouter'
  expect(price('claudeCode').paidBy).toEqual(['openrouter-repairs'])
  have.repairedBy = 'gemini'
  expect(price('claudeCode').paidBy).toEqual(['gemini-repairs'])
  have.paidKey = false
  expect(price('claudeCode').paidBy).toEqual([])
})

it('is nothing on a free Gemini key, but for what a paid one behind it does', () => {
  expect(price('gemini', { geminiTier: 'free' })).toEqual({ paidBy: ['gemini-repairs'], usd: 0 })
  const all = price('gemini', { geminiTier: 'free', onlyPaid: true })
  expect(all.paidBy).toEqual(['gemini'])
  expect(all.usd).toBeGreaterThan(0)
  expect(all).toEqual(price('gemini', { geminiTier: 'paid' }))
  have.paidKey = false
  expect(price('gemini', { geminiTier: 'free' })).toEqual({ paidBy: [], usd: 0 })
})
