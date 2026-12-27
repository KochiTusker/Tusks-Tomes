// @vitest-environment node
// Runs that each have their own context, on plain Node where there is no
// localStorage, window or server to fetch from: the shape a server host needs
// (decision 0009, steps 1a and 1b). Nothing one run is given or remembers may
// reach another, and the page's own context is untouched.
import { AsyncLocalStorage } from 'node:async_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getGlossary } from '@shared/engine/corrections/glossary'
import { getClaudeFailsafeEnabled, getFailsafeTarget } from '@shared/engine/guardrails/claudeFailsafe'
import { getGuardrails } from '@shared/engine/guardrails/guardrails'
import { getAliasIndex } from '@shared/engine/lore/aliasIndexClient'
import { ensureProvidersInitialized, getCloudProvider, refreshProviders } from '@shared/engine/providers/providers/index'
import { getProviderSettings, isLocalProvider } from '@shared/engine/providers/providers/settings'
import {
  assertWithinRunCap,
  getRunSpend,
  priceCall,
  recordSpend,
  RunSpendCapError,
  setSpendRates,
  startRunSpend,
} from '@shared/engine/providers/spendMeter'
import { announce, createRunContext, currentRunContext, perRun, runLog, setRunContextResolver, type RunContext } from '@shared/engine/platform/runContext'
import { DEFAULT_RUN_SETTINGS, putInForce, settingsInForce } from '@shared/engine/platform/settingsInForce'

type Call = { path: string; body: any }
type Run = { ctx: RunContext; data: Map<string, string>; calls: Call[]; events: unknown[][]; log: unknown[][] }

/** A run with everything in memory. `routes` answers its /api calls. */
function makeRun(seed: Record<string, string> = {}, routes: Record<string, unknown> = {}): Run {
  const data = new Map(Object.entries(seed))
  const calls: Call[] = []
  const events: unknown[][] = []
  const log: unknown[][] = []
  const ctx = createRunContext({
    store: {
      get: <T,>(key: string, fallback: T): T => {
        const raw = data.get(key)
        return raw === undefined ? fallback : (JSON.parse(raw) as T)
      },
      set: (key, value) => void data.set(key, JSON.stringify(value)),
      getRaw: (key) => data.get(key) ?? null,
      setRaw: (key, value) => void data.set(key, value),
    },
    fetch: async (input, init) => {
      const path = String(input)
      calls.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
      // Let the other run in between, as a real request would.
      await new Promise((r) => setTimeout(r, 1))
      return path in routes ? Response.json(routes[path]) : new Response('', { status: 404 })
    },
    announce: (...args) => void events.push(args),
    diagnostics: { log: (...args) => void log.push(args), keepBlockedChunks: () => false },
  })
  return { ctx, data, calls, events, log }
}

// How a server scopes a run: everything a run starts, however it awaits,
// sees that run. A call outside any run fails loudly.
const scope = new AsyncLocalStorage<RunContext>()
const within = <T,>(run: Run, fn: () => T): T => scope.run(run.ctx, fn)
function hostRuns(): void {
  setRunContextResolver(() => {
    const ctx = scope.getStore()
    if (!ctx) throw new Error('outside any run')
    return ctx
  })
}

afterEach(() => {
  setRunContextResolver(null)
  vi.unstubAllGlobals()
})

