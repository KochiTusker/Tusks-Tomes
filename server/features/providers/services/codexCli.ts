// One Codex call: a prompt in, the reply or a typed failure out. The twin of
// claudeCodeCli.ts, and like it free of any web request: the route
// (routes/codex.ts) and a run the server owns make exactly the same call.
//
// CLI contract (documented behaviour as of 2026-08; the add-on ships `wip`
// because parts of the non-interactive surface are under-documented):
//   - `codex exec --json` runs one non-interactive turn and emits
//     newline-delimited JSON events on stdout. The final assistant text is
//     the last `item.completed` event whose `item.type === 'agent_message'`.
//   - Errors surface as `{"type":"error","message":"…"}` events and/or a
//     non-zero exit.
//   - Usage-limit messages observed in the wild: "You've hit your usage
//     limit…", "You've reached your workspace spend cap", with a
//     human-readable (NOT machine-readable) reset time.
//   - `--sandbox read-only` + `--skip-git-repo-check` let the child run in a
//     neutral scratch cwd that is not a git repo, with no write access. The
//     sandbox still lets Codex read, so its tools are switched off too
//     (codexTools.ts).
//   - Auth: `codex login` (ChatGPT subscription). OPENAI_API_KEY is stripped
//     from the child env so the CLI can never silently bill API credit —
//     the whole point of the add-on is "bring your own subscription".

import os from 'node:os'
import path from 'node:path'
import { CliError, runCli, stripEnvKeys, type CliExit, type OwnCall } from '../../../platform/cliSubscription.js'
import { CODEX_NOT_FOUND, noTools, onThePlan, OUTDATED_CODEX_MESSAGE } from './codexTools.js'
import { LIMIT_REACHED, type CliUsage } from '../../../../shared/contracts/providers.js'

export const CODEX_COMMAND = 'codex'

/** Same shape as the Claude Code route: model is the only request-derived
 *  argv value, and it must survive shell:true on Windows. */
const MODEL_RE = /^[A-Za-z0-9._-]+$/

/** Neutral cwd for the child — never the repo root, so a prompt-injected
 *  tool call can't reach the project tree. Separate dir from the Claude
 *  sandbox to keep the two add-ons' disk footprints disjoint. */
export const CODEX_SANDBOX_DIR = path.join(os.tmpdir(), 'tusks-tomes-codex-sandbox')

type CodexRequest = { model?: string; prompt?: string; signal?: AbortSignal }

type CodexReply = { text: string; usage: CliUsage }

/** One line of `codex exec --json` output. Only the fields we consume. */
type CodexEvent = {
  type?: string
  message?: string
  item?: { type?: string; text?: string; message?: string; severity?: string }
  usage?: {
    input_tokens?: number
    cached_input_tokens?: number
    output_tokens?: number
    reasoning_output_tokens?: number
  }
}

/** Usage-limit patterns for the Codex CLI. Same philosophy as the Claude
 *  Code detector: the strict direction (limit → generic error) recreates
 *  the pause-as-'error' bug, the loose direction costs one resumable pause,
 *  so patterns lean inclusive. Reset times in Codex messages are
 *  human-readable only — there is no epoch to parse. */
const USAGE_LIMIT_PATTERNS = [
  /you've (hit|reached) your (usage|codex usage) limit/i,
  /usage limit/i,
  /workspace spend cap/i,
  /rate.?limit/i,
]

export function detectCodexUsageLimit(raw: string): boolean {
  if (!raw) return false
  return USAGE_LIMIT_PATTERNS.some((re) => re.test(raw))
}

/** An error in Codex's own words. */
class CodexSaid extends Error {}

/** Parse the JSONL event stream into { text, usage }. Exported for unit
 *  testing. Throws when the stream carries an error event and no final
 *  agent message — partial streams with a trailing error prefer the error. */
