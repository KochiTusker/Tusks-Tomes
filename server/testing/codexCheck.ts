// What Codex answers when Tomes asks what it can do, before its first call.
// For tests about the call itself.

const FEATURES = ['shell_tool', 'unified_exec', 'code_mode_host', 'view_image', 'apps', 'plugins', 'hooks']

/** The answer, or null when this is another question. `ignores` are features
 *  that stay on when they are switched off. */
export function codexCheckAnswer(
  args: readonly string[],
  { features = FEATURES, ignores = ['unified_exec'], servers = [] as string[], login = 'Logged in using ChatGPT', serversStayOn = false } = {},
): { code: number; stdout?: string; stderr?: string } | null {
  const isSwitch = (a?: string) => a === '--disable' || a === '-c'
  const asked = args.filter((a, i) => !isSwitch(a) && !isSwitch(args[i - 1])).join(' ')
  if (asked === 'mcp list --json') return { code: 0, stdout: JSON.stringify(servers.map((name) => ({ name, enabled: serversStayOn || !args.includes(`mcp_servers.${name}.enabled=false`) }))) }
  if (asked === 'login status') return { code: login ? 0 : 1, stderr: login || 'Not logged in' }
  if (asked !== 'features list') return null
  const line = (f: string) => `${f.padEnd(40)} under development  ${!args.includes(f) || ignores.includes(f)}`
  return { code: 0, stdout: `${features.map(line).join('\n')}\n` }
}
