// One Claude Code call: a prompt in, the reply or a typed failure out. It knows
// nothing about a web request, so the route (routes/claudeCode.ts) and a run
// the server owns make exactly the same call; whoever makes it stops it with
// the abort signal. Running the process is platform/cliSubscription.ts.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CliError, runCli, stripEnvKeys, type CliExit, type OwnCall } from '../../../platform/cliSubscription.js'
import { LIMIT_REACHED, type CliUsage } from '../../../../shared/contracts/providers.js'

export const CLAUDE_COMMAND = 'claude'

/** Shell-safe model charset. Validated so the Windows `shell:true` spawn
 *  below stays injection-free (the model is the only req-derived value that
 *  reaches argv; system/prompt go via stdin). */
const MODEL_RE = /^[A-Za-z0-9._-]+$/

/** Neutral, empty working directory for headless CLI runs. Pins the child's
 *  cwd AWAY from the repo root: the chronicle phase is a pure stdin→stdout text
 *  transform that needs no project context, and the prompt is untrusted
 *  transcript text. If a user has pre-approved tools in their own ~/.claude
 *  config, a prompt-injected tool call can't then read/write the project tree
 *  (.git, .env, source) — it only sees this empty sandbox. Defense in depth on
 *  top of the loopback gate + API-key strip. (Explicit tool-deny flags are a
 *  planned follow-up; cwd-pinning is the CLI-version-agnostic blast-radius cap.) */
export const CLAUDE_SANDBOX_DIR = path.join(os.tmpdir(), 'tusks-tomes-claude-sandbox')

/** `system`, when sent, is the part of the prompt that is the same for every
 *  chunk of a phase (framing, instructions, lore). It reaches the CLI as an
 *  addition to its own system prompt, which Claude Code caches, so the next
 *  chunk reads it from the cache instead of paying for it again. Without it
 *  everything rides in `prompt`, as before. */
type ClaudeCodeRequest = { model?: string; prompt?: string; system?: string; signal?: AbortSignal }

/** `cutShort`: the model stopped at its limit, part-way through. */
export type ClaudeCodeReply = { text: string; usage: CliUsage; costUsd?: number; cutShort?: true }

type ClaudeJsonResult = {
  type?: string
  subtype?: string
  is_error?: boolean
  result?: string
  stop_reason?: string | null
  total_cost_usd?: number
  usage?: {
    input_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
    output_tokens?: number
    output_tokens_details?: { thinking_tokens?: number }
  }
}

/** Claude Code's token counts in the shape every connection reports.
 *
 *  The CLI splits the prompt three ways, as the Anthropic API does:
 *  `input_tokens` is only what was neither written to nor read from the
 *  prompt cache, which on a long prompt is a handful of tokens. Reading that
 *  field alone recorded about 2 tokens a call. The prompt the model read is
 *  the sum of all three; the cache-read part is what was reused. Exported
 *  for unit testing. */
export function claudeCodeUsage(usage: ClaudeJsonResult['usage']): CliUsage {
  const fresh = usage?.input_tokens ?? 0
  const written = usage?.cache_creation_input_tokens ?? 0
  const read = usage?.cache_read_input_tokens ?? 0
  const thinking = usage?.output_tokens_details?.thinking_tokens ?? 0
  return {
    inputTokens: fresh + written + read,
    ...(read > 0 ? { cachedInputTokens: read } : {}),
    outputTokens: usage?.output_tokens ?? 0,
    ...(thinking > 0 ? { thinkingTokens: thinking } : {}),
  }
}

/** Parse the `--output-format json` payload into our provider response shape.
 *  Exported for unit testing. Throws on a malformed or error result. */
