// How Codex's answers are read. The calls themselves are driven through the
// route in ../routes/codex.test.ts and cli.golden.test.ts, and on real
// processes in cliCalls.test.ts.

import { describe, expect, it } from 'vitest'
import {
  childEnvWithoutOpenAiKeys,
  codexArgs,
  detectCodexUsageLimit,
  detectCodexUsageLimitInEvents,
  parseCodexJsonl,
  withoutSkillNames,
} from './codexCli.js'

const jl = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n')

describe('parseCodexJsonl', () => {
  it('extracts the last agent_message and the usage totals', () => {
    const out = parseCodexJsonl(
      jl(
        { type: 'thread.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: 'draft one' } },
        { type: 'item.completed', item: { type: 'agent_message', text: 'final text' } },
        { type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 34 } },
      ),
    )
    expect(out.text).toBe('final text')
    expect(out.usage).toEqual({ inputTokens: 12, outputTokens: 34 })
  })

  it('carries the cached and reasoning parts Codex reports', () => {
    const out = parseCodexJsonl(
      jl(
        { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } },
        {
          type: 'turn.completed',
          usage: {
            input_tokens: 24_000,
            cached_input_tokens: 18_000,
            cache_write_input_tokens: 0,
            output_tokens: 900,
            reasoning_output_tokens: 300,
          },
        },
      ),
    )
    expect(out.usage).toEqual({
      inputTokens: 24_000,
      cachedInputTokens: 18_000,
      outputTokens: 900,
      thinkingTokens: 300,
    })
  })

  it('never sets an earlier cached figure beside a later input total', () => {
    const out = parseCodexJsonl(
      jl(
        { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } },
        { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 80, output_tokens: 5 } },
        { type: 'turn.completed', usage: { input_tokens: 300, output_tokens: 9 } },
      ),
    )
    expect(out.usage).toEqual({ inputTokens: 300, outputTokens: 9 })
  })

  it('skips interleaved non-JSON noise', () => {
    const out = parseCodexJsonl(
      'spinner noise\n' +
        JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }),
    )
    expect(out.text).toBe('ok')
  })

  it('throws the error event message when no agent message arrived', () => {
    expect(() =>
      parseCodexJsonl(jl({ type: 'error', message: 'stream disconnected' })),
    ).toThrow(/stream disconnected/)
  })

  it('throws a clear error on wholly unparseable output', () => {
    expect(() => parseCodexJsonl('not json at all')).toThrow(/no parseable JSON/)
  })
})

describe('detectCodexUsageLimit', () => {
  it('flags the documented limit messages', () => {
    expect(detectCodexUsageLimit("You've hit your usage limit. Upgrade to Pro…or try again at Jul 19th, 2026 10:27 AM.")).toBe(true)
    expect(detectCodexUsageLimit("You've reached your workspace spend cap")).toBe(true)
    expect(detectCodexUsageLimit('You have reached your Codex usage limits for code reviews.')).toBe(true)
  })

  it('ignores ordinary failures', () => {
    expect(detectCodexUsageLimit('Not logged in. Run codex login.')).toBe(false)
    expect(detectCodexUsageLimit('')).toBe(false)
  })
})

describe('detectCodexUsageLimitInEvents', () => {
  it('matches error events but NEVER agent_message content', () => {
    // Model output discussing usage limits must not classify as exhaustion.
    expect(
      detectCodexUsageLimitInEvents(
        jl({ type: 'item.completed', item: { type: 'agent_message', text: 'The mage hit his usage limit of spells.' } }),
      ),
    ).toBe(false)
    expect(
      detectCodexUsageLimitInEvents(jl({ type: 'error', message: "You've hit your usage limit." })),
    ).toBe(true)
    expect(
      detectCodexUsageLimitInEvents(
        jl({ type: 'item.completed', item: { type: 'error', message: 'workspace spend cap reached' } }),
      ),
    ).toBe(true)
  })
})

describe('childEnvWithoutOpenAiKeys', () => {
  it('strips OPENAI_API_KEY, keeps others', () => {
    const out = childEnvWithoutOpenAiKeys({ OPENAI_API_KEY: 'sk-x', CODEX_API_KEY: 'x', PATH: '/bin' })
    expect(out.OPENAI_API_KEY).toBeUndefined()
    expect(out.CODEX_API_KEY).toBeUndefined()
    expect(out.PATH).toBe('/bin')
  })
})

describe('a Codex warning', () => {
  const warning = { type: 'item.completed', item: { type: 'error', severity: 'warning', message: 'Code Mode is unavailable: rate limit' } }

  it('is not a failure, and not a spent allowance', () => {
    const out = jl(warning, { type: 'item.completed', item: { type: 'agent_message', text: 'the reply' } })
    expect(parseCodexJsonl(out).text).toBe('the reply')
    expect(detectCodexUsageLimitInEvents(out)).toBe(false)
    expect(() => parseCodexJsonl(jl(warning))).toThrow('Codex completed without an agent message.')
  })
})

describe('codexArgs', () => {
  // That this really leaves Codex nothing to open a file with is proven on the
  // program itself, in codexTools.test.ts.
  it('reads none of the user’s settings, searches nothing and keeps no copy', () => {
    const args = codexArgs('default', ['--disable', 'shell_tool'])
    expect(args).toEqual(expect.arrayContaining(['--ephemeral', '--ignore-user-config', '--ignore-rules', 'web_search=disabled', '--disable', 'shell_tool']))
    expect(args.slice(args.indexOf('--sandbox'), args.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'read-only'])
  })

  it('names a model only when one is chosen, and reads the prompt from stdin', () => {
    expect(codexArgs('default', [])).not.toContain('--model')
    expect(codexArgs('listed-name', []).slice(-3)).toEqual(['--model', 'listed-name', '-'])
  })
})

describe('withoutSkillNames', () => {
  it('parts the sign from a name, and leaves sums of money alone', () => {
    expect(withoutSkillNames('$mine and [$my-skill](x), for $5, $1,200.50 or $ 3')).toBe('$ mine and [$ my-skill](x), for $5, $1,200.50 or $ 3')
  })
})
