// How a Claude Code call is spelled and how its answers are read. The calls
// themselves are driven through the route in ../routes/claudeCode.test.ts and
// cli.golden.test.ts, and on real processes in cliCalls.test.ts.

import { describe, expect, it } from 'vitest'
import {
  childEnvWithoutApiKeys,
  claudeCodeArgs,
  cliErrorMessage,
  detectUsageLimit,
  isPromptTooLong,
  parseClaudeJson,
  promptTooLongMessage,
  systemPromptFileArgs,
} from './claudeCodeCli.js'

describe('parseClaudeJson', () => {
  it('extracts text + usage + cost from a success payload', () => {
    const out = parseClaudeJson(
      JSON.stringify({
        type: 'result',
        is_error: false,
        result: 'the chronicle',
        usage: { input_tokens: 11, output_tokens: 22 },
        total_cost_usd: 0.0042,
      }),
    )
    expect(out).toEqual({
      text: 'the chronicle',
      usage: { inputTokens: 11, outputTokens: 22 },
      costUsd: 0.0042,
    })
  })

  // The usage block below has the field names Claude Code 2.1.353 printed
  // for a real `claude -p --output-format json` call (recorded 21 Dec 2026),
  // with the counts of a long prompt that mostly hit the prompt cache. Before
  // this was read in full, such a call was recorded as 2 tokens in.
  it('counts cached prompt tokens, not only the uncached remainder', () => {
    const out = parseClaudeJson(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        duration_ms: 41_210,
        result: 'the chronicle',
        total_cost_usd: 0.19,
        usage: {
          input_tokens: 2,
          cache_creation_input_tokens: 9_480,
          cache_read_input_tokens: 31_022,
          output_tokens: 2_315,
          output_tokens_details: { thinking_tokens: 412 },
          server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
          service_tier: 'standard',
          cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 9_480 },
        },
      }),
    )
    expect(out.usage).toEqual({
      inputTokens: 40_504,
      cachedInputTokens: 31_022,
      outputTokens: 2_315,
      thinkingTokens: 412,
    })
  })

  it('says when the model stopped at its limit', () => {
    const said = (stop_reason: string) => parseClaudeJson(JSON.stringify({ type: 'result', result: 'The axe rose and', stop_reason }))
    expect(said('max_tokens').cutShort).toBe(true)
    expect(said('end_turn')).not.toHaveProperty('cutShort')
  })

  it('defaults usage to zero when absent', () => {
    const out = parseClaudeJson(JSON.stringify({ result: 'x' }))
    expect(out.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
  })

  it('throws on is_error with the CLI message', () => {
    expect(() => parseClaudeJson(JSON.stringify({ is_error: true, result: 'usage limit reached' }))).toThrow(
      /usage limit reached/,
    )
  })

  it('throws on malformed JSON', () => {
    expect(() => parseClaudeJson('not json')).toThrow(/valid JSON/)
  })
})

describe('systemPromptFileArgs', () => {
  it('passes the path as one argument where no shell reads it', () => {
    expect(systemPromptFileArgs('/tmp/a b/system.md', 'linux')).toEqual(['--append-system-prompt-file', '/tmp/a b/system.md'])
  })
  it('quotes the path for the Windows shell, so a space in a temp folder is safe', () => {
    expect(systemPromptFileArgs('C:\\Users\\A B\\Temp\\x\\system.md', 'win32')).toEqual([
      '--append-system-prompt-file',
      '"C:\\Users\\A B\\Temp\\x\\system.md"',
    ])
  })
  it('refuses a path cmd.exe would still read inside quotes', () => {
    for (const bad of ['C:\\a"b\\s.md', 'C:\\%TEMP%\\s.md', 'C:\\a!b\\s.md', 'C:\\a^b\\s.md', 'C:\\a\nb']) {
      expect(systemPromptFileArgs(bad, 'win32')).toBeNull()
    }
  })
})

