// Claude Code sign-in, driven from Settings.
//
// The app runs Claude Code's OWN sign-in (`claude auth login`) and relays it:
// the link Claude Code prints goes to the Settings card, and the code the user
// pastes back goes to Claude Code's input. Claude Code saves the login where
// it always does (~/.claude, which is the user's home volume in Docker), so
// the app never reads, holds or stores a credential. One sign-in runs at a
// time; starting another ends the first.
//
// On the desktop Claude Code also opens the browser itself and finishes on
// its own when the user approves there. In a container nothing can open a
// browser, so the link and the pasted code are the whole flow. Both end the
// same way: Claude Code exits 0.
//
// Threats this addresses:
// - The link carries the sign-in's one-time state. It is served only on the
//   loopback-only routes, never logged, and only a link on Anthropic's own
//   domains is passed on, so Claude Code's output cannot put an arbitrary
//   link in front of the user.
// - Claude Code's output is never logged, and what is shown of it has links
//   and long token-shaped strings removed.
// - The pasted code reaches Claude Code on stdin, never argv or a shell.

import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import type { ClaudeCodeSignIn } from '../../../../shared/contracts/providers.js'

export type { ClaudeCodeSignIn }

export interface SignInCommand {
  command: string
  args: string[]
  /** Windows needs the shell to resolve the `claude.cmd` npm shim. */
  shell: boolean
  env: NodeJS.ProcessEnv
  cwd?: string
}

/**
 * The command that signs Claude Code in. `TUSKS_CLI_FETCH`, when set, names a
 * program that installs Claude Code before handing over to the same
 * `claude auth login` (the Docker image sets it to `tomes-fetch`, which
 * downloads Claude Code into the user's volume on first sign-in, because the
 * image does not carry it). Otherwise Claude Code itself is run.
 */
export function signInArgv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Pick<SignInCommand, 'command' | 'args' | 'shell'> {
  const fetcher = env.TUSKS_CLI_FETCH?.trim()
  if (fetcher) return { command: fetcher, args: ['login', 'claude'], shell: false }
  // AUDIT: shell:true on Windows only, for the claude.cmd shim; argv is literal.
  return { command: 'claude', args: ['auth', 'login'], shell: platform === 'win32' }
}

/** The sign-in pages Claude Code links to. Anything else in its output is
 *  not offered as a link. */
