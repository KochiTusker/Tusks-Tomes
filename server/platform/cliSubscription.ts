import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { promises as fs } from 'node:fs'
import type { Readable, Writable } from 'node:stream'
import type { Response } from 'express'
import { startJob } from './statusLines.js'

/**
 * The plumbing the subscription CLIs (Claude Code, Codex) share. What stays in
 * each CLI's own module is everything that is about that CLI: its arguments,
 * how they are quoted for the Windows shell, how its output is parsed, how a
 * usage limit and an over-long prompt are recognised, and the model list.
 */

/** Exit codes at or above 0xC0000000 are NTSTATUS failures: the process was
 *  created but could not start (0xC0000142 STATUS_DLL_INIT_FAILED is the one
 *  seen in practice, from a long-lived parent that has exhausted Windows
 *  desktop heap after thousands of spawns). That is emphatically NOT "the CLI
 *  is absent": it means we could not look. Reporting it as absent made the UI
 *  state, confidently and wrongly, that a working CLI was not installed. */
const NTSTATUS_FAILURE_FLOOR = 0xc0000000

export type ProbeOutcome =
  | { kind: 'found'; version: string }
  /** Ran, and the command genuinely is not there. */
  | { kind: 'absent' }
  /** Could not run the check at all, so say so rather than guessing. */
  | { kind: 'unknown'; reason: string }

/**
 * Run `<command> --version` with a four-second limit to detect the binary.
 * `versionFrom` is each CLI's own rule for "found": it gets the exit code and
 * stdout and returns the version, or null when the run does not count as a
 * find (Claude accepts an empty version as 'unknown'; Codex requires one).
 * `args` asks another short question the same way.
 */
export function probeCliVersion(
  command: string,
  versionFrom: (code: number | null, stdout: string, stderr: string) => string | null,
  args: readonly string[] = ['--version'],
  env?: NodeJS.ProcessEnv,
): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    let out = ''
    let errors = ''
    let settled = false
    const finish = (v: ProbeOutcome) => {
      if (!settled) {
        settled = true
        resolve(v)
      }
    }
    let child: ReturnType<typeof spawn>
    try {
      // shell on Windows resolves the `<command>.cmd` npm shim (a bare-name
      // spawn can't find .cmd via PATHEXT otherwise). Safe: `command` is a
      // literal from its callers and so is argv; no request-derived value
      // reaches either.
      child = spawn(command, [...args], {
        shell: process.platform === 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(env && { env }),
      })
    } catch (err) {
      return finish({ kind: 'unknown', reason: `spawn threw: ${(err as Error).message}` })
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      finish({ kind: 'unknown', reason: 'the check timed out' })
    }, 4000)
    child.stdout?.on('data', (b: Buffer) => (out += b.toString('utf8')))
    child.stderr?.on('data', (b: Buffer) => (errors += b.toString('utf8')))
    child.on('error', (err) => {
      clearTimeout(timer)
      // On Linux and macOS (no shell) a spawn that fails with ENOENT is the
      // operating system saying the command is not there. On Windows the
      // command runs through the shell, so ENOENT means the shell itself could
      // not start: that, like any other spawn failure, means we could not look.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && process.platform !== 'win32') {
        return finish({ kind: 'absent' })
      }
      finish({ kind: 'unknown', reason: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const version = versionFrom(code, out, errors)
      if (version !== null) return finish({ kind: 'found', version })
      if (code !== null && code >= NTSTATUS_FAILURE_FLOOR) {
        return finish({
          kind: 'unknown',
          reason: `the check could not start (0x${code.toString(16)}) — restarting Tusk's Tomes usually clears this`,
        })
      }
      return finish({ kind: 'absent' })
    })
  })
}

/** Whether any of the given credential files exists. Existence only: the files
 *  hold live credentials and this process has no business reading them. */
export function anyFileExists(candidates: string[]): Promise<boolean> {
  return Promise.all(
    candidates.map((p) =>
      fs
        .access(p)
        .then(() => true)
        .catch(() => false),
    ),
  ).then((results) => results.some(Boolean))
}

/** Copy of `env` without the named variables, matched case-INSENSITIVELY.
 *  Windows treats environment variable names case-insensitively, but a plain JS
 *  object makes `delete next.FOO` case-sensitive, so a variable set as
 *  `openai_api_key` would survive a case-sensitive strip while the child still
 *  resolved it, silently switching the user onto per-token billing on the
 *  platform this app primarily targets. */
export function stripEnvKeys(env: NodeJS.ProcessEnv, keys: readonly string[]): NodeJS.ProcessEnv {
  const strip = new Set(keys.map((k) => k.toLowerCase()))
  const next: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (!strip.has(key.toLowerCase())) next[key] = value
  }
  return next
}

/** A short-lived cache for a status probe, so a route polled by the UI doesn't
 *  spawn the CLI on every request. `force` skips the cached value. */
