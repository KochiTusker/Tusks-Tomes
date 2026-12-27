// Tests for the Codex subscription router — the Codex
// twin of claudeCode.test.ts. The CLI is not assumed to be installed:
// every test drives the route through the shared spawn mock, so what's
// pinned here is the route's contract, not the CLI binary.
//
// Key invariants:
//   - OPENAI_API_KEY is stripped from the child env so the CLI always
//     resolves to the user's `codex login` session, never API billing.
//   - `codex exec --json` JSONL streams parse into { text, usage }; the
//     LAST agent_message wins.
//   - Usage-limit output classifies as a typed 429 (code: 'usage_limit')
//     so the client provider can pause the run as 'quota', not 'error'.
//   - The prompt travels via stdin (positional '-'), never argv.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockSpawn, resetSpawnMock, spawnCalls, whenCommand, type SpawnResult } from '../../../testing/spawnMock.js'
import { codexCheckAnswer } from '../../../testing/codexCheck.js'
import { withRouter } from '../../../testing/httpFixture.js'

vi.mock('node:child_process', () => mockSpawn())

beforeEach(() => resetSpawnMock())

/** Codex answers the check before a call as usual, and the call as told. */
const whenCodex = (reply: () => SpawnResult) =>
  whenCommand('codex', (call) => codexCheckAnswer(call.args) ?? reply())

const jl = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n')

describe('POST /generate', () => {
  const savedKey = process.env.OPENAI_API_KEY
  beforeEach(() => {
    // Deliberately not in `sk-…` form: the assertion only cares that the
    // value is REMOVED, so a credential-shaped fixture buys nothing.
    process.env.OPENAI_API_KEY = 'dummy-openai-value-should-be-stripped'
    return () => {
      if (savedKey === undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY = savedKey
    }
  })

  it('returns text + usage, strips the API key, keeps the prompt off argv', async () => {
    whenCodex(() => ({
      code: 0,
      stdout: jl(
        { type: 'item.completed', item: { type: 'agent_message', text: 'grounded text' } },
        { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 7 } },
      ),
    }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'secret prompt content' }),
      })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.text).toBe('grounded text')
      expect(json.usage).toEqual({ inputTokens: 5, outputTokens: 7 })
    })
    const call = spawnCalls().find((c) => c.args[0] === 'exec')
    expect(call).toBeTruthy()
    expect(call?.options.env?.OPENAI_API_KEY).toBeUndefined()
    expect(call?.args).toContain('exec')
    expect(call?.args).toContain('--json')
    expect(call?.args).toContain('--sandbox')
    expect(call?.args.join(' ')).not.toContain('secret prompt content')
    // Neutral sandbox cwd, never the repo root.
    expect(String(call?.options.cwd)).toContain('tusks-tomes-codex-sandbox')
  })

  it("omits --model entirely for the 'default' id", async () => {
    whenCodex(() => ({
      code: 0,
      stdout: jl({ type: 'item.completed', item: { type: 'agent_message', text: 'x' } }),
    }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'default', prompt: 'hello' }),
      })
    })
    const call = spawnCalls().find((c) => c.args[0] === 'exec')
    expect(call?.args).not.toContain('--model')
  })

  it('rejects an invalid model id with 400', async () => {
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'bad model; rm -rf', prompt: 'hello' }),
      })
      expect(res.status).toBe(400)
    })
  })

  it('classifies limit text on stderr as 429 usage_limit', async () => {
    whenCodex(() => ({
      code: 1,
      stderr: "You've hit your usage limit. Upgrade to Pro, or try again at Jul 19th, 2026 10:27 AM.",
    }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'hello' }),
      })
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.code).toBe('usage_limit')
    })
  })

  it('classifies a limit error EVENT on stdout as 429 even at exit 0', async () => {
    whenCodex(() => ({
      code: 0,
      stdout: jl({ type: 'error', message: "You've reached your workspace spend cap" }),
    }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'hello' }),
      })
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.code).toBe('usage_limit')
    })
  })

  it.each([
    [422, 'refused', { type: 'error', message: 'Invalid prompt: your prompt was flagged as potentially violating our usage policy.' }],
    [422, 'refused', { type: 'error', message: 'Incomplete response returned, reason: content_filter' }],
    [200, undefined, { type: 'item.completed', item: { type: 'agent_message', text: 'He was violating our usage policy, said the guard.' } }],
  ])('answers %i (%s) when Codex reports %j', async (status, code, event) => {
    whenCodex(() => ({ code: status === 200 ? 0 : 1, stdout: jl(event) }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'hello' }),
      })
      expect(res.status).toBe(status)
      expect(((await res.json()) as { code?: string }).code).toBe(code)
    })
  })

  it('surfaces ordinary non-zero exits as 502', async () => {
    whenCodex(() => ({ code: 1, stderr: 'Not logged in. Run codex login.' }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'hello' }),
      })
      expect(res.status).toBe(502)
      const json = await res.json()
      expect(json.error).toMatch(/login/i)
    })
  })

  it('returns 502 instead of crashing when the CLI closes stdin early', async () => {
    // Regression: stdin.write() flushes ASYNCHRONOUSLY for prompts this size,
    // so a CLI that exits before draining emits 'error' on the stream. With no
    // listener that is an uncaught exception which kills the whole server —
    // and the surrounding try/catch only ever caught synchronous throws.
    const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })
    whenCodex(() => ({ code: 0, stdinError: epipe }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'x'.repeat(50_000) }),
      })
      expect(res.status).toBe(502)
      expect((await res.json()).error).toMatch(/closed its input|EPIPE/i)
    })
  })

  it('reports a clear message when the CLI is missing (ENOENT)', async () => {
    const err = new Error('spawn codex ENOENT') as NodeJS.ErrnoException
    err.code = 'ENOENT'
    whenCodex(() => ({ code: -1, emitError: err }))
    const { codexRouter } = await import('./codex.js')
    await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-codex', prompt: 'hello' }),
      })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toMatch(/not found|codex login/i)
    })
  })
})

