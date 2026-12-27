// Routing config. `lastSelectedProvider` + `geminiTier` are the session-wide
// defaults. `perPhase` overrides any individual phase — each entry can carry
// its own (provider, tier, model) tuple so users can mix Claude phase 1 with
// Gemini phase 3 etc. Cross-provider hybrid is independent of the local-llm
// add-on: it ships with the core install.
//
// PUT validates strictly: invalid lastSelectedProvider / geminiTier / unknown
// schema version → HTTP 400 with structured error (so the client toast can
// say exactly which field was wrong). Unknown modelId → HTTP 200 with a
// `warnings` array (the user may be probing an unreleased model, but they
// need to know the pipeline will fail at the LLM call if it's a typo).
// Reads use sanitize() defensively to tolerate older on-disk shapes.

import express, { type Router } from 'express'
import { routingFile } from '../../../platform/appData.js'
import { createDocumentStore } from '../../../platform/documentStore.js'
import { slog } from '../../../platform/slog.js'
import { migrateRouting } from '../../retired-direct-api-providers/index.js'
import {
  acceptModel,
  loadAvailabilityCache,
  warningFor,
  type LegacyCloudProvider,
} from '../../providers/index.js'
import type { AvailabilityCache } from '../../providers/index.js'
import type { GeminiTier } from '../../../../shared/contracts/providers.js'
import type {
  PhaseRouteEntry as SharedPhaseRouteEntry,
  RoutingDocument as SharedRoutingDocument,
  RoutingValidationBody,
} from '../../../../shared/contracts/routing.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { faultReply } from '../../../platform/diskFault.js'

const CURRENT_VERSION = 3 as const
const ALLOWED_VERSIONS = [1, 2, 3] as const
const ALLOWED_PROVIDERS = [
  'gemini',
  'claude',
  'openai',
  'claudeCode',
  'codex',
  'openrouter',
] as const satisfies readonly LegacyCloudProvider[]
const ALLOWED_TIERS = ['paid', 'free', 'auto'] as const
const ALLOWED_TARGETS = ['cloud', 'local'] as const
const PHASE_KEYS = ['phase1', 'phase2', 'phase3', 'phase4', 'phase6'] as const

// Model recognition lives in server/features/providers/services/knownModels.ts, shared with
// profiles.ts. It consults the probe cache first and only falls back to a
// static list when no probe has run for the relevant key slot — so a model
// the probe verified against the user's own key never warns, however new it
// is, and a model the probe proved unreachable warns even if it happens to
// be on the static list.

type PhaseRouteEntry = SharedPhaseRouteEntry<LegacyCloudProvider>

export type RoutingDocument = SharedRoutingDocument<LegacyCloudProvider>

export const DEFAULT_ROUTING: RoutingDocument = {
  version: 3,
  lastSelectedProvider: null,
}

// Derived from ALLOWED_PROVIDERS, never restated. This was previously a
// hand-written disjunction that had fallen a provider behind the constant
// above, which rejected every OpenRouter route on save AND silently dropped
// the field on read, so the routing could not round-trip. A type predicate is
// exactly where that hides: `v is LegacyCloudProvider` is an assertion the compiler
// takes on trust, so no amount of typechecking notices the union outgrowing
// the body. One list, or the lists drift again.
function isCloudProvider(v: unknown): v is LegacyCloudProvider {
  return typeof v === 'string' && (ALLOWED_PROVIDERS as readonly string[]).includes(v)
}

function isGeminiTier(v: unknown): v is GeminiTier {
  return v === 'paid' || v === 'free' || v === 'auto'
}

function sanitizeEntry(raw: unknown): PhaseRouteEntry | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const entry = raw as Partial<PhaseRouteEntry> & Record<string, unknown>
  if (entry.target === 'local') {
    const modelId = typeof entry.modelId === 'string' ? entry.modelId : ''
    if (!modelId) return undefined
    const baseUrl = typeof entry.baseUrl === 'string' ? entry.baseUrl : undefined
    return { target: 'local', modelId, baseUrl }
  }
  if (entry.target === 'cloud') {
    const out: PhaseRouteEntry = { target: 'cloud' }
    if (isCloudProvider(entry.cloudProvider)) out.cloudProvider = entry.cloudProvider
    if (isGeminiTier(entry.geminiTier)) out.geminiTier = entry.geminiTier
    if (typeof entry.modelId === 'string' && entry.modelId.length > 0) {
      out.modelId = entry.modelId
    }
    return out
  }
  return undefined
}