export function parseClaudeJson(stdout: string): ClaudeCodeReply {
  let parsed: ClaudeJsonResult
  try {
    parsed = JSON.parse(stdout) as ClaudeJsonResult
  } catch {
    throw new Error(
      `Claude Code returned output that wasn't valid JSON. First 300 chars:\n${stdout.slice(0, 300)}`,
    )
  }
  if (parsed.is_error) {
    throw new Error(parsed.result?.trim() || 'Claude Code reported an error with no detail.')
  }
  const text = typeof parsed.result === 'string' ? parsed.result : ''
  return {
    text,
    usage: claudeCodeUsage(parsed.usage),
    costUsd: parsed.total_cost_usd,
    ...(parsed.stop_reason === 'max_tokens' && { cutShort: true }),
  }
}

/** Usage-limit detection over the CLI's output.
 *
 *  Why pattern-matching: the CLI has no typed, documented error channel for
 *  subscription exhaustion. What IS documented (docs + issue tracker, verified
 *  2026-08): the `--output-format json` wrapper carries
 *  `{ is_error: true, result: "<human message>", api_error_status: 429 }`,
 *  and the message strings in the wild are "You've hit your limit · resets
 *  3:45pm", "You're out of extra usage…", the 429 rate-limit text, and the
 *  legacy "Claude AI usage limit reached|<epoch>". A machine-readable reset
 *  timestamp is NOT guaranteed in current output — parse the legacy epoch
 *  opportunistically, never rely on it.
 *
 *  Getting this wrong in the strict direction (limit classified as generic
 *  error) is exactly the pre-existing bug: a 5-hour-window expiry pauses the
 *  run as 'error' instead of 'quota', and the Resume banner tells the user
 *  something failed rather than that they're waiting on a reset. The loose
 *  direction (transient 429 classified as limit) costs one unnecessary
 *  pause that a single click resumes — so patterns lean inclusive. */
const USAGE_LIMIT_PATTERNS = [
  /you've hit your (usage )?limit/i,
  /you're out of extra usage/i,
  /usage limit reached/i,
  /rate.?limit(_error| reached|ed)?/i,
  /exceed your account'?s rate limit/i,
  /too many requests/i,
  /resource_exhausted/i,
]

/** Legacy CLI shape: "Claude AI usage limit reached|1754500000" (epoch s or ms). */
const LEGACY_RESET_EPOCH_RE = /limit reached\|(\d{10,13})/i

export type UsageLimitDetection = {
  limited: boolean
  /** ISO timestamp when the window resets, when the CLI included a
   *  machine-readable epoch. Usually absent on current CLI versions. */
  resetsAt: string | null
}

/** Detect a subscription usage-limit / rate-limit signal in any CLI output
 *  (stdout JSON `result` text, stderr, or a parse-error message). Exported
 *  for unit testing. */
export function detectUsageLimit(raw: string): UsageLimitDetection {
  if (!raw) return { limited: false, resetsAt: null }
  // Structured path: when the input is the CLI's JSON wrapper, only the
  // error message is a trustworthy signal. Pattern-matching the whole
  // payload would false-positive on GENERATED content that happens to
  // mention limits (the `result` field of a successful call is model
  // output). A non-error JSON wrapper is therefore never "limited".
  try {
    const parsed = JSON.parse(raw) as ClaudeJsonResult & { api_error_status?: number }
    if (typeof parsed === 'object' && parsed !== null) {
      if (!parsed.is_error) return { limited: false, resetsAt: null }
      const msg = parsed.result ?? ''
      if (parsed.api_error_status === 429) {
        return { limited: true, resetsAt: epochFrom(msg) }
      }
      const limited = USAGE_LIMIT_PATTERNS.some((re) => re.test(msg))
      return { limited, resetsAt: limited ? epochFrom(msg) : null }
    }
  } catch {
    /* not JSON — fall through to text patterns */
  }
  const limited = USAGE_LIMIT_PATTERNS.some((re) => re.test(raw))
  return { limited, resetsAt: limited ? epochFrom(raw) : null }
}

