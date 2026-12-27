// Codex CLI (OpenAI subscription) proxy — the Codex twin of
// server/features/providers/routes/claudeCode.ts. Lets the pipeline use a locally-installed,
// `codex login`-authenticated Codex CLI as an LLM provider with no API key.
//
// Deliberately a SEPARATE module from the Claude Code route: the two add-ons
// must not interfere. Neither file imports the other; each has its own
// marker file, router mount, sandbox dir, and status cache.
//
import express, { type Express, type Router } from 'express'
import os from 'node:os'
import path from 'node:path'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import {
  answerFromCli,
  anyFileExists,
  CliError,
  createStatusCache,
  probeCliVersion,
  type ProbeOutcome,
} from '../../../platform/cliSubscription.js'
import { childEnvWithoutOpenAiKeys, CODEX_COMMAND, CODEX_SANDBOX_DIR, generateWithCodex } from '../services/codexCli.js'
import { CODEX_SIGN_IN, installsOnSignIn } from '../services/cliSignIn.js'
import { onThePlan } from '../services/codexTools.js'
import { codexModels } from '../services/codexModels.js'
import { addSignInRoutes } from './cliSignIn.js'

export type CodexStatus = {
  installed: boolean
  version: string | null
  /** Mirrors ClaudeCodeStatus.probeFailed — set when the check itself
   *  could not run, so the UI can say "couldn't check" instead of
   *  claiming the CLI is absent. */
  probeFailed?: string
  /** Mirrors ClaudeCodeStatus.authenticated: Codex itself says it is signed
   *  in with a ChatGPT plan (`signedInToPlan`). */
  authenticated: boolean
  /** Mirrors ClaudeCodeStatus.installsOnSignIn. */
  installsOnSignIn?: true
  models: string[]
}

/** Would a call go on the user's ChatGPT plan? The same check a call makes, so
 *  a login that holds an API key is not one. When Codex could not be asked, its
 *  login file being there is taken as an answer; it is never opened. */
async function signedInToPlan(fresh: boolean): Promise<boolean> {
  try {
    await onThePlan(childEnvWithoutOpenAiKeys(process.env), fresh)
    return true
  } catch (err) {
    if (err instanceof CliError && err.kind === 'could_not_start') return codexCredentialsFileExists()
    return false
  }
}

function codexCredentialsFileExists(): Promise<boolean> {
  const home = os.homedir()
  return anyFileExists([
    path.join(home, '.codex', 'auth.json'),
    path.join(home, '.codex', 'credentials.json'),
  ])
}

const cachedStatus = createStatusCache<CodexStatus>()

/** `codex --version`; unlike Claude, an empty version does not count as found. */
function probeVersion(): Promise<ProbeOutcome> {
  return probeCliVersion(CODEX_COMMAND, (code, out) => (code === 0 && out.trim() ? out.trim() : null))
}

export function codexStatus(force = false): Promise<CodexStatus> {
  return cachedStatus(force, async () => {
    const probe = await probeVersion()
    // After the version check, which costs nothing where Codex is missing.
    const [models, authenticated] =
      probe.kind === 'found'
        ? await Promise.all([codexModels(force), signedInToPlan(force)])
        : [null, await codexCredentialsFileExists()]
    return {
      installed: probe.kind === 'found',
      version: probe.kind === 'found' ? probe.version : null,
      probeFailed: probe.kind === 'unknown' ? probe.reason : undefined,
      authenticated,
      ...installsOnSignIn(process.env),
      models: ['default', ...(models?.models ?? [])],
    }
  })
}

export function codexRouter(): Router {
  const router = express.Router()

  router.get('/status', asyncRoute('codex/status', async (_req, res) => {
    res.json(await codexStatus())
  }))

  addSignInRoutes(router, {
    tool: CODEX_SIGN_IN,
    env: () => childEnvWithoutOpenAiKeys(process.env),
    sandboxDir: CODEX_SANDBOX_DIR,
    refreshStatus: () => codexStatus(true),
  })

  // loopback-only: spawns a process on the HOST machine, same threat model
  // as the Claude Code route.
  router.post('/generate', loopbackOnly(), (req, res) =>
    answerFromCli(res, (signal) => generateWithCodex({ ...req.body, signal })),
  )

  return router
}

/** Mounts the Codex routes. */
export function registerCodexRoutes(app: Express): void {
  app.use('/api/codex', codexRouter())
}
