// The sign-in and sign-out routes a subscription tool's router carries, the
// same for Claude Code and Codex (services/cliSignIn.ts does the work).

import type { Router } from 'express'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { ensureSandboxDir } from '../../../platform/cliSubscription.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { createSignInSession, signInArgv, signOut, validCode, type SignInTool } from '../services/cliSignIn.js'

/** All of them are loopback-only: they start a process on the HOST, and the
 *  link and code they return belong to one person's sign-in. */
export function addSignInRoutes(
  router: Router,
  opts: {
    tool: SignInTool
    /** The environment for sign-in and sign-out, without any key or token that
     *  would stand in for the account being signed in or out. */
    env: () => NodeJS.ProcessEnv
    sandboxDir: string
    refreshStatus: () => Promise<{ authenticated: boolean }>
  },
): void {
  const { tool } = opts
  // One per tool: the server runs as one user, who has one login for each.
  const signIn = createSignInSession({
    tool,
    command: async () => ({
      ...signInArgv(tool, process.env, process.platform),
      env: opts.env(),
      cwd: await ensureSandboxDir(opts.sandboxDir),
    }),
    onSignedIn: opts.refreshStatus,
  })

  router.get('/sign-in', loopbackOnly(), (_req, res) => {
    res.json(signIn.state())
  })
  router.post('/sign-in', loopbackOnly(), asyncRoute(`${tool.command}/sign-in`, async (_req, res) => {
    res.json(await signIn.start())
  }))
  if (!tool.showsCode) {
    router.post('/sign-in/code', loopbackOnly(), (req, res) => {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : req.body?.code
      if (!validCode(code)) return res.status(400).json({ error: "Paste the whole code Claude's page showed you, and nothing else." })
      res.json(signIn.sendCode(code))
    })
  }
  router.delete('/sign-in', loopbackOnly(), (_req, res) => {
    res.json(signIn.cancel())
  })
  router.post('/sign-out', loopbackOnly(), asyncRoute(`${tool.command}/sign-out`, async (_req, res) => {
    signIn.cancel()
    const error = await signOut(tool, opts.env())
    await opts.refreshStatus().catch(() => null)
    if (error) return res.status(502).json({ error: `Couldn't sign ${tool.name} out: ${error}` })
    res.json({ ok: true })
  }))
}