describe('per-run context', () => {
  it('has no browser to fall back on here', () => {
    const g = globalThis as { localStorage?: unknown; window?: unknown }
    expect([typeof g.localStorage, typeof g.window]).toEqual(['undefined', 'undefined'])
  })

  it('reads each run its own provider settings, guardrails and failsafe choice', () => {
    hostRuns()
    const a = makeRun({
      provider_settings: JSON.stringify({ providerId: 'ollama', proModel: 'qwen3:32b', flashModel: 'qwen3:8b' }),
      guardrails_settings: JSON.stringify({ harassment: true }),
      claude_failsafe_enabled: 'true',
      claude_failsafe_model: 'z-ai/glm-4.7',
    })
    const b = makeRun()
    const read = () => [
      isLocalProvider(),
      getProviderSettings().providerId,
      getGuardrails().harassment,
      getClaudeFailsafeEnabled(),
      getFailsafeTarget().provider,
    ]
    expect(within(a, read)).toEqual([true, 'ollama', true, true, 'openrouter'])
    expect(within(b, read)).toEqual([false, 'gemini', false, false, 'gemini'])
  })

  it('keeps each run its own spend record, spending limit and rates', () => {
    hostRuns()
    const a = makeRun()
    const b = makeRun()
    within(a, () => {
      startRunSpend(1)
      putInForce({ runSpendCapUsd: 0.5 })
      recordSpend('openrouter', 'z-ai/glm-5.2', { inputTokens: 10, outputTokens: 10, costUsd: 0.6 })
    })
    within(b, () => startRunSpend(null))

    expect(() => within(a, () => assertWithinRunCap('openrouter'))).toThrow(RunSpendCapError)
    expect(() => within(b, () => assertWithinRunCap('openrouter'))).not.toThrow()
    expect(within(a, () => getRunSpend()?.lines.map((l) => l.dollars))).toEqual([0.6])
    expect(within(b, () => getRunSpend()?.lines)).toEqual([])
    expect(JSON.parse(a.data.get('run_spend')!).current.lines).toHaveLength(1)

    const price = () => priceCall('openrouter', 'vendor/model', { inputTokens: 1_000_000, outputTokens: 0 }).dollars
    const before = within(b, price)
    within(a, () => setSpendRates({ openrouter: () => ({ input: 123, output: 0 }), gemini: () => null }))
    expect(within(a, price)).toBe(123)
    expect(within(b, price)).toBe(before)
  })

  it('keeps the settings in force on the run that read them', () => {
    hostRuns()
    const a = makeRun()
    const b = makeRun()
    const on = { reuseChunkReplies: true, loreCards: true, sessionLedger: true, carryLedger: true, parallelPrep: true }
    within(a, () => putInForce(on))
    expect(within(a, settingsInForce)).toEqual({ ...DEFAULT_RUN_SETTINGS, ...on })
    expect(within(b, settingsInForce)).toEqual(DEFAULT_RUN_SETTINGS)
  })

  it('gives two runs at once their own keys, providers, lore and requests', async () => {
    hostRuns()
    // Any call that misses the run's port lands here instead of the network.
    const stray = vi.fn(async () => new Response('', { status: 500 }))
    vi.stubGlobal('fetch', stray)
    const routes = (name: string, keys: object) => ({
      '/api/provider-keys': keys,
      '/api/lore/index': { status: 'ok', index: { name } },
      '/api/glossary': { version: 1, safeReplacements: [{ name }] },
      '/api/claude-code/generate': { text: `reply for ${name}` },
    })
    const a = makeRun({}, routes('a', {}))
    const b = makeRun({}, routes('b', {}))
    const run = async (system: boolean) => {
      putInForce({ claudeCodeCacheLore: system })
      await ensureProvidersInitialized()
      const provider = getCloudProvider('claudeCode')
      const index = await getAliasIndex()
      const glossary = await getGlossary()
      const res = await provider.generate(
        { systemPrompt: 'SYS', cacheablePrefix: 'LORE', userPrompt: 'CHUNK', model: 'sonnet', maxOutputTokens: 1000 },
        {},
      )
      return { provider, index, glossary, text: res.text, calls: getRunSpend()?.lines[0].calls }
    }
    const [ra, rb] = await Promise.all([within(a, () => run(true)), within(b, () => run(false))])

    expect(ra.provider).not.toBe(rb.provider)
    expect([ra.index, rb.index]).toEqual([{ name: 'a' }, { name: 'b' }])
    expect([ra.glossary.safeReplacements, rb.glossary.safeReplacements]).toEqual([[{ name: 'a' }], [{ name: 'b' }]])
    expect([ra.text, rb.text]).toEqual(['reply for a', 'reply for b'])
    expect([ra.calls, rb.calls]).toEqual([1, 1])
    const sent = (r: Run) => r.calls.find((c) => c.path === '/api/claude-code/generate')!.body
    expect('system' in sent(a)).toBe(true)
    expect('system' in sent(b)).toBe(false)
    // The same reads again come from the run's own copy.
    const asked = a.calls.length
    await within(a, async () => [await getAliasIndex(), await getGlossary(), await ensureProvidersInitialized()])
    expect(a.calls).toHaveLength(asked)
    expect(stray).not.toHaveBeenCalled()
  })

  it('sends events and log lines to the run that raised them', async () => {
    hostRuns()
    const a = makeRun({}, { '/api/provider-keys': {} })
    const b = makeRun()
    await within(a, refreshProviders)
    within(b, () => {
      announce('test:event', { n: 1 })
      runLog('chunk', { n: 2 })
    })
    expect(a.events).toEqual([['sbts:providers-changed', { changedKeys: [] }]])
    expect(a.log).toEqual([['refresh', { event: 'rebuild_singletons', haveGemini: false, haveGeminiFallback: false }]])
    expect(b.events).toEqual([['test:event', { n: 1 }]])
    expect(b.log).toEqual([['chunk', { n: 2 }]])
  })

  it('starts a perRun value afresh for each run, once', () => {
    hostRuns()
    const init = vi.fn(() => ({ n: 0 }))
    const value = perRun(init)
    const a = makeRun()
    const b = makeRun()
    within(a, () => void (value.get().n = 1))
    expect(within(b, () => value.get().n)).toBe(0)
    expect(within(a, () => value.get().n)).toBe(1)
    expect(init).toHaveBeenCalledTimes(2)
  })

  it('goes back to the page context when a host lets go', () => {
    const page = currentRunContext()
    hostRuns()
    expect(() => currentRunContext()).toThrow('outside any run')
    setRunContextResolver(null)
    expect(currentRunContext()).toBe(page)
  })
})
