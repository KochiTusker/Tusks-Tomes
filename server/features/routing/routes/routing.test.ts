import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Phase J — Strict validation contract for PUT /api/routing.
//
// These tests pin down the new behaviour (HTTP 400 + structured error on
// hard failures; HTTP 200 + warnings field on unknown modelId) and
// reproduce the original "silent sanitize" bugs documented in
// .diagnose/phase-i-bug-hunt.md. If a future refactor reintroduces the
// old "silently coerce-and-200" pattern, these tests fail.

let WORK: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'routing-test-'))
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return {
      ...actual,
      configDir: () => WORK,
      routingFile: () => path.join(WORK, 'routing.json'),
      // The validator consults the probe cache, so it must be redirected into
      // the temp dir too. Without this the suite reads whatever the developer
      // last probed on this machine and its results stop being reproducible.
      modelAvailabilityFile: () => path.join(WORK, 'model-availability.json'),
    }
  })
})

afterEach(async () => {
  vi.doUnmock('../appData.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function withRoutingServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const mod = await import('./routing.js')
  const app = express()
  app.use(express.json())
  app.use('/api/routing', mod.routingRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${addr.port}/api/routing`
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('routingRouter PUT — strict validation (Phase J)', () => {
  it("keeps Campaign Wrapped's own AI beside the steps, and refuses one that is none", async () => {
    await withRoutingServer(async (base) => {
      const put = (wrapped: unknown) =>
        fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 3, lastSelectedProvider: 'gemini', geminiTier: 'paid', wrapped }) })
      const own = { target: 'cloud', cloudProvider: 'claudeCode', modelId: 'opus' }
      expect((await put(own)).status).toBe(200)
      expect(((await (await fetch(base)).json()) as Record<string, unknown>).wrapped).toEqual(own)
      for (const bad of ['opus', { target: 'moon' }, { target: 'cloud', cloudProvider: 'somebody' }, { target: 'cloud', modelId: 'opus' }, { target: 'local' }]) {
        const res = await put(bad)
        expect([bad, res.status]).toEqual([bad, 400])
        expect(((await res.json()) as { field: string }).field).toMatch(/^wrapped/)
      }
      expect((await put(undefined)).status).toBe(200)
      expect(await (await fetch(base)).json()).not.toHaveProperty('wrapped')
    })
  })

  it('happy path: valid full doc round-trips with no warnings', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          geminiTier: 'paid',
          perPhase: {},
        }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.lastSelectedProvider).toBe('gemini')
      expect(body.geminiTier).toBe('paid')
      expect(body.warnings).toBeUndefined()
    })
  })

  // Bug #1 (Phase I): invalid lastSelectedProvider used to be silently nulled.
  it('returns 400 with structured error for invalid lastSelectedProvider', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'nonsense',
          geminiTier: 'paid',
          perPhase: {},
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.field).toBe('lastSelectedProvider')
      expect(body.received).toBe('nonsense')
      expect(body.allowedValues).toEqual([
        'gemini',
        'claude',
        'openai',
        'claudeCode',
        'codex',
        'openrouter',
        null,
      ])
      expect(String(body.error)).toContain("'nonsense'")
    })
  })

  it('accepts null lastSelectedProvider (clearing the field)', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: null,
          geminiTier: 'paid',
          perPhase: {},
        }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.lastSelectedProvider).toBeNull()
    })
  })

  // Bug #2 (Phase I): invalid geminiTier used to be silently set to undefined.
  it('returns 400 with structured error for invalid geminiTier', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          geminiTier: 'premium',
          perPhase: {},
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.field).toBe('geminiTier')
      expect(body.received).toBe('premium')
      expect(body.allowedValues).toEqual(['paid', 'free', 'auto'])
    })
  })

  // Bug #3 (Phase I): arbitrary modelId used to save with no signal that
  // the pipeline would fail at the LLM call.
  it('returns 200 with warnings for unknown modelId (per-phase override)', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          geminiTier: 'paid',
          perPhase: {
            phase1: {
              target: 'cloud',
              cloudProvider: 'gemini',
              geminiTier: 'paid',
              modelId: 'clearly-not-a-model',
            },
          },
        }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { warnings?: string[] }
      expect(body.warnings).toBeDefined()
      expect(body.warnings!.length).toBe(1)
      expect(body.warnings![0]).toContain('clearly-not-a-model')
      expect(body.warnings![0]).toContain('gemini')
    })
  })

  it('does not warn when modelId is a known Gemini model', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          geminiTier: 'paid',
          perPhase: {
            phase1: {
              target: 'cloud',
              cloudProvider: 'gemini',
              modelId: 'gemini-2.5-pro',
            },
          },
        }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { warnings?: string[] }
      expect(body.warnings).toBeUndefined()
    })
  })

  // Bug #4 (Phase I): unknown schema version used to silently downgrade to 1.
  it('returns 400 when version is newer than CURRENT_VERSION (server-too-old signal)', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 99,
          lastSelectedProvider: 'gemini',
          geminiTier: 'paid',
          perPhase: {},
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.field).toBe('version')
      expect(body.received).toBe(99)
      expect(String(body.error)).toMatch(/newer client/i)
    })
  })

  it('returns 400 for non-integer version like 1.5', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 1.5,
          lastSelectedProvider: 'gemini',
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.field).toBe('version')
    })
  })

  it('returns 400 when perPhase entry has invalid target', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          perPhase: {
            phase1: { target: 'remote', modelId: 'gemini-2.5-pro' },
          },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(String(body.field)).toBe('perPhase.phase1.target')
    })
  })

  it('returns 400 when local target is missing modelId', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          perPhase: {
            phase1: { target: 'local' },
          },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(String(body.field)).toBe('perPhase.phase1.modelId')
    })
  })

  it('returns 400 for non-object body', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(['not', 'an', 'object']),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.field).toBe('_root')
    })
  })

  it('GET still tolerates older on-disk shapes (no version field)', async () => {
    // Simulate a pre-version doc on disk (sanitize defaults version to 1).
    // Verifies that strict-PUT does not break round-trip reads of legacy state.
    await fs.writeFile(
      path.join(WORK, 'routing.json'),
      JSON.stringify({ lastSelectedProvider: 'gemini' }),
      'utf8',
    )
    await withRoutingServer(async (base) => {
      const res = await fetch(base)
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.version).toBe(1)
      expect(body.lastSelectedProvider).toBe('gemini')
    })
  })
})

// Regression: applying the Measured Hybrid preset emitted five spurious
// "not in the known-models list" warnings, because the ladder routes to the
// floating `-latest` aliases while this validator only knew pinned 2.x ids.
// The client validator has always accepted tier-named Gemini ids; the two
// disagreeing is the actual defect.
describe('routingRouter PUT — Gemini model-id recognition', () => {
  const put = (baseUrl: string, perPhase: Record<string, unknown>) =>
    fetch(baseUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 3, lastSelectedProvider: 'gemini', geminiTier: 'paid', perPhase }),
    })

  it('accepts the floating -latest aliases with no warnings', async () => {
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase1: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-flash-latest' },
        phase3: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-pro-latest' },
      })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.warnings ?? []).toEqual([])
    })
  })

  it('accepts an unpinned future Gemini id that names its tier', async () => {
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase1: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-9.9-flash' },
      })
      expect((await res.json()).warnings ?? []).toEqual([])
    })
  })

  it('still warns on a genuine typo that names no tier', async () => {
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase1: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemnii-2.5' },
      })
      const body = await res.json()
      expect(body.warnings?.length).toBeGreaterThan(0)
      expect(body.warnings[0]).toMatch(/known-models list/)
    })
  })
})

// The probe is the only component that finds out what a key can actually
// reach. These tests pin the precedence: probe evidence outranks the static
// list in BOTH directions.
describe('routingRouter PUT — probe cache outranks the static list', () => {
  /** Seed the availability cache the validator reads. */
  async function seedProbe(slot: string, probed: Array<Record<string, unknown>>, advertised: string[] = []) {
    await fs.writeFile(
      path.join(WORK, 'model-availability.json'),
      JSON.stringify({ [slot]: { fetchedAt: new Date().toISOString(), advertised, probed } }),
      'utf8',
    )
  }

  const put = (baseUrl: string, perPhase: Record<string, unknown>) =>
    fetch(baseUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 3, lastSelectedProvider: 'gemini', geminiTier: 'paid', perPhase }),
    })

  it('accepts a model the probe verified, however unfamiliar the name', async () => {
    // 'quasar-1' names no tier and is on no list. Only the probe vouches for
    // it — which is exactly the forward-compatibility guarantee.
    await seedProbe('gemini', [{ id: 'quasar-1', accessible: true, tier: 'other' }])
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase3: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'quasar-1' },
      })
      expect(res.status).toBe(200)
      expect((await res.json()).warnings ?? []).toEqual([])
    })
  })

  it('warns when the probe proved the model unreachable, even though the heuristic would pass it', async () => {
    // 'gemini-2.5-pro' names a tier, so the static heuristic accepts it and
    // the old validator stayed silent. The probe knows better.
    await seedProbe('gemini', [
      { id: 'gemini-2.5-pro', accessible: false, tier: 'pro', reason: 'Free tier quota: 0 (paid-only)' },
    ])
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase3: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-2.5-pro' },
      })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.warnings?.length).toBe(1)
      expect(body.warnings[0]).toContain('could not be reached')
      expect(body.warnings[0]).toContain('Free tier quota: 0')
    })
  })

  it("accepts a model on the provider's advertised list even if unprobed", async () => {
    await seedProbe('gemini', [{ id: 'gemini-2.5-flash', accessible: true, tier: 'flash' }], ['nebula-x'])
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase3: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'nebula-x' },
      })
      expect((await res.json()).warnings ?? []).toEqual([])
    })
  })

  it("falls back to the static list when the slot has no probe data", async () => {
    // Cache holds the free slot only; the phase routes to paid. Nothing
    // vouches either way, so the static heuristic decides — and a tier-named
    // id still passes, exactly as on a fresh install.
    await seedProbe('geminiFallback', [{ id: 'gemini-2.5-flash', accessible: true, tier: 'flash' }])
    await withRoutingServer(async (baseUrl) => {
      const res = await put(baseUrl, {
        phase3: { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-7-pro' },
      })
      expect((await res.json()).warnings ?? []).toEqual([])
    })
  })

  it("on tier 'auto', accessible on either key slot is enough", async () => {
    // The pipeline may dispatch to either key when the tier is auto, so a
    // model reachable on only one of them must not warn. Ordering matters:
    // the free slot is checked first and fails, and a naive implementation
    // would report inaccessible before ever reaching the paid slot.
    await fs.writeFile(
      path.join(WORK, 'model-availability.json'),
      JSON.stringify({
        geminiFallback: {
          fetchedAt: new Date().toISOString(),
          advertised: [],
          probed: [{ id: 'gemini-2.5-pro', accessible: false, reason: 'Free tier quota: 0 (paid-only)' }],
        },
        gemini: {
          fetchedAt: new Date().toISOString(),
          advertised: [],
          probed: [{ id: 'gemini-2.5-pro', accessible: true }],
        },
      }),
      'utf8',
    )
    await withRoutingServer(async (baseUrl) => {
      const res = await fetch(baseUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'gemini',
          geminiTier: 'auto',
          perPhase: {
            phase3: { target: 'cloud', cloudProvider: 'gemini', modelId: 'gemini-2.5-pro' },
          },
        }),
      })
      expect((await res.json()).warnings ?? []).toEqual([])
    })
  })
})

// A provider that the constant allows, the predicate rejects, and the error
// message never mentioned. The predicate is a type guard, so `v is
// CloudProvider` was an assertion TypeScript took on trust while the union
// grew past the body — the drift is invisible to the compiler and shows up
// only as a user being unable to save a routing the UI happily offered them.
describe('routingRouter — every allowed provider is actually accepted', () => {
  const PROVIDERS = ['gemini', 'claude', 'openai', 'claudeCode', 'codex', 'openrouter'] as const

  for (const provider of PROVIDERS) {
    it(`accepts '${provider}' as a per-phase cloudProvider and round-trips it`, async () => {
      await withRoutingServer(async (base) => {
        const res = await fetch(base, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            version: 3,
            lastSelectedProvider: provider,
            perPhase: { phase4: { target: 'cloud', cloudProvider: provider } },
          }),
        })
        expect(res.status).toBe(200)
        const body = (await res.json()) as Record<string, unknown>
        expect(body.lastSelectedProvider).toBe(provider)
        const perPhase = body.perPhase as Record<string, Record<string, unknown>>
        // The read path sanitises through the same predicate, so a provider
        // that saves but comes back stripped is still broken.
        expect(perPhase.phase4.cloudProvider).toBe(provider)
      })
    })
  }

  it('survives a GET after the write (the on-disk doc keeps the provider)', async () => {
    await withRoutingServer(async (base) => {
      await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          lastSelectedProvider: 'openrouter',
          perPhase: {
            phase4: { target: 'cloud', cloudProvider: 'openrouter', modelId: 'google/gemini-2.5-flash' },
            phase6: { target: 'cloud', cloudProvider: 'openrouter', modelId: 'google/gemini-2.5-flash' },
          },
        }),
      })
      const res = await fetch(base)
      expect(res.status).toBe(200)
      const body = (await res.json()) as Record<string, unknown>
      expect(body.lastSelectedProvider).toBe('openrouter')
      const perPhase = body.perPhase as Record<string, Record<string, unknown>>
      expect(perPhase.phase4.cloudProvider).toBe('openrouter')
      expect(perPhase.phase6.cloudProvider).toBe('openrouter')
    })
  })

  it('names the rejected value AND the real allowed set when a provider is bogus', async () => {
    await withRoutingServer(async (base) => {
      const res = await fetch(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version: 3,
          perPhase: { phase4: { target: 'cloud', cloudProvider: 'nope' } },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { error: string; allowedValues?: unknown }
      // The message used to be a hand-typed string listing a different set
      // from the one enforced — it advertised providers that no longer ship
      // and omitted one that did.
      expect(body.error).toContain('openrouter')
      expect(body.allowedValues).toEqual(expect.arrayContaining(['openrouter']))
    })
  })
})
