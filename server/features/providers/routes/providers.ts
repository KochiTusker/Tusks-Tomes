// CRUD endpoints for the encrypted provider keystore + a per-provider test
// endpoint that runs a trivial generation through the SDK to validate the
// key. Never returns the raw key in any response.

import express, { type Router } from 'express'
import {
  clearKey,
  loadKeys,
  setKey,
  summarize,
  type ProviderKey,
} from '../services/crypto/keyStore.js'
import {
  invalidateSlot,
  readAvailabilityCache,
  updateSlotAvailability,
} from '../services/availabilityCache.js'
import { probeGeminiKey } from './modelProbe.js'
import { isAddonLoaded } from '../../../addons/loader.js'
import { claudeCodeStatus } from './claudeCode.js'
import { codexModels, codexSlot, expireCodexModels } from '../services/codexModels.js'
import { claudeCodeSlot } from '../services/knownModels.js'
import { readCachedCatalogue } from '../services/openrouterCatalogue.js'
import { codexStatus } from './codex.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { isLoopbackSource } from '../../../platform/loopbackGate.js'
import { faultReply } from '../../../platform/diskFault.js'

// Each user-facing "provider" slot maps to one encrypted keystore slot.
// `geminiFree` is the user-visible label for what the keystore (and the
// legacy "auto" fallback path) calls `geminiFallback`; we keep the keystore
// name stable so existing encrypted bundles continue to decrypt cleanly.
type ProviderName = 'gemini' | 'geminiFree' | 'openrouter'

const PROVIDER_TO_KEY: Record<ProviderName, ProviderKey> = {
  gemini: 'gemini',
  geminiFree: 'geminiFallback',
  openrouter: 'openrouter',
}

function isProviderName(value: unknown): value is ProviderName {
  return (
    value === 'gemini' ||
    value === 'geminiFree' ||
    value === 'openrouter'
  )
}

/** Per-provider key-test timeout. The Test buttons in Settings used to hang
 *  indefinitely on slow networks because the SDK calls had no timeout —
 *  users saw a frozen UI with no feedback. 10s covers normal network
 *  variance and is short enough that "did I lose connectivity?" becomes
 *  the obvious diagnosis instead of "is the app broken?". */
const KEY_TEST_TIMEOUT_MS = 10_000

/** Wrap an SDK call with an AbortController so a network hang surfaces as
 *  an actionable "API test timed out" error instead of a frozen UI. The
 *  SDKs accept the signal directly; native fetch (Gemini) does too. */
async function withTimeout<T>(
  ms: number,
  label: string,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await fn(ctrl.signal)
  } catch (err) {
    if (ctrl.signal.aborted) {
      throw new Error(
        `${label} timed out after ${ms / 1000}s. Check your internet connection or whether the API endpoint is reachable from this network. Original: ${(err as Error).message}`,
      )
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function testGemini(apiKey: string): Promise<void> {
  return withTimeout(KEY_TEST_TIMEOUT_MS, 'Gemini key test', async (signal) => {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
        apiKey
      )}&pageSize=1`,
      { signal },
    )
    if (!res.ok) {
      // Google answers a mistyped key with 400, and one it has blocked with 403.
      throw new Error(
        res.status >= 400 && res.status < 404
          ? `Google rejected the key (${res.status}). Check it was copied whole, and that it is a Gemini API key.`
          : `Google couldn't check the key (HTTP ${res.status}). Try again in a minute.`,
      )
    }
  })
}

/**
 * Validate an OpenRouter key against /api/v1/key.
 *
 * That endpoint is cheaper than listing models and returns the two facts we
 * actually need: whether the key works, and `is_free_tier` — which decides
 * whether free-variant models are capped at 50 or 1000 requests per day. The
 * `rate_limit` object in the same payload is deprecated upstream; ignore it.
 */
