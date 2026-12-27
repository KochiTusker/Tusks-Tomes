// What the Codex on this computer could do besides write, and that it is all
// off. A call carries other people's transcript text, and words in it can steer
// a model, so Codex gets nothing it could open a file, run a command or reach
// the web with. Codex's features and their names change between versions, so
// Codex itself is asked, and one that cannot turn them off is not started.

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { CliError, probeCliVersion } from '../../../platform/cliSubscription.js'

/** Codex's features that are tools, or that load some. */
const TOOLS = [
  'shell_tool', 'unified_exec', 'code_mode_host', 'view_image',
  'apps', 'plugins', 'hooks', 'multi_agent', 'image_generation', 'browser_use', 'browser_use_external',
  'browser_use_full_cdp_access', 'computer_use', 'in_app_browser', 'goals', 'memories', 'remote_plugin',
  'skill_mcp_dependency_install', 'tool_suggest', 'shell_snapshot', 'sleep_tool',
  // Not a tool: with no internet it would keep trying for minutes and say nothing.
  'unbounded_connection_retries',
]
/** The ones that read files or run commands. Codex must say each is off
 *  (`unified_exec` stays on in its list, but is nothing without `shell_tool`). */
const MUST_BE_OFF = ['shell_tool', 'code_mode_host', 'view_image']

export const CODEX_NOT_FOUND = 'Codex CLI not found. Install it, then sign in under Settings → Codex with your ChatGPT plan.'

export const OUTDATED_CODEX_MESSAGE =
  'Tomes could not switch off the tools of the Codex on this computer, so it did not start it. Install or update Codex (run `npm install -g @openai/codex`) and Tomes, then run again.'

const SIGNED_OUT = "Codex isn't signed in. Sign in with your ChatGPT plan in Settings, under AI and models, then try again."
const KEY_NOT_PLAN =
  'Codex is signed in with an OpenAI API key, which is billed for every call, so Tomes did not start it. In Settings, under AI and models, sign out of Codex and sign in with your ChatGPT plan.'

const SERVERS_STAY_ON =
  "This computer's own Codex settings give it tools (MCP servers) that Tomes can't switch off, so it did not start it. Ask whoever manages this computer, or choose another AI in Settings."

const outdated = () => new CliError('cli_outdated', OUTDATED_CODEX_MESSAGE)

/** Codex's answer to a short question, asked with none of the user's own
 *  settings, so that what it reports is what it does in a call. */
async function ask(args: string[], env: NodeJS.ProcessEnv, refused = outdated): Promise<string> {
  let ran = false
  let answer: string | null = null
  const read = (code: number | null, out: string, errors: string) => {
    ran = true
    // `login status` answers on stderr, where other questions get warnings.
    answer = code === 0 ? out || errors : null
    return answer
  }
  const probe = () => probeCliVersion('codex', read, args, env)
  let outcome = await probe()
  // A long run asks many times, and a busy computer can be slow once.
  if (outcome.kind === 'unknown') outcome = await probe()
  if (outcome.kind === 'unknown') {
    throw new CliError('could_not_start', `Tomes couldn't check the Codex on this computer (${outcome.reason}), so it did not start it. Try again.`)
  }
  if (!ran) throw new CliError('could_not_start', CODEX_NOT_FOUND)
  if (answer === null) throw refused()
  return answer
}

/** `codex features list`: a name, its stage in words, then true or false. */
function featuresFrom(out: string): Map<string, boolean> {
  return new Map([...out.matchAll(/^(\w+)\s.*\b(true|false)\s*$/gm)].map((m) => [m[1], m[2] === 'true']))
}

/** The MCP servers Codex would start, from settings for the whole computer. */
function serversFrom(out: string): { name: string; enabled: boolean }[] {
  try {
    const servers = JSON.parse(out) as { name: string; enabled: boolean }[]
    // A name goes on the command line, which on Windows is a shell's.
    if (servers.every((s) => /^[A-Za-z0-9_-]+$/.test(s.name))) return servers
  } catch {
    // Not a list: the same answer as a name that cannot be used.
  }
  throw outdated()
}

/** Those settings apply whatever a call says, so each server is turned off by
 *  name. Some settings outrank even that, so Codex is asked again. */
async function serversOff(env: NodeJS.ProcessEnv): Promise<string[]> {
  const list = ['mcp', 'list', '--json']
  const off = serversFrom(await ask(list, env)).flatMap((s) => ['-c', `mcp_servers.${s.name}.enabled=false`])
  if (off.length > 0 && serversFrom(await ask([...off, ...list], env)).some((s) => s.enabled !== false)) {
    throw new CliError('failed', SERVERS_STAY_ON)
  }
  return off
}

async function check(callEnv: NodeJS.ProcessEnv): Promise<string[]> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-tomes-codex-check-'))
  const env = { ...callEnv, CODEX_HOME: home }
  try {
    const known = featuresFrom(await ask(['features', 'list'], env))
    const off = TOOLS.filter((t) => known.has(t)).flatMap((t) => ['--disable', t])
    const [now, servers] = await Promise.all([ask([...off, 'features', 'list'], env), serversOff(env)])
    const left = featuresFrom(now)
    if (MUST_BE_OFF.some((t) => left.get(t) !== false)) throw outdated()
    return [...off, ...servers]
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
}

/** Is Codex signed in with a ChatGPT plan? It can also hold an OpenAI API key,
 *  which is billed for every call, so only an answer that names the plan will
 *  do. Codex is asked; its login file is never read. */
async function checkPlan(env: NodeJS.ProcessEnv): Promise<void> {
  const answer = await ask(['login', 'status'], env, () => new CliError('failed', SIGNED_OUT))
  if (/api key/i.test(answer)) throw new CliError('failed', KEY_NOT_PLAN)
  if (!/chatgpt/i.test(answer)) throw new CliError('failed', SIGNED_OUT)
}

/** Asks once a minute: long enough for the calls that start together, short
 *  enough to notice an update. A failure is not kept, and `fresh` asks now. */
function onceAMinute<T>(check: (env: NodeJS.ProcessEnv) => Promise<T>): (env: NodeJS.ProcessEnv, fresh?: boolean) => Promise<T> {
  let kept: { answer: Promise<T>; at: number } | null = null
  return (env, fresh = false) => {
    if (!fresh && kept && Date.now() - kept.at < 60_000) return kept.answer
    const mine = { answer: check(env), at: Date.now() }
    kept = mine
    mine.answer.catch(() => {
      if (kept === mine) kept = null
    })
    return mine.answer
  }
}

/** The arguments that leave this computer's Codex with no tools. Rejects with
 *  a CliError when that cannot be made sure of. `env` is the call's own. */
export const noTools = onceAMinute(check)

/** Rejects with a CliError unless a call would go on the user's ChatGPT plan. */
export const onThePlan = onceAMinute(checkPlan)