describe('sign-in and sign-out from Settings', () => {
  it('starts `codex login --device-auth` without API keys, and signs out with `codex logout`', async () => {
    process.env.OPENAI_API_KEY = 'dummy-openai-value-should-be-stripped'
    try {
      whenCommand('codex', () => ({ code: 0, stdout: '' }))
      const { codexRouter } = await import('./codex.js')
      await withRouter('/api/codex', codexRouter(), async (baseUrl) => {
        expect(await (await fetch(`${baseUrl}/sign-in`)).json()).toEqual({ state: 'idle' })
        expect((await fetch(`${baseUrl}/sign-in`, { method: 'POST' })).status).toBe(200)
        // Codex takes no pasted code, so there is no route for one.
        expect((await fetch(`${baseUrl}/sign-in/code`, { method: 'POST' })).status).toBe(404)
        expect(await (await fetch(`${baseUrl}/sign-in`, { method: 'DELETE' })).json()).toEqual({ state: 'idle' })
        expect((await fetch(`${baseUrl}/sign-out`, { method: 'POST' })).status).toBe(200)
      })
      const call = spawnCalls().find((c) => c.args.join(' ') === 'login --device-auth')
      expect(call?.command).toBe('codex')
      expect(call?.options.env?.OPENAI_API_KEY).toBeUndefined()
      expect(spawnCalls().some((c) => c.command === 'codex' && c.args.join(' ') === 'logout')).toBe(true)
    } finally {
      delete process.env.OPENAI_API_KEY
    }
  })

  it('is signed in only when Codex names a ChatGPT plan, and asks again after a sign-in', async () => {
    const { codexStatus } = await import('./codex.js')
    const status = async (login: string) => {
      whenCommand('codex', (call) => codexCheckAnswer(call.args, { login }) ?? { code: 0, stdout: 'codex-cli 0.179.0' })
      return (await codexStatus(true)).authenticated
    }
    expect(await status('Logged in using ChatGPT')).toBe(true)
    expect(await status('Logged in using an API key - ***')).toBe(false)
    expect(await status('')).toBe(false)
    expect(await status('Logged in using ChatGPT')).toBe(true)
  })

  it('says in the status when Sign in installs Codex first (Docker)', async () => {
    whenCommand('codex', () => ({ code: 0, stdout: 'codex-cli 0.179.0' }))
    const { codexStatus } = await import('./codex.js')
    expect(await codexStatus(true)).not.toHaveProperty('installsOnSignIn')
    process.env.TUSKS_CLI_FETCH = 'tomes-fetch'
    try {
      expect((await codexStatus(true)).installsOnSignIn).toBe(true)
    } finally {
      delete process.env.TUSKS_CLI_FETCH
    }
  })
})