export function parseCodexJsonl(stdout: string): CodexReply {
  const lines = stdout.split(/\r?\n/).filter((l) => l.trim())
  let text = ''
  let usage: CliUsage = { inputTokens: 0, outputTokens: 0 }
  let lastError: string | null = null
  let sawParseableLine = false

  for (const line of lines) {
    let ev: CodexEvent
    try {
      ev = JSON.parse(line) as CodexEvent
    } catch {
      continue // interleaved non-JSON noise (progress spinners etc.)
    }
    if (typeof ev !== 'object' || ev === null) continue
    sawParseableLine = true
    if (ev.type === 'error' && typeof ev.message === 'string') {
      lastError = ev.message
      continue
    }
    if (ev.type === 'item.completed' && ev.item) {
      if (ev.item.type === 'agent_message' && typeof ev.item.text === 'string') {
        text = ev.item.text // last agent message wins
      }
      // A warning is not a failure: with its tools off, Codex opens with one.
      if (ev.item.type === 'error' && ev.item.severity !== 'warning' && typeof ev.item.message === 'string') {
        lastError = ev.item.message
      }
    }
    if (ev.usage) usage = codexUsage(ev.usage, usage)
  }

  if (!text.trim()) {
    if (lastError) throw new CodexSaid(lastError)
    if (!sawParseableLine) {
      throw new Error(
        `Codex returned no parseable JSON events. First 300 chars:\n${stdout.slice(0, 300)}`,
      )
    }
    throw new Error('Codex completed without an agent message.')
  }
  return { text, usage }
}

/** Codex's token counts in the shape every connection reports. Codex follows
 *  OpenAI's convention: `input_tokens` already includes the cached part and
 *  `output_tokens` already includes the reasoning part, so each is passed
 *  through and the parts are carried beside it. A later event replaces the
 *  earlier figures; a part it leaves out is kept only while the total it
 *  belongs to is unchanged, so an old cached figure is never set beside a
 *  new input total. */
function codexUsage(u: NonNullable<CodexEvent['usage']>, prev: CliUsage): CliUsage {
  const inputTokens = u.input_tokens ?? prev.inputTokens
  const outputTokens = u.output_tokens ?? prev.outputTokens
  const cachedSource = u.cached_input_tokens ?? (u.input_tokens === undefined ? prev.cachedInputTokens : 0)
  const thinkingSource = u.reasoning_output_tokens ?? (u.output_tokens === undefined ? prev.thinkingTokens : 0)
  const cached = Math.min(cachedSource ?? 0, inputTokens)
  const thinking = Math.min(thinkingSource ?? 0, outputTokens)
  return {
    inputTokens,
    ...(cached > 0 ? { cachedInputTokens: cached } : {}),
    outputTokens,
    ...(thinking > 0 ? { thinkingTokens: thinking } : {}),
  }
}

/** Strip subscription-overriding keys so the CLI always resolves to the
 *  user's `codex login` session, never API billing. Exported for tests. */
export function childEnvWithoutOpenAiKeys(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return stripEnvKeys(env, ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'])
}

/** Limit detection over the event stream: only ERROR events are matched —
 *  never agent_message text, which is model output and could legitimately
 *  discuss usage limits. */
export function detectCodexUsageLimitInEvents(stdout: string): boolean {
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const ev = JSON.parse(line) as CodexEvent
      if (typeof ev !== 'object' || ev === null) continue
      const msg =
        ev.type === 'error'
          ? ev.message
          : ev.type === 'item.completed' && ev.item?.type === 'error' && ev.item.severity !== 'warning'
            ? ev.item.message
            : undefined
      if (msg && detectCodexUsageLimit(msg)) return true
    } catch {
      continue
    }
  }
  return false
}

/** `$name` makes Codex add the user's own skill of that name to the prompt,
 *  even with skills off. A space after the sign stops that; a sum of money
 *  stays as it was. */
export const withoutSkillNames = (text: string): string => text.replace(/\$(?=\d*[^\s\d.,])/g, '$ ')

