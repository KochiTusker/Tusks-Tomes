// Settings → Transcription: which engine reads uploaded audio.
//
// The OpenRouter engine is for a computer without a working NVIDIA card,
// where faster-whisper falls back to the processor and a session can take
// hours. It never turns itself on: the user picks it here, and only after
// this route has said what it costs and that their key can pay for it.
//
// The status answer gathers the two things that choice depends on:
//   - the key: present, accepted by OpenRouter, and backed by credit (a free
//     tier key cannot buy Whisper)
//   - the models: every speech model OpenRouter lists, and what each
//     provider charges per audio hour today (providers/openrouterSpeech.ts)

import express, { type RequestHandler, type Router } from 'express'
import path from 'node:path'
import { configDir } from '../../../platform/appData.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { createDocumentStore, rejectNonObjectBody } from '../../../platform/documentStore.js'
import { isLoopbackSource, loopbackOnly } from '../../../platform/loopbackGate.js'
import { loadKeys, speechModels } from '../../providers/index.js'
import { cloudGpuBucket } from '../services/whisper/invokeCloudGpu.js'
import {
  CLOUD_CONCURRENCY_MAX,
  CLOUD_CONCURRENCY_MIN,
  DEFAULT_TRANSCRIPTION_ENGINE,
  type CloudKeyState,
  type TranscriptionEngineConfig,
  type TranscriptionEngineStatus,
} from '../../../../shared/contracts/transcriptionEngine.js'

export const OPENROUTER_API = 'https://openrouter.ai/api/v1'

export function transcriptionEngineFile(): string {
  return path.join(configDir(), 'transcription-engine.json')
}

export function sanitizeEngineConfig(input: unknown): TranscriptionEngineConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const concurrency = Math.round(Number(raw.cloudConcurrency))
  return {
    version: 1,
    engine: raw.engine === 'openrouter' ? 'openrouter' : 'local',
    cutSilence: raw.cutSilence === true,
    cloudConcurrency: Number.isFinite(concurrency)
      ? Math.min(CLOUD_CONCURRENCY_MAX, Math.max(CLOUD_CONCURRENCY_MIN, concurrency))
      : DEFAULT_TRANSCRIPTION_ENGINE.cloudConcurrency,
    // A model id is `vendor/name`, optionally with a `:variant`. Anything
    // else falls back to the tested default rather than reaching the URL.
    cloudModel:
      typeof raw.cloudModel === 'string' && /^[a-z0-9-]+\/[a-z0-9._-]+(:[a-z0-9-]+)?$/i.test(raw.cloudModel)
        ? raw.cloudModel
        : DEFAULT_TRANSCRIPTION_ENGINE.cloudModel,
  }
}

const store = createDocumentStore<TranscriptionEngineConfig>({
  file: transcriptionEngineFile,
  seed: () => ({ ...DEFAULT_TRANSCRIPTION_ENGINE }),
  sanitize: sanitizeEngineConfig,
  // A plain read must not create a file: absent means "never chosen", which
  // is the local default.
  persistSeedOnRead: false,
})

export function readEngineConfig(): Promise<TranscriptionEngineConfig> {
  return store.load()
}

// ----- the key -----

const KEY_TTL_MS = 5 * 60_000
let keyCache: { at: number; key: string; result: { state: CloudKeyState; message: string } } | undefined

/** The saved OpenRouter key, or null. Never logged. */
export async function openRouterKey(): Promise<string | null> {
  const keys = await loadKeys()
  return keys.openrouter?.trim() || null
}

