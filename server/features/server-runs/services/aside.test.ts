// Which AI a request beside the runs goes to, and under what limit: with the
// user at the button, and by itself after a chronicle.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROFILES } from '../../providers/index.js'
import type { Payer } from '../../../../shared/wrapped/readingYes.js'
import { announce } from '../../../../shared/engine/platform/runContext.js'
import { MODEL_REPLACED_EVENT } from '../../../../shared/engine/platform/runEvents.js'
import { NotAgreed, NotReady, prepareAside, type HostParts } from './engineHost.js'

let configured: string[]
let chosen: string | null
/** The AI chosen for Campaign Wrapped alone. */
let wrapped: object | undefined
const written: string[] = []

const api = (async (url: string, init?: RequestInit) => {
  if (init?.method && init.method !== 'GET') written.push(url)
  if (url === '/api/provider-keys') return Response.json(configured.includes('gemini') ? { gemini: 'a key' } : {})
  if (url === '/api/providers') return Response.json({ configured })
  if (url === '/api/routing') return Response.json({ version: 1, geminiTier: 'paid', lastSelectedProvider: chosen, phases: {}, wrapped })
  if (url === '/api/profiles') return Response.json(DEFAULT_PROFILES)
  return Response.json({ error: 'not here' }, { status: 404 })
}) as unknown as typeof fetch

const prepare = (runSpendCapUsd: number, following?: { spentUsd: number; paidBy?: Payer[]; usd?: number }, store: Record<string, string> = {}) =>
  prepareAside({ api } as HostParts, { store, localAuth: null, settings: { runSpendCapUsd } }, 40_000, undefined, following && { spentUsd: following.spentUsd, yes: { paidBy: following.paidBy ?? ['gemini'], usd: following.usd ?? 10 } })

beforeEach(() => {
  configured = ['gemini', 'claudeCode']
  chosen = 'gemini'
  wrapped = undefined
  written.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('with an AI of its own for Campaign Wrapped', () => {
  const PLAN = { target: 'cloud', cloudProvider: 'claudeCode', modelId: 'opus' }

  it('goes to that one, at a press and by itself', async () => {
    wrapped = PLAN
    for (const following of [undefined, { spentUsd: 0, paidBy: [] }]) {
      expect((await prepare(0, following)).session?.phases.phase4).toMatchObject({ cloudProvider: 'claudeCode', model: 'opus' })
    }
    expect(written).toEqual([])
  })

  it('asks again before one that charges, when the yes was to a plan', async () => {
    chosen = 'claudeCode'
    expect((await prepare(0, { spentUsd: 0, paidBy: [] })).session?.provider).toBe('claudeCode')
    wrapped = { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-3.8-flash' }
    await expect(prepare(0, { spentUsd: 0, paidBy: [] })).rejects.toBeInstanceOf(NotAgreed)
  })

  it('goes to no other when that one is gone', async () => {
    wrapped = PLAN
    configured = ['gemini']
    for (const following of [undefined, { spentUsd: 0 }]) await expect(prepare(0, following)).rejects.toThrow(/Claude Code.*not set up/)
  })
})

describe('what follows a chronicle by itself', () => {
  it('goes to the AI chosen in Settings, and to no other when that one is gone', async () => {
    chosen = 'claudeCode'
    expect((await prepare(0, { spentUsd: 0 })).session?.provider).toBe('claudeCode')
    configured = ['gemini']
    await expect(prepare(0, { spentUsd: 0 })).rejects.toThrow(/Claude Code.*not set up/)
    // Nor at a button: a plan is never swapped for a key that bills.
    await expect(prepare(0)).rejects.toThrow(/Claude Code.*not set up/)
    expect(written).toEqual([])
  })

  it('has what its chronicle left of the limit in Settings, and nothing once that is spent', async () => {
    expect(await prepare(1, { spentUsd: 0.25 })).toMatchObject({ limitUsd: 0.75, limitInSettings: true })
    expect(await prepare(1)).toMatchObject({ limitUsd: 1, limitInSettings: true })
    const over = prepare(1, { spentUsd: 1 })
    await expect(over).rejects.toBeInstanceOf(NotReady)
    await expect(over).rejects.toThrow(/spending limit/)
  })

  it('tells which model answered when the chosen one is no longer offered', async () => {
    const aside = await prepare(0)
    expect(aside.replaced()).toBeNull()
    await aside.ask(async () => announce(MODEL_REPLACED_EVENT, { from: 'old-model', to: 'new-model' }))
    expect(aside.replaced()).toEqual({ from: 'old-model', to: 'new-model' })
  })

  it('says when the limit is one that Tomes chose, and has it whole', async () => {
    const [alone, after] = [await prepare(0), await prepare(0, { spentUsd: 5 })]
    expect(after).toMatchObject({ limitUsd: alone.limitUsd, limitInSettings: false })
    expect(alone.limitUsd).toBeGreaterThan(0)
  })

  it('is not held back by a spent limit where nothing is paid for by the token', async () => {
    chosen = 'claudeCode'
    expect((await prepare(1, { spentUsd: 3 })).limitUsd).toBeNull()
  })

  it('is not charged to a key the yes was not for, and needs no new yes for a plan', async () => {
    const yes = (...paidBy: Payer[]) => ({ spentUsd: 0, paidBy })
    await expect(prepare(0, yes())).rejects.toBeInstanceOf(NotAgreed)
    await expect(prepare(0, yes('openrouter'))).rejects.toBeInstanceOf(NotAgreed)
    expect((await prepare(0, yes('gemini'))).session?.provider).toBe('gemini')
    // With the user at the button, that is where the cost was.
    expect((await prepare(0)).session?.provider).toBe('gemini')
    chosen = 'claudeCode'
    expect((await prepare(0, yes())).session?.provider).toBe('claudeCode')
  })

  it('counts the key of the AI that does what Claude declines', async () => {
    chosen = 'claudeCode'
    const failsafe = { claude_failsafe_enabled: 'true' }
    await expect(prepare(0, { spentUsd: 0, paidBy: [] }, failsafe)).rejects.toBeInstanceOf(NotAgreed)
    for (const covers of ['gemini', 'gemini-repairs'] as const) expect((await prepare(0, { spentUsd: 0, paidBy: [covers] }, failsafe)).session?.provider).toBe('claudeCode')
    // Paying for what Claude declines is no yes to paying for all of it.
    chosen = 'gemini'
    await expect(prepare(0, { spentUsd: 0, paidBy: ['gemini-repairs'] }, failsafe)).rejects.toBeInstanceOf(NotAgreed)
    chosen = 'claudeCode'
    // Nobody is there to do it.
    configured = ['claudeCode']
    expect((await prepare(0, { spentUsd: 0, paidBy: [] }, failsafe)).session?.provider).toBe('claudeCode')
  })

  it('is asked about again when it got much dearer', async () => {
    await expect(prepare(0, { spentUsd: 0, usd: 0 })).rejects.toBeInstanceOf(NotAgreed)
  })
})