/** argv for one plain text completion: no web search, none of the user's own
 *  settings, rules, skills or MCP servers, no instructions from the folder it runs in,
 *  nothing to approve, and no copy of the transcript in Codex's history
 *  (`--ephemeral`). `off` switches off its tools (codexTools.ts). All of it is
 *  literals and checked names. Exported for unit testing. */
export function codexArgs(model: string, off: readonly string[]): string[] {
  return [
    'exec', '--json', '--sandbox', 'read-only', '--skip-git-repo-check',
    '--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents',
    '-c', 'approval_policy=never', '-c', 'web_search=disabled', '-c', 'project_doc_max_bytes=0',
    '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false',
    ...off,
    ...(model === 'default' ? [] : ['--model', model]),
    '-',
  ]
}

/** The last thing Codex itself called an error. Its stderr is mostly a log. */
function lastErrorEvent(stdout: string): string | undefined {
  try {
    parseCodexJsonl(stdout)
  } catch (err) {
    if (err instanceof CodexSaid) return err.message
  }
  return undefined
}

/** Codex's own words when a request was declined, in its error events only. */
const DECLINED_RE = /violating our usage policy|\binvalid_prompt\b|\bcontent_filter\b|\bcontent_policy_violation\b/i

/** Read a finished run: its reply, or why there is none. */
function readExit({ code, signal, stdout, stderr }: CliExit): CodexReply {
  const said = lastErrorEvent(stdout)
  // Codex sends such a request again itself, so its log can hold one that came
  // to nothing: only the error it gave up on counts.
  const tooFast = /too many requests/i.test(said ?? stderr)
  const limited = tooFast || detectCodexUsageLimit(stderr) || detectCodexUsageLimitInEvents(stdout)
  if (said && DECLINED_RE.test(said)) throw new CliError('refused', `Codex declined this request: ${said.slice(0, 300)}`)
  if (code !== 0) {
    // Only stderr: stdout holds the model's reply, which could be any words.
    if (/^(error: unexpected argument|Error: unknown (feature flag|configuration field))/im.test(stderr)) throw new CliError('cli_outdated', OUTDATED_CODEX_MESSAGE)
    const detail =
      said || stderr.trim() || stdout.trim() || (signal ? `terminated by signal ${signal}` : `exit code ${code}`)
    if (limited) throw new CliError('usage_limit', `Codex${LIMIT_REACHED}${detail.slice(0, 300)}`)
    throw new CliError('failed', `Codex CLI failed: ${detail.slice(0, 600)}`)
  }
  try {
    return parseCodexJsonl(stdout)
  } catch (err) {
    const msg = (err as Error).message
    if (limited || detectCodexUsageLimit(msg)) {
      throw new CliError('usage_limit', `Codex${LIMIT_REACHED}${msg.slice(0, 300)}`)
    }
    throw new CliError('failed', msg)
  }
}

/** Make one call. Rejects with a CliError, or with the signal's reason once
 *  it is aborted (the process is then stopped). */
export async function generateWithCodex(req: CodexRequest, own: OwnCall = {}): Promise<CodexReply> {
  const { prompt, signal } = req
  const model = (req.model || 'default').trim()
  if (!MODEL_RE.test(model)) throw new CliError('invalid_request', `Invalid model id: ${model}`)
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new CliError('invalid_request', 'Missing prompt in request body.')
  }

  // The prompt goes via stdin (positional `-`), so it never touches the shell
  // even under the Windows shell:true path.
  const env = childEnvWithoutOpenAiKeys(process.env)
  const off = await noTools(env)
  await onThePlan(env)
  return runCli({
    ...own,
    command: CODEX_COMMAND,
    label: 'Codex',
    args: codexArgs(model, off),
    env,
    sandboxDir: CODEX_SANDBOX_DIR,
    prompt: withoutSkillNames(prompt),
    notFound: CODEX_NOT_FOUND,
    signal,
    read: readExit,
  })
}