export async function testOpenRouter(apiKey: string): Promise<OpenRouterKeyStatus> {
  return withTimeout(KEY_TEST_TIMEOUT_MS, 'OpenRouter key test', async (signal) => {
    const res = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal,
    })
    if (!res.ok) {
      throw new Error(
        res.status === 401
          ? 'OpenRouter rejected the key (401). Check it was copied whole, including the sk-or- prefix.'
          : `OpenRouter key check failed: HTTP ${res.status}`,
      )
    }
    const body = (await res.json()) as { data?: Record<string, unknown> }
    const d = body?.data ?? {}
    return {
      isFreeTier: d.is_free_tier === true,
      limitRemaining: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
      usage: typeof d.usage === 'number' ? d.usage : null,
    }
  })
}

/** What /api/v1/key tells us about a key, beyond "it works". */
export type OpenRouterKeyStatus = {
  /** True when the account has never purchased credits. Free-variant models
   *  are then capped at 50 requests/day rather than 1000. */
  isFreeTier: boolean
  /** Credits left on the key, or null when the key has no cap. */
  limitRemaining: number | null
  usage: number | null
}

export function providersRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/providers GET', async (_req, res) => {
    const summary = await summarize()
    // Claude Code has no encrypted key slot — auth is the user's own
    // CLI. Surface it as "configured" through the SAME summary the
    // selection UI gates on, so it appears in the provider picker with
    // zero changes to ActiveProviderCard / HybridRoutingEditor. Gate on
    // the add-on being loaded AND the CLI being present; a logged-out CLI
    // still surfaces (the run-time error then guides `claude login`).
    // `signedIn` names the ones with a login, which go before a key that bills
    // (connectionInUse). A version check that could not run says nothing about
    // the login, so it never hands the work to such a key.
    const configured: string[] = [...summary.configured]
    const signedIn: string[] = []
    const add = (slot: string, status: { installed: boolean; probeFailed?: string; authenticated: boolean }) => {
      const usable = status.authenticated && (status.installed || !!status.probeFailed)
      if (status.installed || usable) configured.push(slot)
      if (usable) signedIn.push(slot)
    }
    if (isAddonLoaded('claude-code-addon')) {
      try {
        add('claudeCode', await claudeCodeStatus())
      } catch (err) {
        console.warn('[api/providers GET] claude-code status check failed:', err)
      }
    }
    // Codex mirrors the Claude Code virtual slot: same gating shape,
    // separate add-on, separate CLI. Independent try/catch so one CLI
    // probe failing can't hide the other provider.
    if (isAddonLoaded('codex-addon')) {
      try {
        add('codex', await codexStatus())
      } catch (err) {
        console.warn('[api/providers GET] codex status check failed:', err)
      }
    }
    res.json({ ...summary, configured, signedIn })
  }))

  router.put('/:name', async (req, res) => {
    const name = req.params.name
    if (!isProviderName(name)) {
      return res.status(400).json({ error: `Unknown provider: ${name}` })
    }
    const body = req.body as { key?: unknown }
    if (typeof body.key !== 'string' || !body.key.trim()) {
      return res.status(400).json({ error: 'Missing key in request body.' })
    }
    try {
      const slot = PROVIDER_TO_KEY[name]
      await setKey(slot, body.key.trim())
      // The cached availability data was probed against the old key;
      // it does not describe the new key. Drop it so the next read
      // forces a re-probe.
      await invalidateSlot(slot)
      res.json(await summarize())
    } catch (err) {
      console.error('[api/providers PUT] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  router.delete('/:name', async (req, res) => {
    const name = req.params.name
    if (!isProviderName(name)) {
      return res.status(400).json({ error: `Unknown provider: ${name}` })
    }
    try {
      const slot = PROVIDER_TO_KEY[name]
      await clearKey(slot)
      await invalidateSlot(slot)
      res.json(await summarize())
    } catch (err) {
      console.error('[api/providers DELETE] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  // Tries the key in the request, or the stored one when none is given. A key
  // sent here is not saved.
  router.post('/:name/test', async (req, res) => {
    const name = req.params.name
    if (!isProviderName(name)) {
      return res.status(400).json({ error: `Unknown provider: ${name}` })
    }
    try {
      const given = (req.body as { key?: unknown } | undefined)?.key
      const apiKey = (typeof given === 'string' && given.trim()) || (await loadKeys())[PROVIDER_TO_KEY[name]]
      if (!apiKey) {
        return res.status(400).json({ ok: false, error: `${name} not configured` })
      }
      // Dispatch explicitly. This used to end in a bare `else` that sent
      // anything unrecognised to OpenAI, which would have quietly validated an
      // OpenRouter key against the wrong vendor and reported a confusing 401.
      if (name === 'gemini' || name === 'geminiFree') {
        await testGemini(apiKey)
      } else if (name === 'openrouter') {
        const status = await testOpenRouter(apiKey)
        return res.json({ ok: true, openrouter: status })
      } else {
        return res.status(400).json({ ok: false, error: `Unknown provider: ${String(name)}` })
      }
      res.json({ ok: true })
    } catch (err) {
      const message = (err as Error).message || String(err)
      // `rejected`: the service said the key is wrong. Anything else (offline, a
      // key locked to web pages) says nothing about whether it was typed right.
      res.status(200).json({ ok: false, error: message, rejected: /\((?:HTTP )?40[01]\)/.test(message) })
    }
  })

  // Deep probe — fetches the key's advertised model list AND actively calls
  // each curated candidate model with a 1-token request to confirm
  // accessibility. Result persists to model-availability.json keyed by
  // slot; the picker UI reads it via GET /availability. Only the Gemini
  // slots (Paid, Free) are probed.
  router.post('/:name/probe', async (req, res) => {
    const name = req.params.name
    if (!isProviderName(name)) {
      return res.status(400).json({ error: `Unknown provider: ${name}` })
    }
    try {
      const bundle = await loadKeys()
      const slot = PROVIDER_TO_KEY[name]
      const apiKey = bundle[slot]
      if (!apiKey) {
        return res.status(400).json({ ok: false, error: `${name} not configured` })
      }
      if (name !== 'gemini' && name !== 'geminiFree') {
        // Probing exists to find out which models a key can actually reach.
        // OpenRouter publishes that catalogue openly and key-lessly, so the
        // picker reads it directly and there is nothing here to probe.
        return res.status(400).json({
          error: 'Model probing applies to Gemini only. OpenRouter publishes its catalogue openly, so the model picker reads it directly.',
        })
      }
      const result = await probeGeminiKey(apiKey)
      await updateSlotAvailability(slot, result)
      res.json({ ok: true, availability: result })
    } catch (err) {
      const message = (err as Error).message || String(err)
      console.error('[api/providers POST /:name/probe] failed:', err)
      res.status(200).json({ ok: false, error: message })
    }
  })

  // Read the cached availability for every probed slot. Returns an object
  // keyed by ProviderKey ('gemini' / 'geminiFallback' / ...) with each
  // entry being the SlotAvailability shape. Slots that have never been
  // probed are absent. `claudeCode` is always present: a virtual slot whose
  // advertised list is derived from the cached OpenRouter catalogue, so the
  // Claude Code picker tracks new Claude releases the way OpenRouter does.
  // `codex` is the same, from Codex's own list, when Codex is there to ask.
  router.get('/availability', asyncRoute('api/providers GET /availability', async (req, res) => {
    // Re-check asks Codex again. It starts a program, so only this computer may.
    // Another website in the same browser must not be able to start Codex.
    const own = isLoopbackSource(req.socket.remoteAddress ?? undefined) && req.get('sec-fetch-site') !== 'cross-site'
    if (req.query.recheck === 'codex' && own) expireCodexModels()
    const [cache, catalogue, codex] = await Promise.all([
      readAvailabilityCache(),
      readCachedCatalogue().catch(() => null),
      codexModels(),
    ])
    res.json({ ...cache, claudeCode: claudeCodeSlot(catalogue), ...codexSlot(codex) })
  }))

  return router
}
