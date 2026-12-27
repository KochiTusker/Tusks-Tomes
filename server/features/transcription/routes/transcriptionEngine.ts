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
//   - the models: every speech model Tomes can use, with what each costs per
//     audio hour today (providers/openrouterSpeech.ts)

import express, { type RequestHandler, type Router } from 'express'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { rejectNonObjectBody } from '../../../platform/documentStore.js'
import { isLoopbackSource, loopbackOnly } from '../../../platform/loopbackGate.js'
import { speechModels } from '../../providers/index.js'
import { stopAllListening, whyNoLaughter } from '../services/reactions/laughter.js'
import { ensureLaughterModel } from '../services/reactions/laughterModel.js'
import { cloudGpuBucket } from '../services/whisper/invokeCloudGpu.js'
import {
  engineConfigStore,
  OPENROUTER_API,
  openRouterKey,
  readEngineConfig,
  sanitizeEngineConfig,
} from '../services/whisper/engineConfig.js'
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  type CloudKeyState,
  type TranscriptionEngineConfig,
  type TranscriptionEngineStatus,
} from '../../../../shared/contracts/transcriptionEngine.js'

// ----- the key -----

const KEY_TTL_MS = 5 * 60_000
let keyCache: { at: number; key: string; result: { state: CloudKeyState; message: string } } | undefined

/** What OpenRouter's /key answer says about paying for Whisper. Pure. */
export function judgeKey(status: number, body: unknown): { state: CloudKeyState; message: string } {
  if (status === 401 || status === 403) {
    return { state: 'invalid', message: 'OpenRouter did not accept the saved key. Paste a current key in Settings.' }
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
    return { state: 'missing', message: 'Add an OpenRouter key in Settings to use cloud transcription.' }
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
  const [key, { models, fallback }] = await Promise.all([checkKey(opts.forceKey), speechModels(opts.forceKey)])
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
    // The model arrives before the switch reads as on, so "on" always works.
    if (sanitizeEngineConfig(req.body).laughter && !(await readEngineConfigOrDefaults()).laughter) {
      const missing = await whyNoLaughter()
      if (missing) return void res.status(409).json({ error: missing })
      try {
        await ensureLaughterModel()
      } catch (err) {
        return void res.status(502).json({ error: (err as Error).message })
      }
    }
    // Read after the download, which another setting may have been saved during.
    const current = await readEngineConfigOrDefaults()
    const next = sanitizeEngineConfig({ ...current, ...(req.body as object) })
    await engineConfigStore.save(next)
    if (!next.laughter) await stopAllListening()
    // Saving a local-only setting asks nothing of OpenRouter either, unless
    // the panel is already showing the key and prices (?details=1).
    res.json(await status({ details: req.query.details === '1' }))
  }))

  return router
}
