// Sign-in to Claude Code and Codex, driven from Settings.
//
// The app runs the tool's OWN sign-in and relays it to the Settings card. Both
// print a link to open in the browser. They differ in which way the code goes:
//   Claude Code (`claude auth login`): the browser shows a code, the user
//     pastes it into Settings, and it goes to Claude Code's input.
//   Codex (`codex login --device-auth`): Codex shows a code, Settings shows it
//     to the user, the user types it into the browser, and Codex notices.
// Each tool saves its login where it always does (~/.claude, ~/.codex, which
// are the user's home volume in Docker), so the app never reads, holds or
// stores a credential. One sign-in per tool runs at a time; starting another
// ends the first.
//
// On the desktop Claude Code also opens the browser itself and finishes on
// its own when the user approves there. In a container nothing can open a
// browser, so what the card shows is the whole flow. Every way ends the same:
// the tool exits 0.
//
// Threats this addresses:
// - The link and Codex's code belong to one sign-in. They are served only on
//   the loopback-only routes, never logged, and only a link on the
//   publisher's own domains is passed on, so a tool's output cannot put an
//   arbitrary link in front of the user.
// - The tools' output is never logged, and what is shown of it has links
//   and long token-shaped strings removed.
// - A pasted code reaches the tool on stdin, never argv or a shell.

import { spawn } from 'node:child_process'
import os from 'node:os'
import { stopCli, trackCli, type CliChild } from '../../../platform/cliSubscription.js'
import type { CliSignIn } from '../../../../shared/contracts/providers.js'

export type { CliSignIn }

export interface SignInCommand {
  command: string
  args: string[]
  /** Windows needs the shell to resolve the `.cmd` npm shims. */
  shell: boolean
  env: NodeJS.ProcessEnv
  cwd?: string
}

/** What differs between the two tools' sign-ins. */
export interface SignInTool {
  /** As the user knows it. */
  name: string
  command: string
  loginArgs: string[]
  logoutArgs: string[]
  /** The tool's row in the Docker image's fetcher (docker/fetch/tomes-fetch.sh). */
  fetchName: string
  /** The publisher's sign-in page. Any other link is not offered. */
  hosts: string[]
  path: RegExp
  /** The tool prints a code for the user to type into that page, and the link
   *  is offered only together with it. Without this the page shows the code
   *  and the user pastes it back. */
  showsCode?: true
  notFound: string
  /** Plain words for reasons the tool gives in its own. First match wins. */
  explain: [RegExp, string][]
}

export const CLAUDE_SIGN_IN: SignInTool = {
  name: 'Claude Code',
  command: 'claude',
  loginArgs: ['auth', 'login'],
  logoutArgs: ['auth', 'logout'],
  fetchName: 'claude',
  hosts: ['claude.ai', 'claude.com', 'anthropic.com'],
  path: /\/oauth\/authorize/,
  notFound:
    'Claude Code was not found on this computer. Install it (docs.claude.com/en/docs/claude-code), then try again.',
  explain: [
    [/web address, not the code/i, "That's the link, not the code. Open the link, approve, then copy the code Claude shows you and paste it here."],
    [/look like the full code/i, "That's only part of the code. Copy all of it, including the # in the middle, and paste it again."],
    [/wasn.t accepted/i, "That code didn't work. It may have expired, been used already, or come from an earlier link. Get a new link and use the code it gives you."],
  ],
}

export const CODEX_SIGN_IN: SignInTool = {
  name: 'Codex',
  command: 'codex',
  loginArgs: ['login', '--device-auth'],
  logoutArgs: ['logout'],
  fetchName: 'codex',
  hosts: ['openai.com', 'chatgpt.com'],
  path: /\/device$/,
  showsCode: true,
  notFound:
    'Codex was not found on this computer. Install it (npm install -g @openai/codex), then try again.',
  explain: [
    [/error sending request/i, "Codex couldn't reach OpenAI. Check the internet connection, then get a new code."],
    [/device auth failed/i, "ChatGPT didn't accept the sign-in. Get a new code and try again."],
    [/timed out/i, 'The code ran out before the sign-in was approved. Get a new code and try again.'],
  ],
}

