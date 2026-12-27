// Claude Code subscription provider — server side.
//
// Shells out to the user's locally-installed `claude` CLI in headless
// ("print") mode so the pipeline can use their OWN Claude Code subscription
// (Pro/Max) as the LLM, with NO API key. The browser can't spawn processes,
// so Express does it — same shape as the local-LLM proxy.
//
// Auth model: the app never handles a credential. Settings → Claude Code can
// start Claude Code's OWN sign-in and relay its link and code
// (services/cliSignIn.ts); Claude Code saves the login itself, where it
// always does. Otherwise we only invoke the already-authenticated binary. We
// also strip ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the child env so the
// CLI always resolves to the SUBSCRIPTION credentials — a stray key in the
// environment otherwise silently takes precedence and bills the API.
//
// Only mounted when the `claude-code-addon` is loaded; never part of the
// default install.

import express, { type Express, type Router } from 'express'
import os from 'node:os'
import path from 'node:path'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { claudeCodeModelsFrom } from '../services/claudeCodeModels.js'
import { readCachedCatalogue } from '../services/openrouterCatalogue.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import {
  answerFromCli,
  anyFileExists,
  createStatusCache,
  probeCliVersion,
  stripEnvKeys,
  type ProbeOutcome,
} from '../../../platform/cliSubscription.js'
import {
  CLAUDE_COMMAND,
  CLAUDE_SANDBOX_DIR,
  childEnvWithoutApiKeys,
  generateWithClaudeCode,
} from '../services/claudeCodeCli.js'
import { CLAUDE_SIGN_IN, installsOnSignIn } from '../services/cliSignIn.js'
import { addSignInRoutes } from './cliSignIn.js'

export type ClaudeCodeStatus = {
  installed: boolean
  version: string | null
  /** Set when the check itself failed (spawn error, timeout, or a process
   *  that could not start). `installed: false` then means "unknown", not
   *  "absent" (see platform/cliSubscription). */
  probeFailed?: string
  /** Claude Code itself says it is signed in with a plan (`signedInToPlan`).
   *  A plan that has since run out or been cancelled still counts: only a
   *  call finds that out. */
  authenticated: boolean
  /** Present when CLAUDE_CODE_OAUTH_TOKEN is set: that token, not a sign-in
   *  from Settings, is what Claude Code uses, so Settings' sign-in and
   *  sign-out would change nothing. */
  tokenFromEnvironment?: true
  /** Pressing Sign in downloads the tool when it is missing (Docker). */
  installsOnSignIn?: true
  models: string[]
}

// Short-lived cache so GET /api/providers (which gates on install status)
// doesn't start `claude` on every poll.
const cachedStatus = createStatusCache<ClaudeCodeStatus>()

/** How Claude Code names a sign-in that a plan pays for: an account, or a
 *  long-lived token (`claude setup-token`). Its other answers are keys and
 *  cloud accounts, which are billed by use. */
const PLAN_SIGN_INS = ['claude.ai', 'oauth_token']

/** Would a call go on the user's plan? Claude Code is asked, because its login
 *  file can be there with nobody signed in, and on a Mac there is none. One
 *  that gives no answer (an old version, a failed start) is judged by the file
 *  or the token. */
async function signedInToPlan(): Promise<boolean> {
  let answer = {} as { loggedIn?: unknown; authMethod?: unknown }
  const read = (_code: number | null, out: string) => {
    try {
      answer = JSON.parse(out)
    } catch {
      // Not an answer to this question.
    }
    return null
  }
  const ask = () => probeCliVersion(CLAUDE_COMMAND, read, ['auth', 'status'], childEnvWithoutApiKeys(process.env))
  // A busy computer can be slow once.
  if ((await ask()).kind === 'unknown') await ask()
  const { loggedIn, authMethod } = answer
  if (typeof loggedIn === 'boolean') return loggedIn && PLAN_SIGN_INS.includes(String(authMethod))
  return !!process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim() || credentialsFileExists()
}

function credentialsFileExists(): Promise<boolean> {
  const home = os.homedir()
  return anyFileExists([
    path.join(home, '.claude', '.credentials.json'),
    path.join(home, '.claude', '.credentials'),
  ])
}

/** `claude --version`; an empty version still counts as found, as 'unknown'. */
function probeVersion(): Promise<ProbeOutcome> {
  return probeCliVersion(CLAUDE_COMMAND, (code, out) => (code === 0 ? out.trim() || 'unknown' : null))
}

export function claudeCodeStatus(force = false): Promise<ClaudeCodeStatus> {
  return cachedStatus(force, async () => {
    const [probe, authenticated, catalogue] = await Promise.all([
      probeVersion(),
      signedInToPlan(),
      readCachedCatalogue().catch(() => null),
    ])
    return {
      installed: probe.kind === 'found',
      version: probe.kind === 'found' ? probe.version : null,
      // Distinct from installed:false. Consumers that ignore it behave
      // exactly as before; the UI uses it to say "couldn't check".
      probeFailed: probe.kind === 'unknown' ? probe.reason : undefined,
      authenticated,
      ...(process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim() ? { tokenFromEnvironment: true as const } : {}),
      ...installsOnSignIn(process.env),
      models: claudeCodeModelsFrom(catalogue),
    }
  })
}

/** The environment for sign-in and sign-out: no API keys, and no
 *  CLAUDE_CODE_OAUTH_TOKEN, which would otherwise stand in for the account
 *  the user is signing in or out of. */
function signInChildEnv(): NodeJS.ProcessEnv {
  return stripEnvKeys(childEnvWithoutApiKeys(process.env), ['CLAUDE_CODE_OAUTH_TOKEN'])
}

export function claudeCodeRouter(): Router {
  const router = express.Router()

  router.get('/status', asyncRoute('claude-code/status', async (_req, res) => {
    res.json(await claudeCodeStatus())
  }))

  addSignInRoutes(router, {
    tool: CLAUDE_SIGN_IN,
    env: signInChildEnv,
    sandboxDir: CLAUDE_SANDBOX_DIR,
    refreshStatus: () => claudeCodeStatus(true),
  })

  // loopback-only: this spawns a process on the HOST machine. LAN visitors
  // must not be able to trigger process creation; the host's own browser
  // hits 127.0.0.1 and passes.
  router.post('/generate', loopbackOnly(), (req, res) =>
    answerFromCli(res, (signal) => generateWithClaudeCode({ ...req.body, signal })),
  )

  return router
}

/** Mounts the Claude Code routes. */
export function registerClaudeCodeRoutes(app: Express): void {
  app.use('/api/claude-code', claudeCodeRouter())
}