describe('childEnvWithoutApiKeys', () => {
  it('strips ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN, keeps others', () => {
    const out = childEnvWithoutApiKeys({
      ANTHROPIC_API_KEY: 'sk-ant-secret',
      ANTHROPIC_AUTH_TOKEN: 'tok',
      PATH: '/usr/bin',
    })
    expect(out.ANTHROPIC_API_KEY).toBeUndefined()
    expect(out.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(out.PATH).toBe('/usr/bin')
  })
})

describe('detectUsageLimit', () => {
  it('flags the documented JSON wrapper with api_error_status 429', () => {
    const out = detectUsageLimit(
      JSON.stringify({
        type: 'result',
        is_error: true,
        result: "This request would exceed your account's rate limit. Please try again later.",
        api_error_status: 429,
      }),
    )
    expect(out.limited).toBe(true)
  })

  it('flags the known human limit messages in plain text (stderr path)', () => {
    expect(detectUsageLimit("You've hit your limit · resets 3:45pm").limited).toBe(true)
    expect(detectUsageLimit("You're out of extra usage. Add more at claude.ai/settings/usage").limited).toBe(true)
    expect(detectUsageLimit('Claude AI usage limit reached|1754500000').limited).toBe(true)
  })

  it('parses the legacy reset epoch into ISO (seconds and millis)', () => {
    const secs = detectUsageLimit('Claude AI usage limit reached|1754500000')
    expect(secs.resetsAt).toBe(new Date(1754500000 * 1000).toISOString())
    const millis = detectUsageLimit('Claude AI usage limit reached|1754500000000')
    expect(millis.resetsAt).toBe(new Date(1754500000000).toISOString())
  })

  it('NEVER flags generated content inside a successful JSON payload', () => {
    // The result field of a success payload is MODEL OUTPUT. A chronicle
    // that happens to mention rate limits must not read as exhaustion.
    const out = detectUsageLimit(
      JSON.stringify({
        type: 'result',
        is_error: false,
        result: 'The wizard explained the rate limit on teleportation, a usage limit reached only by gods.',
      }),
    )
    expect(out.limited).toBe(false)
  })

  it('ignores ordinary failures', () => {
    expect(detectUsageLimit('Invalid API key · Please run /login').limited).toBe(false)
    expect(detectUsageLimit('').limited).toBe(false)
    expect(detectUsageLimit('terminated by signal SIGKILL').limited).toBe(false)
  })
})

describe('isPromptTooLong', () => {
  it('matches the structured terminal_reason the CLI wrapper carries', () => {
    const payload =
      '{"is_error":true,"duration_api_ms":0,"num_turns":1,' +
      '"stop_reason":"stop_sequence","terminal_reason":"prompt_too_long"}'
    expect(isPromptTooLong(payload)).toBe(true)
  })

  it('matches the prose forms the API returns', () => {
    expect(isPromptTooLong('prompt is too long: 781019 tokens > 200000 maximum')).toBe(true)
    expect(isPromptTooLong('input length and `max_tokens` exceed context limit')).toBe(true)
  })

  it('does not fire on an unrelated failure', () => {
    expect(isPromptTooLong('Claude Code CLI not found')).toBe(false)
    expect(isPromptTooLong('')).toBe(false)
  })

  it('is distinct from a usage limit — the two need opposite advice', () => {
    const limit = '{"is_error":true,"result":"You have hit your limit","api_error_status":429}'
    expect(isPromptTooLong(limit)).toBe(false)
    expect(detectUsageLimit(limit).limited).toBe(true)
  })
})

describe('promptTooLongMessage', () => {
  it('states the size that was sent and the setting that reduces it', () => {
    const msg = promptTooLongMessage(2_733_566, 'claude-opus-5')
    expect(msg).toContain('claude-opus-5')
    expect(msg).toContain('2,733,566')
    expect(msg).toContain('Trim lore to what the session references')
  })
})

describe('cliErrorMessage', () => {
  // The real wrapper puts ~600 characters of usage counters before `result`.
  const wrapper = (result: string) =>
    JSON.stringify({
      is_error: true,
      usage: { input_tokens: 0, output_tokens: 0, padding: 'x'.repeat(700) },
      terminal_reason: 'api_error',
      result,
    })

  it('surfaces the message that raw truncation would cut off', () => {
    expect(cliErrorMessage(wrapper('model not available on your plan'))).toBe(
      'model not available on your plan',
    )
  })

  it('tells the user to sign in again when the session has expired', () => {
    const msg = cliErrorMessage(
      wrapper('Failed to authenticate: OAuth session expired and could not be refreshed'),
    )
    expect(msg).toContain('OAuth session expired')
    expect(msg).toContain('Sign in again under Settings')
  })

  it('returns null for output that is not an error wrapper', () => {
    expect(cliErrorMessage('not json')).toBeNull()
    expect(cliErrorMessage(JSON.stringify({ is_error: false, result: 'ok' }))).toBeNull()
  })
})

describe('claudeCodeArgs', () => {
  const flags = (none: string) => [
    '-p', '--output-format', 'json', '--model', 'sonnet',
    '--tools', none,
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--setting-sources', none,
  ]
  it('passes a real empty string for "no tools / no setting sources" off Windows', () => {
    expect(claudeCodeArgs('sonnet', 'linux')).toEqual(flags(''))
    expect(claudeCodeArgs('sonnet', 'darwin')).toEqual(flags(''))
  })
  it('passes a literal pair of quotes on Windows so cmd.exe keeps the empty value', () => {
    expect(claudeCodeArgs('sonnet', 'win32')).toEqual(flags('""'))
  })
})