/** What OpenRouter's /key answer says about paying for Whisper. Pure. */
export function judgeKey(status: number, body: unknown): { state: CloudKeyState; message: string } {
  if (status === 401 || status === 403) {
    return { state: 'invalid', message: 'OpenRouter did not accept the saved key. Paste a current key in Settings → Providers.' }
  }
  if (status < 200 || status >= 300) {
    return { state: 'unknown', message: `OpenRouter answered ${status} when the key was checked. Try again in a minute.` }
  }
  const data = ((body as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, unknown>
  if (data.is_free_tier === true) {
    return {
      state: 'no-credit',
      message: 'This OpenRouter key has never had credit added. Cloud transcription is paid: add credit at openrouter.ai, then check again.',
    }
  }
  const remaining = data.limit_remaining
  const budgets = Array.isArray(data.budgets) ? (data.budgets as Array<{ remaining_usd?: unknown }>) : []
  const spent =
    (typeof remaining === 'number' && remaining <= 0) ||
    budgets.some((b) => typeof b.remaining_usd === 'number' && b.remaining_usd <= 0)
  if (spent) {
    return {
      state: 'limit-reached',
      message: 'The spending limit on this OpenRouter key is used up. Raise it at openrouter.ai, or use another key.',
    }
  }
  return { state: 'ok', message: 'Key accepted, with credit to spend.' }
}

export async function checkKey(force = false): Promise<{ state: CloudKeyState; message: string }> {
  const key = await openRouterKey()
  if (!key) {
    return { state: 'missing', message: 'Add an OpenRouter key in Settings → Providers to use cloud transcription.' }
  }
  if (!force && keyCache && keyCache.key === key && Date.now() - keyCache.at < KEY_TTL_MS) return keyCache.result
  try {
    const res = await fetch(`${OPENROUTER_API}/key`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    })
    const body = await res.json().catch(() => null)
    const result = judgeKey(res.status, body)
    if (result.state !== 'unknown') keyCache = { at: Date.now(), key, result }
    return result
  } catch {
    return { state: 'unknown', message: 'OpenRouter could not be reached to check the key.' }
  }
}

// ----- routes -----

/**
 * Starting a transcription spends money once the cloud engine is chosen, so
 * from then on only this computer may start one. A LAN visitor (with LAN
 * writes on) can still start a local run, which costs nothing.
 */
export function cloudRunsFromThisComputerOnly(): RequestHandler {
  return function cloudRunGate(req, res, next) {
    if (isLoopbackSource(req.socket.remoteAddress ?? undefined)) return next()
    readEngineConfig().then(
      (config) => {
        if (config.engine !== 'openrouter') return next()
        res.status(403).json({
          error: 'Cloud transcription is paid, so it can only be started on the computer running Tomes.',
        })
      },
      // Transcription falls back to local when the setting cannot be read.
      () => next(),
    )
  }
}

/** The engine setting; with the key check and the live model list only when
 *  the cloud engine is chosen or someone asks to see it. A local-only user's
 *  Settings and uploads send nothing to OpenRouter. */
async function status(opts: { details?: boolean; forceKey?: boolean } = {}): Promise<TranscriptionEngineStatus> {
  const config = await readEngineConfigOrDefaults()
  const cloudGpu = cloudGpuBucket() !== null
  if (config.engine !== 'openrouter' && !opts.details && !opts.forceKey) {
    return {
      config,
      cloudGpu,
      key: { state: 'unchecked', message: 'Not checked yet. Nothing is sent to OpenRouter until you ask.' },
      models: [],
      modelsFallback: false,
    }
  }
  const [key, { models, fallback }] = await Promise.all([checkKey(opts.forceKey), speechModels()])
  return { config, cloudGpu, key, models, modelsFallback: fallback }
}

/** The stored setting, or the defaults when the file is unreadable, so
 *  Settings can always write a good one over a damaged one. */
async function readEngineConfigOrDefaults(): Promise<TranscriptionEngineConfig> {
  try {
    return await readEngineConfig()
  } catch {
    return { ...DEFAULT_TRANSCRIPTION_ENGINE }
  }
}

export function transcriptionEngineRouter(): Router {
  const router = express.Router()

  // loopbackOnly: the answer reflects a stored credential, and a change here
  // decides whether session audio leaves the computer and money is spent.
  router.get('/', loopbackOnly(), asyncRoute('transcription-engine GET', async (req, res) => {
    res.json(await status({ forceKey: req.query.recheck === '1', details: req.query.details === '1' }))
  }))

  router.put('/', loopbackOnly(), asyncRoute('transcription-engine PUT', async (req, res) => {
    if (rejectNonObjectBody(req, res, 'transcriptionEngine')) return
    const current = await readEngineConfigOrDefaults()
    const next = sanitizeEngineConfig({ ...current, ...(req.body as object) })
    await store.save(next)
    // Saving a local-only setting asks nothing of OpenRouter either, unless
    // the panel is already showing the key and prices (?details=1).
    res.json(await status({ details: req.query.details === '1' }))
  }))

  return router
}