function sanitize(input: unknown): RoutingDocument {
  const raw = (input ?? {}) as Partial<RoutingDocument> & Record<string, unknown>
  const last = raw.lastSelectedProvider
  const tier = raw.geminiTier
  const perPhaseRaw = (raw.perPhase ?? {}) as Record<string, unknown>
  const perPhase: NonNullable<RoutingDocument['perPhase']> = {}
  for (const k of PHASE_KEYS) {
    const entry = sanitizeEntry(perPhaseRaw[k])
    if (entry) perPhase[k] = entry
  }
  const wrapped = sanitizeEntry(raw.wrapped)
  return {
    version: raw.version === 3 ? 3 : raw.version === 2 ? 2 : 1,
    lastSelectedProvider: isCloudProvider(last) ? last : null,
    geminiTier: isGeminiTier(tier) ? tier : undefined,
    perPhase: Object.keys(perPhase).length > 0 ? perPhase : undefined,
    // One that names no provider would quietly be another AI than was chosen.
    wrapped: wrapped?.target === 'cloud' && !wrapped.cloudProvider ? undefined : wrapped,
  }
}

export type RoutingValidationError = RoutingValidationBody

type ValidateResult =
  | { ok: false; status: 400; body: RoutingValidationError }
  | { ok: true; warnings: string[] }

function fail(body: RoutingValidationError): ValidateResult {
  return { ok: false, status: 400, body }
}

/** Strict pre-write validation. Hard failures (invalid enum values,
 *  newer-than-server schema version, malformed perPhase shape) return
 *  400. Soft failures (a modelId the probe cache can't vouch for) return as
 *  warnings on a 200. Reads stay lenient (sanitize) so older on-disk shapes
 *  still load — only the writer enforces the new contract.
 *
 *  `cache` is the probe availability cache, passed in rather than read here
 *  so one PUT validates every phase against a single read. */
function validateInput(input: unknown, cache: AvailabilityCache): ValidateResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail({
      error: 'Request body must be a JSON object',
      field: '_root',
      received: typeof input,
    })
  }
  const raw = input as Record<string, unknown>
  const warnings: string[] = []

  if (raw.version !== undefined) {
    const v = raw.version
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return fail({
        error: 'Invalid version: must be 1, 2, or 3',
        field: 'version',
        allowedValues: ALLOWED_VERSIONS,
        received: v,
      })
    }
    if (v > CURRENT_VERSION) {
      return fail({
        error: `Routing schema version ${v} is from a newer client than this server (current: ${CURRENT_VERSION}). Update the server: pull, then re-run npm run dev.`,
        field: 'version',
        allowedValues: ALLOWED_VERSIONS,
        received: v,
      })
    }
    if (v !== 1 && v !== 2 && v !== 3) {
      return fail({
        error: `Invalid version: must be 1, 2, or 3 (got ${v})`,
        field: 'version',
        allowedValues: ALLOWED_VERSIONS,
        received: v,
      })
    }
  }

  if (raw.lastSelectedProvider !== undefined && raw.lastSelectedProvider !== null) {
    if (!isCloudProvider(raw.lastSelectedProvider)) {
      return fail({
        error: `Invalid lastSelectedProvider: '${String(raw.lastSelectedProvider)}'. Allowed: ${ALLOWED_PROVIDERS.join(', ')} (or null to clear).`,
        field: 'lastSelectedProvider',
        allowedValues: [...ALLOWED_PROVIDERS, null],
        received: raw.lastSelectedProvider,
      })
    }
  }

  if (raw.geminiTier !== undefined && raw.geminiTier !== null) {
    if (!isGeminiTier(raw.geminiTier)) {
      return fail({
        error: `Invalid geminiTier: '${String(raw.geminiTier)}'. Allowed: paid, free, auto.`,
        field: 'geminiTier',
        allowedValues: ALLOWED_TIERS,
        received: raw.geminiTier,
      })
    }
  }

  if (raw.perPhase !== undefined && raw.perPhase !== null) {
    if (typeof raw.perPhase !== 'object' || Array.isArray(raw.perPhase)) {
      return fail({
        error: 'perPhase must be an object keyed by phase id (phase1, phase2, …)',
        field: 'perPhase',
        received: raw.perPhase,
      })
    }
  }

  const perPhaseRaw = (raw.perPhase ?? {}) as Record<string, unknown>
  const entries = [...PHASE_KEYS.map((k) => [`perPhase.${k}`, perPhaseRaw[k]] as const), ['wrapped', raw.wrapped] as const]
  for (const [field, entry] of entries) {
    if (entry === undefined || entry === null) continue
    if (typeof entry !== 'object' || Array.isArray(entry)) {
      return fail({
        error: `${field} must be an object`,
        field,
        received: entry,
      })
    }
    const e = entry as Record<string, unknown>
    if (e.target !== 'cloud' && e.target !== 'local') {
      return fail({
        error: `${field}.target must be 'cloud' or 'local' (got '${String(e.target)}')`,
        field: `${field}.target`,
        allowedValues: ALLOWED_TARGETS,
        received: e.target,
      })
    }
    if (e.target === 'cloud') {
      if (e.cloudProvider !== undefined && e.cloudProvider !== null && !isCloudProvider(e.cloudProvider)) {
        return fail({
          error: `Invalid ${field}.cloudProvider: '${String(e.cloudProvider)}'. Allowed: ${ALLOWED_PROVIDERS.join(', ')}.`,
          field: `${field}.cloudProvider`,
          allowedValues: ALLOWED_PROVIDERS,
          received: e.cloudProvider,
        })
      }
      if (field === 'wrapped' && !e.cloudProvider) {
        return fail({
          error: 'wrapped.cloudProvider is required: Campaign Wrapped names its own AI, or has none',
          field: 'wrapped.cloudProvider',
          allowedValues: ALLOWED_PROVIDERS,
        })
      }
      if (e.geminiTier !== undefined && e.geminiTier !== null && !isGeminiTier(e.geminiTier)) {
        return fail({
          error: `Invalid ${field}.geminiTier: '${String(e.geminiTier)}'. Allowed: paid, free, auto.`,
          field: `${field}.geminiTier`,
          allowedValues: ALLOWED_TIERS,
          received: e.geminiTier,
        })
      }
      if (typeof e.modelId === 'string' && e.modelId.length > 0) {
        // Resolve effective provider: explicit perPhase.cloudProvider
        // overrides; otherwise inherit lastSelectedProvider from the
        // top-level doc.
        const effectiveProvider: LegacyCloudProvider | null = isCloudProvider(e.cloudProvider)
          ? e.cloudProvider
          : isCloudProvider(raw.lastSelectedProvider)
            ? raw.lastSelectedProvider
            : null
        // Same inheritance for the tier — it decides which key slot's probe
        // result speaks for this phase.
        const effectiveTier: GeminiTier | undefined = isGeminiTier(e.geminiTier)
          ? e.geminiTier
          : isGeminiTier(raw.geminiTier)
            ? raw.geminiTier
            : undefined
        if (effectiveProvider) {
          const verdict = acceptModel(effectiveProvider, effectiveTier, e.modelId, cache)
          if (!verdict.ok) {
            warnings.push(
              warningFor(`${field}.modelId`, effectiveProvider, e.modelId, verdict),
            )
          }
        }
      }
    } else {
      // target === 'local'
      if (typeof e.modelId !== 'string' || e.modelId.length === 0) {
        return fail({
          error: `${field}.modelId is required when target is 'local'`,
          field: `${field}.modelId`,
          received: e.modelId,
        })
      }
    }
  }

  return { ok: true, warnings }
}