function epochFrom(text: string): string | null {
  const m = LEGACY_RESET_EPOCH_RE.exec(text)
  if (!m) return null
  const n = Number(m[1])
  const ms = m[1].length === 13 ? n : n * 1000
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** The CLI's context-overflow signal.
 *
 *  Worth separating from the generic failure path because the two need
 *  opposite responses from the user: a CLI failure is something to retry or
 *  re-authenticate, and this is something that will fail identically every
 *  time until less is sent. Undiagnosed, it reaches the user as several
 *  hundred bytes of truncated JSON whose one informative field —
 *  `terminal_reason` — is usually past the truncation point.
 *
 *  Matched on both the structured `terminal_reason` and the prose forms the
 *  API returns, since which one surfaces depends on CLI version. */
const PROMPT_TOO_LONG_PATTERNS = [
  /"terminal_reason"\s*:\s*"prompt_too_long"/i,
  /prompt is too long/i,
  /input length and `max_tokens` exceed context limit/i,
  /exceeds? the maximum (allowed )?(number of )?(input )?tokens/i,
]

export function isPromptTooLong(raw: string): boolean {
  if (!raw) return false
  return PROMPT_TOO_LONG_PATTERNS.some((re) => re.test(raw))
}

/** Say what was sent, and what to do about it. The character count is the
 *  only figure we can state without guessing at a tokenizer, and it is
 *  enough to make the scale of the problem obvious. */
export function promptTooLongMessage(promptChars: number, model: string): string {
  const approxTokens = Math.round(promptChars / 4)
  return [
    `The prompt was too long for ${model}: ${promptChars.toLocaleString()} characters (roughly ${approxTokens.toLocaleString()} tokens), which is past the model's context window.`,
    '',
    'This is almost always the Knowledge Base rather than the transcript — a',
    'large lore vault is sent with every chunk. In Settings → Pipeline tuning,',
    'turn on "Trim lore to what the session references" to send only the notes',
    'the session actually mentions.',
  ].join('\n')
}

/** The CLI's own error message, when stdout is its JSON wrapper. The wrapper
 *  is ~600 characters of usage counters with the one line that matters,
 *  `result`, near the end — so truncating the raw payload cuts off exactly
 *  what the user needs. Adds the fix for the failure that needs one: an
 *  expired sign-in, which no retry will clear. Exported for unit testing. */
export function cliErrorMessage(stdout: string): string | null {
  let parsed: ClaudeJsonResult & { terminal_reason?: string }
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.is_error) return null
  const msg = typeof parsed.result === 'string' ? parsed.result.trim() : ''
  if (!msg) return parsed.terminal_reason ? `the CLI stopped with "${parsed.terminal_reason}" and no message.` : null
  if (/authenticat|oauth|log ?in|credentials/i.test(msg)) {
    return `${msg}. Sign in again under Settings → Claude Code, then resume the run.`
  }
  return msg.slice(0, 600)
}

/** The CLI's own words when the request was declined. It is matched against
 *  the CLI's error message only: a reply may use the same words. */
const DECLINED_RE = /appears to violate our Usage Policy|unable to respond to this request/i

/** Whether a run ended because Claude declined, as the CLI reports it. */
export function isDeclined(stdout: string): boolean {
  try {
    const parsed = JSON.parse(stdout) as ClaudeJsonResult | null
    if (!parsed || typeof parsed !== 'object') return false
    return parsed.stop_reason === 'refusal' || (parsed.is_error === true && DECLINED_RE.test(parsed.result ?? ''))
  } catch {
    return false
  }
}

/** Build the child env with subscription-overriding keys stripped. Exported
 *  for unit testing the strip invariant. */