const SIGN_IN_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com']
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
const URL_RE = /https:\/\/[^\s"'<>]+/g
/** A link only once something follows it, so a link split across two reads
 *  of the output is never taken half-way. */
const WHOLE_URL_RE = /https:\/\/[^\s"'<>]+(?=\s)/g

/** The first whole sign-in link in `text`, or null. Escape codes are removed
 *  first, so one printed after the link is not read as part of it. Exported
 *  for unit testing. */
export function findSignInUrl(text: string): string | null {
  for (const match of text.replace(ANSI_RE, '').match(WHOLE_URL_RE) ?? []) {
    let url: URL
    try {
      url = new URL(match)
    } catch {
      continue
    }
    const host = url.hostname.toLowerCase()
    const ours = SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
    if (ours && /\/oauth\/authorize/.test(url.pathname)) return url.toString()
  }
  return null
}

/** The last line of Claude Code's output worth showing the user: escape
 *  codes, links and token-shaped strings removed, and kept short. Exported for
 *  unit testing. */
export function lastLine(text: string): string {
  const lines = text
    .replace(ANSI_RE, '')
    .split(/\r?\n|\r/)
    .map((l) => l.replace(URL_RE, '').replace(/[A-Za-z0-9_\-+/=.]{40,}/g, '…').trim())
    .filter((l) => l && !/^paste code here/i.test(l) && !/^(opening browser|if the browser)/i.test(l))
  const last = lines.at(-1) ?? ''
  return last.length > 240 ? `${last.slice(0, 239)}…` : last
}

/** A pasted code: printable ASCII with no spaces, as Claude Code's codes are.
 *  Exported for unit testing. */
export function validCode(code: unknown): code is string {
  return typeof code === 'string' && code.length > 0 && code.length <= 2048 && /^[\x21-\x7e]+$/.test(code)
}

/** Claude Code's words for a code it refused and is still waiting past
 *  (measured on 2.1.351: "That doesn't look like the full code…"). Other
 *  output after a code (progress, the fetcher's account summary) is not a
 *  refusal; the exit code reports the outcome. */
const REFUSED_RE = /doesn.t look like|wasn.t accepted|not accepted|invalid|incorrect|expired|try again/i

/** End the whole sign-in, not just the process in front of it: the Docker
 *  fetcher runs Claude Code (or npm) as a grandchild, and on Windows the
 *  shell sits in front of claude.cmd. On POSIX the child leads its own
 *  process group (see `detached` below), so the group is signalled. */
function killTree(c: Child): void {
  if (process.platform === 'win32' && c.pid) {
    const killer = spawn('taskkill', ['/F', '/T', '/PID', String(c.pid)], { stdio: 'ignore' })
    killer.on('error', () => {
      try { c.kill() } catch { /* already gone */ }
    })
    return
  }
  try {
    if (c.pid) process.kill(-c.pid, 'SIGTERM')
    else c.kill()
  } catch {
    try { c.kill() } catch { /* already gone */ }
  }
}

const OUTPUT_CAP = 64 * 1024
const DEFAULT_TIMEOUT_MS = 15 * 60_000

type Child = ChildProcessByStdio<Writable, Readable, Readable>

export interface SignInSession {
  state(): ClaudeCodeSignIn
  /** Start a sign-in, ending any that is running. */
  start(): Promise<ClaudeCodeSignIn>
  /** Send the pasted code to Claude Code. */
  sendCode(code: string): ClaudeCodeSignIn
  /** End a running sign-in. */
  cancel(): ClaudeCodeSignIn
}

export function createSignInSession(opts: {
  command: () => SignInCommand | Promise<SignInCommand>
  /** Called once a sign-in succeeds, so cached status can be refreshed. */
  onSignedIn?: () => void
  timeoutMs?: number
  /** Names the program in the "not found" message. */
  notFound?: string
}): SignInSession {
  let current: ClaudeCodeSignIn = { state: 'idle' }
  let child: Child | null = null
  let timer: NodeJS.Timeout | null = null
  let out = ''
  /** Output since the last code was sent, to show Claude Code's reply to it. */
  let sinceCode = ''
  /** Bumped by every start and cancel, so a start that was overtaken while it
   *  prepared does not launch a second Claude Code. */
  let generation = 0

  const stop = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const c = child
    child = null
    if (c) {
      if (c.exitCode === null) killTree(c)
      c.stdin.destroy()
      c.stdout.destroy()
      c.stderr.destroy()
    }
  }

  const onOutput = (self: Child) => (b: Buffer) => {
    if (child !== self) return
    const text = b.toString('utf8')
    out = (out + text).slice(-OUTPUT_CAP)
    if (current.state === 'starting') {
      const url = findSignInUrl(out)
      if (url) current = { state: 'waiting', url }
    } else if (current.state === 'checking') {
      sinceCode = (sinceCode + text).slice(-OUTPUT_CAP)
      // A code Claude Code rejects as incomplete gets a one-line reply, and
      // Claude Code waits for another (measured on 2.1.351: no new prompt).
      // Success instead ends with exit 0, reported by the close handler.
      const reply = lastLine(sinceCode)
      if (reply && REFUSED_RE.test(reply)) {
        current = { state: 'waiting', url: current.url, message: reply }
      }
    }
  }

  return {
    state: () => current,

    async start() {
      stop()
      out = ''
      sinceCode = ''
      current = { state: 'starting' }
      const mine = ++generation
      let cmd: SignInCommand
      try {
        cmd = await opts.command()
      } catch (err) {
        if (mine === generation) current = { state: 'failed', message: `Couldn't start Claude Code: ${(err as Error).message}` }
        return current
      }
      if (mine !== generation) return current
      let c: Child
      try {
        c = spawn(cmd.command, cmd.args, {
          shell: cmd.shell,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: cmd.env,
          cwd: cmd.cwd,
          // Its own process group on POSIX, so ending a sign-in ends what the
          // fetcher started too (killTree).
          detached: process.platform !== 'win32',
        })
      } catch (err) {
        current = { state: 'failed', message: `Couldn't start Claude Code: ${(err as Error).message}` }
        return current
      }
      child = c
      current = { state: 'starting' }
      c.stdout.on('data', onOutput(c))
      c.stderr.on('data', onOutput(c))
      // Claude Code may exit before reading a code; a write to a closed pipe
      // must not take the server down.
      c.stdin.on('error', () => {})
      c.on('error', (err: NodeJS.ErrnoException) => {
        if (child !== c) return
        stop()
        current = {
          state: 'failed',
          message:
            err.code === 'ENOENT'
              ? (opts.notFound ?? 'Claude Code was not found on this computer. Install it, then press Sign in again.')
              : `Claude Code could not start: ${err.message}`,
        }
      })
      c.on('close', (code) => {
        if (child !== c) return
        stop()
        if (code === 0) {
          current = { state: 'done' }
          opts.onSignedIn?.()
        } else {
          const why = lastLine(out)
          current = { state: 'failed', message: why ? `The sign-in did not finish: ${why}` : 'The sign-in did not finish.' }
        }
      })
      timer = setTimeout(() => {
        if (child !== c) return
        stop()
        current = { state: 'failed', message: 'The sign-in timed out. Press Sign in to try again.' }
      }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      timer.unref?.()
      return current
    },

    sendCode(code) {
      if (!child || (current.state !== 'waiting' && current.state !== 'checking')) return current
      sinceCode = ''
      try {
        child.stdin.write(`${code}\n`)
      } catch {
        /* the close handler reports the outcome */
      }
      current = { state: 'checking', url: current.url }
      return current
    },

    cancel() {
      generation++
      stop()
      current = { state: 'idle' }
      return current
    },
  }
}