describe('what Codex must switch off before it is started', () => {
  const generate = async (calls = 1) => {
    vi.resetModules()
    const { codexRouter } = await import('./codex.js')
    return withRouter('/api/codex', codexRouter(), (baseUrl) =>
      Promise.all(Array.from({ length: calls }, async () => {
        const res = await fetch(`${baseUrl}/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'p' }),
        })
        return { status: res.status, body: await res.json() }
      })),
    )
  }
  const codexWith = (what: Parameters<typeof codexCheckAnswer>[1]) =>
    whenCommand('codex', (call) =>
      codexCheckAnswer(call.args, what) ?? { code: 0, stdout: jl({ type: 'item.completed', item: { type: 'agent_message', text: 'the reply' } }) })
  const starts = () => spawnCalls().filter((c) => c.args[0] === 'exec')
  const FILES = ['shell_tool', 'code_mode_host', 'view_image']

  it('names only the tools this Codex has, and checks once for calls that start together', async () => {
    codexWith({ features: [...FILES, 'plugins'] })
    expect((await generate(3)).map((r) => r.body.text)).toEqual(['the reply', 'the reply', 'the reply'])
    expect(starts()).toHaveLength(3)
    expect(spawnCalls()).toHaveLength(7)
    expect(starts()[0].args.filter((_, i, all) => all[i - 1] === '--disable')).toEqual([...FILES, 'plugins'])
  })

  it.each(FILES)('does not start a Codex that keeps %s on, or no longer lists it', async (feature) => {
    for (const what of [{ ignores: [feature] }, { features: FILES.filter((f) => f !== feature) }]) {
      codexWith(what)
      const [{ status, body }] = await generate()
      expect(status).toBe(502)
      expect(body.error).toContain('update Codex')
    }
    expect(starts()).toEqual([])
  })

  it('turns off the MCP servers this computer gives every user, and stops at a name it cannot write', async () => {
    codexWith({ servers: ['files'] })
    await generate()
    expect(starts()[0].args).toContain('mcp_servers.files.enabled=false')
    codexWith({ servers: ['files'], serversStayOn: true })
    expect((await generate())[0].body.error).toContain("tools (MCP servers) that Tomes can't switch off")
    codexWith({ servers: ['a & b'] })
    expect((await generate())[0].body.error).toContain('update Codex')
    expect(starts()).toHaveLength(1)
  })

  it.each([
    ['', "Codex isn't signed in"],
    ['API key configured - ***', 'billed for every call'],
    ['Something new', "Codex isn't signed in"],
  ])('does not start one whose sign-in is %j', async (login, says) => {
    codexWith({ login })
    const [{ status, body }] = await generate()
    expect(status).toBe(502)
    expect(body.error).toContain(says)
    expect(starts()).toEqual([])
  })

  it('does not start one too old to be asked, or for the other switches', async () => {
    whenCommand('codex', () => ({ code: 2, stderr: "error: unrecognized subcommand 'features'" }))
    expect((await generate())[0].body.error).toContain('update Codex')
    for (const stderr of ["error: unexpected argument '--ignore-rules' found", 'Error: unknown configuration field `skills` for -c/--config.']) {
      whenCodex(() => ({ code: 1, stderr }))
      expect((await generate())[0].body.error).toContain('update Codex')
    }
  })

  it('asks again when one answer does not come, and gives up after the second', async () => {
    let failures = 1
    const flaky = () =>
      whenCommand('codex', (call) => {
        if (failures-- > 0) return { code: -1, emitError: new Error('spawn EAGAIN') }
        return codexCheckAnswer(call.args) ?? { code: 0, stdout: jl({ type: 'item.completed', item: { type: 'agent_message', text: 'the reply' } }) }
      })
    flaky()
    expect((await generate())[0].body.text).toBe('the reply')
    failures = 2
    flaky()
    expect((await generate())[0].body.error).toContain("couldn't check the Codex on this computer")
    expect(starts()).toHaveLength(1)
  })
})