/**
 * The command that signs a tool in. `TUSKS_CLI_FETCH`, when set, names a
 * program that installs the tool before handing over to that same sign-in
 * (the Docker image sets it to `tomes-fetch`, which downloads the tool into
 * the user's volume on first sign-in, because the image does not carry it).
 */
export function signInArgv(tool: SignInTool, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Pick<SignInCommand, 'command' | 'args' | 'shell'> {
  const fetcher = env.TUSKS_CLI_FETCH?.trim()
  if (fetcher) return { command: fetcher, args: ['login', tool.fetchName], shell: false }
  // AUDIT: shell:true on Windows only, for the .cmd npm shims; argv is literal.
  return { command: tool.command, args: tool.loginArgs, shell: platform === 'win32' }
}

/** For a tool's status: whether Sign in downloads it first, so Settings can
 *  say so before the user presses it. */
export function installsOnSignIn(env: NodeJS.ProcessEnv): { installsOnSignIn?: true } {
  return env.TUSKS_CLI_FETCH?.trim() ? { installsOnSignIn: true } : {}
}

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g
const URL_RE = /https:\/\/[^\s"'<>]+/g
/** A link only once something follows it, so a link split across two reads
 *  of the output is never taken half-way. */
const WHOLE_URL_RE = /https:\/\/[^\s"'<>]+(?=\s)/g

/** The first whole sign-in link in `text`, or null. Escape codes are removed
 *  first, so one printed after the link is not read as part of it. Exported
 *  for unit testing. */
export function findSignInUrl(tool: SignInTool, text: string): string | null {
  for (const match of text.replace(ANSI_RE, '').match(WHOLE_URL_RE) ?? []) {
    let url: URL
    try {
      url = new URL(match)
    } catch {
      continue
    }
    const host = url.hostname.toLowerCase()
    const ours = tool.hosts.some((h) => host === h || host.endsWith(`.${h}`))
    if (ours && tool.path.test(url.pathname)) return url.toString()
  }
  return null
}

/** The code Codex prints for the user to type into its page: alone on a whole
 *  line, like "ABCD-12345". Exported for unit testing. */
export function findShownCode(text: string): string | null {
  return /^[ \t]*([A-Z0-9]{3,8}-[A-Z0-9]{3,8})[ \t]*\r?\n/m.exec(text.replace(ANSI_RE, ''))?.[1] ?? null
}

/** The lines of a tool's output worth showing the user: escape codes, links
 *  and token-shaped strings removed. Claude Code prints its prompt with no
 *  line end, so its next words follow on the same line: only the prompt goes. */
function readableLines(text: string): string[] {
  return text
    .replace(ANSI_RE, '')
    .split(/\r?\n|\r/)
    .map((l) => l.replace(URL_RE, '').replace(/[A-Za-z0-9_\-+/=.]{40,}/g, '…').replace(/^\s*paste code here[^>]*>?/i, '').trim())
    .filter((l) => l && !/^(opening browser|if the browser)/i.test(l))
}

const short = (text: string) => (text.length > 240 ? `${text.slice(0, 239)}…` : text)

/** The last readable line, kept short. Exported for unit testing. */
export function lastLine(text: string): string {
  return short(readableLines(text).at(-1) ?? '')
}

/** A tool's reason in plain words where we have them, else its own. */
const explain = (tool: SignInTool, reason: string) => tool.explain.find(([re]) => re.test(reason))?.[1]

/** Why a sign-in ended early, and what to do. */
function whyItFailed(tool: SignInTool, out: string): string {
  const lines = readableLines(out)
  // The Docker fetcher explains itself over several lines, after "[error]".
  const from = lines.findIndex((l) => l.startsWith('[error]'))
  if (from >= 0) return short(lines.slice(from).join(' ').replace('[error] ', ''))
  // The Windows shell starts, and says itself that there is no such program.
  if (/is not recognized as an internal or external command/i.test(out)) return tool.notFound
  const last = lastLine(out)
  return explain(tool, last) ?? (last ? `The sign-in did not finish: ${last}` : 'The sign-in did not finish. Try again.')
}

/** A pasted code: printable ASCII with no spaces, as Claude Code's codes are.
 *  Exported for unit testing. */
export function validCode(code: unknown): code is string {
  return typeof code === 'string' && code.length > 0 && code.length <= 2048 && /^[\x21-\x7e]+$/.test(code)
}

/** Claude Code's words for a code it refused and is still waiting past
 *  (measured on 2.1.356: "That doesn't look like the full code…", "That's a
 *  web address, not the code…"). Other output after a code (progress, the
 *  fetcher's account summary) is not a refusal; the exit code reports the
 *  outcome. */
const REFUSED_RE = /not the code|doesn.t look like|wasn.t accepted|not accepted|invalid|incorrect|expired|try again/i

/** The fetcher's words while it downloads the tool. */
const DOWNLOADING_RE = /^ (Downloading|Moving) /m
const DOWNLOADED_RE = /^ .+ is installed/m

/** How long a code may go unanswered before the card takes another one, in
 *  case a newer Claude Code refuses a code in words REFUSED_RE doesn't know. */
const DEFAULT_ANSWER_MS = 30_000
const OUTPUT_CAP = 64 * 1024
/** How long the download and the tool's start may take, on a slow connection. */
const DEFAULT_START_MS = 45 * 60_000
/** How long the user has to approve. A little over the 15 minutes Codex gives
 *  its own code, so the reason on show is Codex's. */
const DEFAULT_APPROVE_MS = 16 * 60_000
/** How long a finished sign-in reads as done: enough for a page following it. */
const DEFAULT_DONE_MS = 10_000

export interface SignInSession {
  state(): CliSignIn
  /** Start a sign-in, ending any that is running. */
  start(): Promise<CliSignIn>
  /** Send the pasted code to the tool. */
  sendCode(code: string): CliSignIn
  /** End a running sign-in. */
  cancel(): CliSignIn
}

export function createSignInSession(opts: {
  tool: SignInTool
  command: () => SignInCommand | Promise<SignInCommand>
  /** Called once a sign-in succeeds, so cached status can be refreshed. The
   *  sign-in reads as done only after it, so a page that then asks for the
   *  status never gets the one from before. When it answers that the status
   *  shows the login, the status is what counts from then on. */
  onSignedIn?: () => Promise<{ authenticated: boolean }>
  startMs?: number
  approveMs?: number
  answerMs?: number
  doneMs?: number
}): SignInSession {
  const { tool } = opts
  let current: CliSignIn = { state: 'idle' }
  let child: CliChild | null = null
  let timer: NodeJS.Timeout | null = null
  let answerTimer: NodeJS.Timeout | null = null
  let out = ''
  /** Output since the last code was sent, to show the reply to it. */
  let sinceCode = ''
  /** Bumped by every start and cancel, so a start that was overtaken while it
   *  prepared does not launch the tool twice. */
  let generation = 0
  let startedAt = 0

  const stop = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (answerTimer) clearTimeout(answerTimer)
    answerTimer = null
    const c = child
    child = null
    if (c) {
      // The Docker fetcher runs the tool (or npm) as a grandchild, so the
      // whole group goes, not just the process in front (`detached` below).
      if (c.exitCode === null) stopCli(c, { ownGroup: true })
      c.stdin.destroy()
      c.stdout.destroy()
      c.stderr.destroy()
    }
  }

  /** Give the running sign-in this long from now. */
  const allow = (ms: number) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      stop()
      current = { state: 'failed', message: 'The sign-in waited too long and stopped. Try again.' }
    }, ms)
    timer.unref?.()
  }

  const onOutput = (self: CliChild) => (b: Buffer) => {
    if (child !== self) return
    const text = b.toString('utf8')
    out = (out + text).slice(-OUTPUT_CAP)
    if (current.state === 'starting') {
      const url = findSignInUrl(tool, out)
      const code = tool.showsCode ? findShownCode(out) : null
      if (url && (code || !tool.showsCode)) {
        current = { state: 'waiting', url, ...(code ? { code } : {}) }
        allow(opts.approveMs ?? DEFAULT_APPROVE_MS)
      } else if (DOWNLOADING_RE.test(out) && !DOWNLOADED_RE.test(out)) current = { state: 'starting', downloading: true }
      else current = { state: 'starting' }
    } else if (current.state === 'checking') {
      sinceCode = (sinceCode + text).slice(-OUTPUT_CAP)
      // A code Claude Code rejects as incomplete gets a one-line reply, and
      // Claude Code waits for another (measured on 2.1.356: no new prompt).
      // Success instead ends with exit 0, reported by the close handler.
      const reply = lastLine(sinceCode)
      if (reply && REFUSED_RE.test(reply)) {
        current = { state: 'waiting', url: current.url, message: explain(tool, reply) ?? reply }
      }
    }
  }

  return {
    state: () =>
      current.state === 'starting' ? { ...current, seconds: Math.floor((Date.now() - startedAt) / 1000) } : current,

    async start() {
      stop()
      startedAt = Date.now()
      out = ''
      sinceCode = ''
      current = { state: 'starting' }
      const mine = ++generation
      let cmd: SignInCommand
      try {
        cmd = await opts.command()
      } catch (err) {
        if (mine === generation) current = { state: 'failed', message: `Couldn't start ${tool.name}: ${(err as Error).message}` }
        return current
      }
      if (mine !== generation) return current
      let c: CliChild
      try {
        c = spawn(cmd.command, cmd.args, {
          shell: cmd.shell,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: cmd.env,
          cwd: cmd.cwd,
          // Its own process group on POSIX, so ending a sign-in ends what the
          // fetcher started too (stopCli).
          detached: process.platform !== 'win32',
        })
      } catch (err) {
        current = { state: 'failed', message: `Couldn't start ${tool.name}: ${(err as Error).message}` }
        return current
      }
      child = c
      trackCli(c, { ownGroup: true })
      current = { state: 'starting' }
      c.stdout.on('data', onOutput(c))
      c.stderr.on('data', onOutput(c))
      // The tool may exit before reading a code; a write to a closed pipe
      // must not take the server down.
      c.stdin.on('error', () => {})
      c.on('error', (err: NodeJS.ErrnoException) => {
        if (child !== c) return
        stop()
        current = {
          state: 'failed',
          message:
            err.code === 'ENOENT'
              ? tool.notFound
              : `${tool.name} could not start: ${err.message}`,
        }
      })
      c.on('close', (code) => {
        if (child !== c) return
        stop()
        if (code === 0) {
          const mine = generation
          void (async () => opts.onSignedIn?.())()
            .catch(() => undefined)
            .then((status) => {
              if (mine !== generation) return
              current = { state: 'done' }
              if (!status?.authenticated) return
              setTimeout(() => {
                if (mine === generation) current = { state: 'idle' }
              }, opts.doneMs ?? DEFAULT_DONE_MS).unref()
            })
        } else {
          current = { state: 'failed', message: whyItFailed(tool, out) }
        }
      })
      allow(opts.startMs ?? DEFAULT_START_MS)
      return current
    },

    sendCode(code) {
      if (!child || tool.showsCode || (current.state !== 'waiting' && current.state !== 'checking')) return current
      sinceCode = ''
      try {
        child.stdin.write(`${code}\n`)
      } catch {
        /* the close handler reports the outcome */
      }
      const { url } = current
      current = { state: 'checking', url }
      if (answerTimer) clearTimeout(answerTimer)
      answerTimer = setTimeout(() => {
        if (current.state !== 'checking') return
        current = { state: 'waiting', url, message: `${tool.name} hasn't answered. Paste the code again, or get a new link.` }
      }, opts.answerMs ?? DEFAULT_ANSWER_MS)
      answerTimer.unref?.()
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

/** The tool's own sign-out, for someone moving to another account. Resolves
 *  with null on success, or what went wrong. */
export function signOut(tool: SignInTool, env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    let child
    try {
      // AUDIT: shell:true on Windows only, for the .cmd npm shims; argv is literal.
      child = spawn(tool.command, tool.logoutArgs, {
        shell: process.platform === 'win32',
        stdio: ['ignore', 'ignore', 'ignore'],
        env,
        cwd: os.tmpdir(),
      })
    } catch (err) {
      return resolve((err as Error).message)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      resolve(`${tool.name} did not answer.`)
    }, 20_000)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve(err.message)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0 ? null : `${tool.name} exited with code ${code}.`)
    })
  })
}