// Config written before the direct Anthropic and OpenAI keys were retired
// names providers that no longer exist. Rewrite it to the OpenRouter
// equivalent (same model, different key) BEFORE sanitize(), which would
// otherwise drop the unrecognised entries and silently reset those phases.
const store = createDocumentStore<RoutingDocument>({
  file: routingFile,
  savedAs: 'routing',
  seed: () => DEFAULT_ROUTING,
  sanitize,
  migrate: (existing) => {
    const { doc, notices } = migrateRouting(existing)
    return {
      doc,
      changed: notices.length > 0,
      onChanged: () =>
        slog('server', {
          event: 'routing_migrated_off_retired_providers',
          phases: notices.map((n) => `${n.phase}:${n.from}→openrouter`).join(','),
        }),
    }
  },
})

export function routingRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/routing GET', async (_req, res) => {
    const doc = await store.load()
    res.json(doc)
  }))

  router.put('/', async (req, res) => {
    try {
      const validated = validateInput(req.body, await loadAvailabilityCache())
      if (!validated.ok) {
        slog('routing', {
          event: 'putRouting_rejected',
          field: validated.body.field,
          received: validated.body.received,
        })
        res.status(validated.status).json(validated.body)
        return
      }
      const sanitized = sanitize(req.body)
      await store.save(sanitized)
      // Surface the routing change in the diagnostic stream — equivalent
      // events on the browser side fire from sessions.ts:buildSession,
      // but the disk write is what's load-bearing for the failover dance.
      slog('routing', {
        event: 'putRouting',
        lastSelectedProvider: sanitized.lastSelectedProvider,
        geminiTier: sanitized.geminiTier,
        perPhaseKeys: sanitized.perPhase ? Object.keys(sanitized.perPhase) : [],
        warnings: validated.warnings.length > 0 ? validated.warnings : undefined,
      })
      const response: RoutingDocument & { warnings?: string[] } = { ...sanitized }
      if (validated.warnings.length > 0) response.warnings = validated.warnings
      res.json(response)
    } catch (err) {
      console.error('[api/routing PUT] failed:', err)
      slog('routing', { event: 'putRouting_error', error: (err as Error).message })
      res.status(500).json(faultReply(err))
    }
  })

  return router
}