export function childEnvWithoutApiKeys(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return stripEnvKeys(env, ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'])
}

/** argv for one plain text completion. The call carries other people's
 *  transcript text, so it runs with no built-in tools, no MCP servers, no
 *  slash commands/skills, and no user or local settings (allow rules, hooks).
 *  The scratch cwd has no project settings either. An empty option value is
 *  how the CLI spells "none" for --tools and --setting-sources; under the
 *  Windows shell an empty argument vanishes and would swallow the next flag,
 *  so there it is passed as a literal pair of quotes. */
export function claudeCodeArgs(model: string, platform: NodeJS.Platform): string[] {
  const none = platform === 'win32' ? '""' : ''
  return [
    '-p', '--output-format', 'json', '--model', model,
    '--tools', none,
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--setting-sources', none,
  ]
}

/** The extra argv that hands the CLI a system-prompt file, or null when the
 *  path cannot be passed safely. The path is one the server made, never one a
 *  request named, and the file's contents never touch argv. Under the Windows
 *  shell the path is quoted (a temp folder can hold a space), and a path with
 *  a character cmd.exe still reads inside quotes (`"`, `%`, `!`, `^`, a
 *  control character) is refused: the caller then sends everything over stdin
 *  as before, losing only the cache. Exported for unit testing. */
export function systemPromptFileArgs(file: string, platform: NodeJS.Platform): string[] | null {
  if (platform !== 'win32') return ['--append-system-prompt-file', file]
  if (!/^[^"%!^\x00-\x1f]+$/u.test(file)) return null
  return ['--append-system-prompt-file', `"${file}"`]
}

/** Write the stable part of the prompt to a private temp file for one call.
 *  Resolves null when temp is not writable; the caller falls back to stdin. */
async function writeSystemPromptFile(system: string): Promise<{ file: string; remove: () => void } | null> {
  let dir: string | undefined
  const removeDir = (tmpDir: string) => void fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-tomes-claude-system-'))
    const file = path.join(dir, 'system.md')
    await fs.writeFile(file, system, { encoding: 'utf8', mode: 0o600 })
    const made = dir
    return { file, remove: () => removeDir(made) }
  } catch {
    // A write that failed part-way (a full disk) must not leave lore behind.
    if (dir) removeDir(dir)
    return null
  }
}

/** A Claude Code too old to know one of the options above refuses the whole
 *  call with "unknown option" on stderr. Recognising it lets the app say what
 *  fixes it rather than passing on the CLI's own parser message. Only stderr is
 *  checked: stdout holds the model's reply, which could contain any words. */
export function isUnknownCliOption(stderr: string): boolean {
  return /\bunknown option\b/i.test(stderr)
}

export const OUTDATED_CLI_MESSAGE =
  'Your Claude Code is older than Tusk’s Tomes needs: it does not recognise an option the app uses. Update it (run `claude update`), then run again.'

/** Read a finished run: its reply, or why there is none. */
function readExit(
  { code, signal, stdout, stderr }: CliExit,
  sent: { model: string; promptChars: number; systemFile: boolean },
): ClaudeCodeReply {
  // Usage-limit check runs on BOTH failure paths (non-zero exit, and
  // exit 0 with is_error JSON) — versions differ on which one a limit
  // hit takes. A typed limit lets the client provider mark the error as
  // quota exhaustion so the pipeline pauses as 'quota', not 'error'.
  const fromStdout = detectUsageLimit(stdout)
  const limitSignal = fromStdout.limited ? fromStdout : detectUsageLimit(stderr)
  const tooLong = () => new CliError('prompt_too_long', promptTooLongMessage(sent.promptChars, sent.model))
  if (isDeclined(stdout) || (code !== 0 && DECLINED_RE.test(stderr))) {
    throw new CliError('refused', cliErrorMessage(stdout) ?? 'Claude Code declined this request.')
  }
  if (code !== 0) {
    const detail =
      stderr.trim() || stdout.trim() || (signal ? `terminated by signal ${signal}` : `exit code ${code}`)
    if (limitSignal.limited) {
      throw new CliError('usage_limit', `Claude Code${LIMIT_REACHED}${detail.slice(0, 300)}`, limitSignal.resetsAt)
    }
    if (isPromptTooLong(stdout) || isPromptTooLong(stderr)) throw tooLong()
    if (isUnknownCliOption(stderr)) {
      // Sending the lore as a system-prompt file needs a recent CLI; say
      // which switch avoids it until the CLI is updated.
      throw new CliError(
        'cli_outdated',
        sent.systemFile
          ? `${OUTDATED_CLI_MESSAGE} Or turn off Settings → Pipeline tuning → Cache the lore on Claude Code.`
          : OUTDATED_CLI_MESSAGE,
      )
    }
    throw new CliError('failed', `Claude Code CLI failed: ${cliErrorMessage(stdout) ?? detail.slice(0, 600)}`)
  }
  try {
    return parseClaudeJson(stdout)
  } catch (err) {
    const msg = (err as Error).message
    if (isPromptTooLong(stdout) || isPromptTooLong(msg)) throw tooLong()
    const fromMessage = detectUsageLimit(msg)
    if (limitSignal.limited || fromMessage.limited) {
      throw new CliError(
        'usage_limit',
        `Claude Code${LIMIT_REACHED}${msg.slice(0, 300)}`,
        limitSignal.resetsAt ?? fromMessage.resetsAt,
      )
    }
    throw new CliError('failed', msg)
  }
}

/** Make one call. Rejects with a CliError, or with the signal's reason once
 *  it is aborted (the process is then stopped). */
export async function generateWithClaudeCode(req: ClaudeCodeRequest, own: OwnCall = {}): Promise<ClaudeCodeReply> {
  const { prompt, system, signal } = req
  const model = (req.model || 'sonnet').trim()
  if (!MODEL_RE.test(model)) throw new CliError('invalid_request', `Invalid model id: ${model}`)
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new CliError('invalid_request', 'Missing prompt in request body.')
  }
  if (system !== undefined && typeof system !== 'string') {
    throw new CliError('invalid_request', 'system must be a string.')
  }

  // argv contains only literals + the validated model — no untrusted text.
  // The composed prompt (system + cacheable + user) goes via stdin, so it
  // never touches the shell even under shell:true on Windows.
  //
  // KNOWN TRADEOFF: we deliberately do NOT pass `--system-prompt` (which
  // would replace the CLI's default coding-agent system prompt). Doing so
  // would mean putting the arbitrary app system prompt on argv, which is a
  // shell-injection risk under the Windows shell:true path. The cost is
  // that each call carries the CLI's default system-prompt overhead and a
  // coding-agent priming the chronicle phase doesn't need. The app's own
  // instructions ride in the stdin prompt and dominate, but if chronicle
  // voice ever degrades, the fix is a shell:false + resolved-binary path
  // that lets us pass `--system-prompt` safely cross-platform.
  //
  // The stable part of the prompt (`system`) is the exception that keeps
  // this rule: its TEXT goes into a private temp file the server creates,
  // and only that server-made path reaches argv (systemPromptFileArgs).
  // AUDIT: shell:true safe — literal inputs (model validated by MODEL_RE,
  // system-prompt path made here and charset-checked for cmd.exe)
  const args = claudeCodeArgs(model, process.platform)
  let stdinPrompt = prompt
  let systemFile: Awaited<ReturnType<typeof writeSystemPromptFile>> = null
  if (system) {
    systemFile = await writeSystemPromptFile(system)
    const extra = systemFile && systemPromptFileArgs(systemFile.file, process.platform)
    if (extra) {
      args.push(...extra)
    } else {
      // The same words in the same order, in one piece: today's call.
      systemFile?.remove()
      systemFile = null
      stdinPrompt = `${system}\n\n${prompt}`
    }
  }
  const sent = {
    model,
    promptChars: system ? system.length + 2 + prompt.length : prompt.length,
    systemFile: systemFile !== null,
  }

  return runCli({
    ...own,
    command: CLAUDE_COMMAND,
    label: 'Claude Code',
    args,
    env: childEnvWithoutApiKeys(process.env),
    sandboxDir: CLAUDE_SANDBOX_DIR,
    prompt: stdinPrompt,
    notFound: 'Claude Code CLI not found. Install it, then sign in under Settings → Claude Code with your Pro/Max plan.',
    signal,
    onGone: systemFile?.remove,
    read: (exit) => readExit(exit, sent),
  })
}