export function createStatusCache<T>(ttlMs = 5_000): (force: boolean, compute: () => Promise<T>) => Promise<T> {
  let entry: { value: T; at: number } | null = null
  return async (force, compute) => {
    if (!force && entry && Date.now() - entry.at < ttlMs) return entry.value
    const value = await compute()
    entry = { value, at: Date.now() }
    return value
  }
}

/** Create the neutral working directory for a headless run. Best-effort: when
 *  temp isn't writable it resolves undefined, so the run falls back to the
 *  default cwd rather than failing. */
export async function ensureSandboxDir(dir: string): Promise<string | undefined> {
  try {
    await fs.mkdir(dir, { recursive: true })
    return dir
  } catch {
    return undefined
  }
}

export type CliChild = ChildProcessByStdio<Writable, Readable, Readable>

/** End a CLI and anything it started. On Windows a shell sits in front of the
 *  `.cmd` shim, so ending only the child would leave the CLI itself working,
 *  and spending the user's allowance, with nobody to read its answer. On
 *  POSIX the child is the CLI; `ownGroup` is for one spawned `detached`,
 *  which leads its own process group and is ended with it. */
export function stopCli(child: CliChild, opts: { ownGroup?: boolean } = {}): void {
  const killChild = () => {
    try {
      child.kill()
    } catch {
      /* already gone */
    }
  }
  if (process.platform === 'win32' && child.pid) {
    // When taskkill cannot run, or fails, at least the process in front goes.
    // Nothing may throw here: this runs as an abort listener, where a throw
    // would take the server down.
    try {
      const killer = spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' })
      killer.on('error', killChild)
      killer.on('close', (code) => {
        if (code !== 0) killChild()
      })
    } catch {
      killChild()
    }
    return
  }
  if (!opts.ownGroup || !child.pid) return killChild()
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    killChild()
  }
}

/** Why a CLI call gave no reply. Each kind asks something different of the
 *  user, so whoever makes the call can tell them apart without reading the
 *  message. */
export type CliFailure =
  | 'invalid_request'
  | 'could_not_start'
  | 'usage_limit'
  | 'prompt_too_long'
  | 'cli_outdated'
  | 'timed_out'
  /** The AI declined, so asking again would get the same answer. */
  | 'refused'
  | 'failed'

export class CliError extends Error {
  constructor(
    readonly kind: CliFailure,
    message: string,
    /** For `usage_limit`: when the window resets (ISO), if the CLI said. */
    readonly resetsAt: string | null = null,
  ) {
    super(message)
    this.name = 'CliError'
  }
}

