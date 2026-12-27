// Bridge to a user-supplied whisper.cpp build.
//
// WHY A BRIDGE RATHER THAN A BUNDLED ENGINE.
//
// GPU transcription on AMD / Intel needs whisper.cpp compiled with Vulkan, and
// there is no such release binary — the project's own releases ship CPU, BLAS
// (still CPU) and CUDA only. Shipping our own build would make this project a
// binary publisher, with the signing, checksum and platform-gatekeeper burden
// that implies, for software we cannot test on the hardware it targets.
//
// So the arrangement is the same one the Claude Code and Codex add-ons already
// use: the user installs the tool, and we bridge to it. They own the binary and
// its provenance; we own the integration, the validation, and telling them
// clearly when their build won't do what they hoped.
//
// The most useful thing here is NOT the transcription — it's `backends`. Anyone
// who downloads an official whisper.cpp release expecting AMD acceleration gets
// a CPU-only build and no indication why it's slow. Reading the binary's own
// system_info line lets the UI say so directly.

import express, { type Express, type Router } from 'express'
import path from 'node:path'
import { writeJson } from '../../../platform/appData.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { whisperCppConfigPath, whisperCppStatus, type WhisperCppConfig } from '../services/whisper/whisperCppBridge.js'

export function whisperCppRouter(): Router {
  const router = express.Router()

  // loopbackOnly: probing spawns a user-nominated executable on the host.
  router.get('/status', loopbackOnly(), asyncRoute('whisper-cpp/status', async (_req, res) => {
    res.json(await whisperCppStatus())
  }))

  router.post('/config', loopbackOnly(), asyncRoute('whisper-cpp/config', async (req, res) => {
    const body = (req.body ?? {}) as Partial<WhisperCppConfig>
    const binaryPath = typeof body.binaryPath === 'string' ? body.binaryPath.trim() : ''
    const modelPath = typeof body.modelPath === 'string' ? body.modelPath.trim() : ''

    // Absolute paths only. A relative path would resolve against whatever
    // cwd the server happens to have, which is neither predictable nor
    // something a user can reason about.
    for (const [label, p] of [
      ['binaryPath', binaryPath],
      ['modelPath', modelPath],
    ] as const) {
      if (p && !path.isAbsolute(p)) {
        return res.status(400).json({ error: `${label} must be an absolute path.` })
      }
    }
    await writeJson(whisperCppConfigPath(), { binaryPath, modelPath })
    // The dispatcher caches the probe for a while so a drain of many
    // utterances checks the binary once; a path just saved here must be
    // seen by the next transcription, not by the one after the cache lapses.
    // Imported lazily: the dispatcher imports this module for the probe.
    const { invalidateWhisperCppStatus } = await import('../services/whisper/invoke.js')
    invalidateWhisperCppStatus()
    res.json({ ok: true, ...(await whisperCppStatus()) })
  }))

  return router
}

/** Mounts the whisper.cpp bridge routes. */
export function registerWhisperCppRoutes(app: Express): void {
  app.use('/api/whisper-cpp', whisperCppRouter())
}