export type CliExit = {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

/** What a call the server makes for itself needs and a page's call does not:
 *  with no page to close, only a time limit ends a CLI that never answers. */
export type OwnCall = {
  timeoutMs?: number
  /** Print no status line: the call is part of work that prints its own. */
  quiet?: boolean
}

export type CliRun<T> = OwnCall & {
  /** A literal, never a value from a request: it meets the Windows shell. */
  command: string
  /** Literals and values the caller has checked, for the same reason. */
  args: string[]
  /** Names the CLI in messages: "Claude Code", "Codex". */
  label: string
  env: NodeJS.ProcessEnv
  /** Neutral working directory, so the CLI never runs in the repo. */
  sandboxDir: string
  /** Sent over stdin, so it never touches the shell. */
  prompt: string
  /** What to say when the CLI is not installed. */
  notFound: string
  /** Aborting it stops the CLI. Without one, nothing but its own end does. */
  signal?: AbortSignal
  /** Called when the process has gone, or never started. */
  onGone?: () => void
  /** Turns a finished run into the reply, or throws a CliError. */
  read: (exit: CliExit) => T
}

/** Every CLI now working, and how to stop it, so that stopping the server
 *  leaves none behind. */
const working = new Map<CliChild, { ownGroup?: boolean }>()

/** Count a CLI as this server's until it has gone. */
export function trackCli(child: CliChild, opts: { ownGroup?: boolean } = {}): void {
  working.set(child, opts)
  // 'close' follows every end, a stop included; 'error' a child that never ran.
  child.on('error', () => child.pid === undefined && working.delete(child))
  child.on('close', () => working.delete(child))
}

/** How long a CLI has to go when asked before it is ended outright. */
const STOP_GRACE_MS = 5_000

function stopForGood(child: CliChild): void {
  stopCli(child, working.get(child))
  setTimeout(() => working.has(child) && child.kill('SIGKILL'), STOP_GRACE_MS).unref()
}

/** Stop every CLI this server started, and wait for them to go. Called as the
 *  server closes: nobody would read their answers, and they spend the user's
 *  allowance. */
export async function stopEveryCli(): Promise<void> {
  await Promise.all([...working.keys()].map((child) => new Promise<void>((resolve) => {
    child.once('close', () => resolve())
    stopForGood(child)
  })))
}

/**
 * Run a subscription CLI once and settle once: with what `read` makes of its
 * output, a CliError, or the signal's reason when it is aborted. The process
 * belongs to the caller through `signal` alone, never to a web response, so a
 * call the server makes for itself carries on whoever closes their browser.
 */
export async function runCli<T>(run: CliRun<T>): Promise<T> {
  const { command, label, signal, onGone } = run
  const cwd = await ensureSandboxDir(run.sandboxDir)
  // Stopped while the call was being prepared: start nothing.
  if (signal?.aborted) {
    onGone?.()
    throw signal.reason
  }

  let child: CliChild
  try {
    // AUDIT: shell:true on Windows only, for the `.cmd` shim. `command` is a
    // literal and `args` holds literals and checked values (see CliRun).
    child = spawn(command, run.args, {
      shell: process.platform === 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      env: run.env,
      cwd,
    })
  } catch (err) {
    onGone?.()
    throw new CliError(
      'could_not_start',
      `Couldn't launch the ${label} CLI: ${(err as Error).message}. Make sure "${command}" is on your PATH.`,
    )
  }

  const job = run.quiet ? null : startJob(`AI request through ${label} CLI`)
  trackCli(child)
  return new Promise<T>((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const settle = (outcome: () => T) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      clearTimeout(limit)
      try {
        const reply = outcome()
        job?.finish()
        resolve(reply)
      } catch (err) {
        job?.fail()
        reject(err)
      }
    }
    const fail = (kind: CliFailure, message: string) =>
      settle(() => {
        throw new CliError(kind, message)
      })
    const onAbort = () => {
      stopForGood(child)
      settle(() => {
        throw signal?.reason
      })
    }
    signal?.addEventListener('abort', onAbort)
    const limit =
      run.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            stopForGood(child)
            fail('timed_out', `${label} did not answer within ${Math.round(run.timeoutMs! / 60_000)} minutes, so the call was stopped.`)
          }, run.timeoutMs)

    child.on('error', (err: NodeJS.ErrnoException) => {
      onGone?.()
      fail('could_not_start', err.code === 'ENOENT' ? run.notFound : `${label} CLI error: ${err.message}`)
    })
    child.on('close', (code, exitSignal) => {
      onGone?.()
      settle(() => run.read({ code, signal: exitSignal, stdout, stderr }))
    })
    // A computer out of file handles gives a child with no pipes, and the
    // 'error' above follows.
    if (!child.stdin || !child.stdout || !child.stderr) return
    child.stdout.on('data', (b: Buffer) => (stdout += b.toString('utf8')))
    child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')))

    // stdin.write() on a prompt this size (transcript chunks are tens to
    // hundreds of KB) buffers and flushes ASYNCHRONOUSLY. If the CLI exits
    // before draining (not logged in, bad model id, usage limit at launch)
    // the stream emits 'error'. Without the listener that is an uncaught
    // exception that takes down the whole server, losing the in-flight run.
    // The try/catch only ever catches synchronous throws.
    child.stdin.on('error', (err: NodeJS.ErrnoException) =>
      fail(
        'failed',
        `${label} closed its input before the prompt was sent (${err.code ?? err.message}). ` +
          `The CLI usually exits this early when it is not logged in, the model id is ` +
          `unavailable on your plan, or a usage limit was already reached.`,
      ),
    )
    try {
      child.stdin.write(run.prompt)
      child.stdin.end()
    } catch (err) {
      fail('could_not_start', `Failed to send prompt to ${label}: ${(err as Error).message}`)
    }
  })
}

const FAILURE_STATUS: Record<CliFailure, number> = {
  invalid_request: 400,
  could_not_start: 500,
  usage_limit: 429,
  prompt_too_long: 413,
  cli_outdated: 502,
  timed_out: 504,
  refused: 422,
  failed: 502,
}

/** A failed call as the generate routes answer it. `code` is sent only for
 *  the kinds the client's providers act on. */
export function cliFailureReply(err: unknown): { status: number; body: object } {
  if (!(err instanceof CliError)) return { status: 500, body: { error: (err as Error).message } }
  const { kind, message: error } = err
  const status = FAILURE_STATUS[kind]
  if (kind === 'usage_limit') return { status, body: { error, code: kind, resetsAt: err.resetsAt } }
  if (kind === 'prompt_too_long' || kind === 'cli_outdated' || kind === 'refused') return { status, body: { error, code: kind } }
  return { status, body: { error } }
}

/**
 * Answer a request with one CLI call that belongs to the page that asked: if
 * the page goes (a Stop, a closed tab) before it has its answer, the call is
 * aborted and the CLI stopped.
 *
 * It listens on `res` 'close', not `req` 'close', because the latter fires the
 * instant express.json() finishes consuming the request body (about 0ms),
 * which would stop the CLI before it produced any output. A page that has
 * really gone fires `res` 'close' with writableEnded still false.
 */
export async function answerFromCli(
  res: Response,
  call: (signal: AbortSignal) => Promise<object>,
): Promise<void> {
  const gone = new AbortController()
  // Gone already: 'close' will not fire again.
  if (res.destroyed) gone.abort()
  res.on('close', () => {
    if (!res.writableEnded) gone.abort()
  })
  try {
    res.json(await call(gone.signal))
  } catch (err) {
    if (gone.signal.aborted) return
    const { status, body } = cliFailureReply(err)
    res.status(status).json(body)
  }
}
