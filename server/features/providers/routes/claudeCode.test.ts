// Tests for the Claude Code subscription router.
//
// Key invariants:
//   - ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN are stripped from the child
//     env so the CLI always resolves to the user's subscription, never a
//     stray API key (which would silently bill the API).
//   - A non-zero exit / is_error / malformed JSON surface as actionable
//     HTTP errors rather than an empty 200.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockSpawn, resetSpawnMock, spawnCalls, whenCommand } from '../../../testing/spawnMock.js'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { claudeCodeArgs } from '../services/claudeCodeCli.js'
import { withRouter } from '../../../testing/httpFixture.js'

vi.mock('node:child_process', () => mockSpawn())

beforeEach(() => resetSpawnMock())

describe('POST /generate', () => {
  const savedKey = process.env.ANTHROPIC_API_KEY
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-be-stripped'
  })
  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = savedKey
  })

  it('returns text + usage and strips the API key from the child env', async () => {
    whenCommand('claude', () => ({
      code: 0,
      stdout: JSON.stringify({
        result: 'grounded text',
        usage: { input_tokens: 5, output_tokens: 7 },
        total_cost_usd: 0.01,
      }),
    }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.text).toBe('grounded text')
      expect(json.usage).toEqual({ inputTokens: 5, outputTokens: 7 })
    })
    const call = spawnCalls().find((c) => c.command === 'claude')
    expect(call).toBeTruthy()
    expect(call?.options.env?.ANTHROPIC_API_KEY).toBeUndefined()
    // The model is the only req-derived argv value; prompt goes via stdin.
    expect(call?.args).toContain('--output-format')
    expect(call?.args).toContain('sonnet')
    expect(call?.args).toEqual(claudeCodeArgs('sonnet', process.platform))
    // Hardening: the child runs in a neutral sandbox cwd, never the repo root,
    // so a prompt-injected tool call can't reach the project tree.
    expect(call?.options.cwd).toBeTruthy()
    expect(String(call?.options.cwd)).toContain('tusks-tomes-claude-sandbox')
    expect(String(call?.options.cwd)).not.toBe(process.cwd())
  })

  it('hands the stable part over as a system-prompt file, never on argv, and removes the file', async () => {
    let seenFile = ''
    let seenText = ''
    whenCommand('claude', (call) => {
      const i = call.args.indexOf('--append-system-prompt-file')
      seenFile = String(call.args[i + 1]).replace(/^"|"$/g, '')
      seenText = readFileSync(seenFile, 'utf8')
      return { code: 0, stdout: JSON.stringify({ result: 'ok', usage: { input_tokens: 1, output_tokens: 1 } }) }
    })
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', system: 'LORE; rm -rf "$HOME" & echo %PATH%', prompt: 'chunk one' }),
      })
      expect(res.status).toBe(200)
    })
    const call = spawnCalls().find((c) => c.command === 'claude')
    expect(seenText).toBe('LORE; rm -rf "$HOME" & echo %PATH%')
    expect(call?.args.join(' ')).not.toContain('LORE')
    expect(call?.args.slice(0, claudeCodeArgs('sonnet', process.platform).length)).toEqual(
      claudeCodeArgs('sonnet', process.platform),
    )
    // Only the per-chunk part goes over stdin.
    expect(call?.stdin).toBe('chunk one')
    // The file is gone once the CLI has finished.
    await new Promise((r) => setTimeout(r, 20))
    expect(existsSync(seenFile)).toBe(false)
  })

  it('sends everything in one piece over stdin when the path cannot be passed safely', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const tmp = process.env.TMP
    const tmpdir = process.env.TMPDIR
    // A temp folder cmd.exe would still read inside quotes.
    process.env.TMPDIR = process.env.TMP = `${os.tmpdir()}/100%`
    mkdirSync(process.env.TMPDIR, { recursive: true })
    Object.defineProperty(process, 'platform', { value: 'win32' })
    try {
      whenCommand('claude', () => ({ code: 0, stdout: JSON.stringify({ result: 'ok', usage: {} }) }))
      const { claudeCodeRouter } = await import('./claudeCode.js')
      await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
        const res = await fetch(`${baseUrl}/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'sonnet', system: 'LORE', prompt: 'chunk one' }),
        })
        expect(res.status).toBe(200)
      })
    } finally {
      Object.defineProperty(process, 'platform', platform)
      if (tmp === undefined) delete process.env.TMP
      else process.env.TMP = tmp
      if (tmpdir === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = tmpdir
    }
    const call = spawnCalls().find((c) => c.command === 'claude')
    expect(call?.args).not.toContain('--append-system-prompt-file')
    expect(call?.stdin).toBe('LORE\n\nchunk one')
  })

  it('names the switch when a CLI too old for the system-prompt file refuses it', async () => {
    whenCommand('claude', () => ({ code: 1, stderr: "error: unknown option '--append-system-prompt-file'" }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', system: 'LORE', prompt: 'chunk one' }),
      })
      expect(res.status).toBe(502)
      expect((await res.json()).error).toMatch(/Cache the lore on Claude Code/)
    })
  })

  it('rejects a system part that is not text', async () => {
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', system: ['x'], prompt: 'hello' }),
      })
      expect(res.status).toBe(400)
    })
    expect(spawnCalls().length).toBe(0)
  })

  it('does NOT kill a slow child when the request body stream closes early (regression)', async () => {
    // The request's own 'close' fires ~immediately after express.json()
    // consumes the body — long before a real `claude -p` (seconds) finishes.
    // A 60ms-delayed child stands in for that latency; the route must still
    // return the result, proving abort detection keys off res (writableEnded)
    // and not the spurious early request-close.
    whenCommand('claude', () => ({
      code: 0,
      stdout: JSON.stringify({ result: 'slow but done', usage: { input_tokens: 1, output_tokens: 1 } }),
      delayMs: 60,
    }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(200)
      expect((await res.json()).text).toBe('slow but done')
    })
  })

  it('rejects an invalid model id with 400', async () => {
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet; rm -rf /', prompt: 'hello' }),
      })
      expect(res.status).toBe(400)
    })
    expect(spawnCalls().length).toBe(0)
  })

  it('rejects a missing prompt with 400', async () => {
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet' }),
      })
      expect(res.status).toBe(400)
    })
  })

  it('tells the user to update when the CLI is too old for the options it is given', async () => {
    whenCommand('claude', () => ({ code: 1, stderr: "error: unknown option '--tools'" }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(502)
      const json = await res.json()
      expect(json.code).toBe('cli_outdated')
      expect(json.error).toMatch(/claude update/)
    })
  })

  it('surfaces a non-zero exit as 502 with stderr detail', async () => {
    whenCommand('claude', () => ({ code: 1, stderr: 'Invalid API key · Please run /login' }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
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
    whenCommand('claude', () => ({ code: 0, stdinError: epipe }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'x'.repeat(50_000) }),
      })
      expect(res.status).toBe(502)
      expect((await res.json()).error).toMatch(/closed its input|EPIPE/i)
    })
  })

  it('reports a clear message when the CLI is missing (ENOENT)', async () => {
    const err = new Error('spawn claude ENOENT') as NodeJS.ErrnoException
    err.code = 'ENOENT'
    whenCommand('claude', () => ({ code: -1, emitError: err }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(500)
      const json = await res.json()
      expect(json.error).toMatch(/not found|claude login/i)
    })
  })
})

// ── Usage-limit classification ──────────────────────────────────────
// A 5-hour-window expiry mid-run must pause the pipeline as 'quota', not
// 'error'. That chain starts here: the route answers a typed 429 so the
// client provider can mark the thrown error as quota exhaustion. Shapes
// under test are the DOCUMENTED CLI outputs (docs + issue tracker, 2026-08):
// the JSON wrapper's { is_error, result, api_error_status } and the known
// human message strings, plus the legacy "…limit reached|<epoch>" form.
describe('POST /generate — usage-limit → typed 429', () => {
  it('classifies a non-zero exit with limit text on stderr as 429 usage_limit', async () => {
    whenCommand('claude', () => ({ code: 1, stderr: "You've hit your limit · resets 3:45pm" }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.code).toBe('usage_limit')
      expect(json.error).toMatch(/usage limit/i)
    })
  })

  it('classifies an exit-0 is_error payload with api_error_status 429', async () => {
    whenCommand('claude', () => ({
      code: 0,
      stdout: JSON.stringify({
        type: 'result',
        is_error: true,
        result: "You're out of extra usage. Add more at claude.ai/settings/usage and keep going.",
        api_error_status: 429,
      }),
    }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.code).toBe('usage_limit')
    })
  })

  it('surfaces the legacy epoch as resetsAt on the 429 body', async () => {
    whenCommand('claude', () => ({
      code: 0,
      stdout: JSON.stringify({
        type: 'result',
        is_error: true,
        result: 'Claude AI usage limit reached|1754500000',
      }),
    }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(429)
      const json = await res.json()
      expect(json.resetsAt).toBe(new Date(1754500000 * 1000).toISOString())
    })
  })

  it('leaves ordinary failures on the 502 path (no reclassification)', async () => {
    whenCommand('claude', () => ({ code: 1, stderr: 'model not available on your plan' }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      expect(res.status).toBe(502)
    })
  })
})

describe('sign-in and sign-out from Settings', () => {
  it('sign-in starts `claude auth login` without API keys, and a bad code is refused before Claude Code sees it', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-be-stripped'
    try {
      whenCommand('claude', () => ({ code: 0, stdout: 'Login successful.' }))
      const { claudeCodeRouter } = await import('./claudeCode.js')
      await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
        expect(await (await fetch(`${baseUrl}/sign-in`)).json()).toEqual({ state: 'idle' })
        const started = await fetch(`${baseUrl}/sign-in`, { method: 'POST' })
        expect(started.status).toBe(200)
        const bad = await fetch(`${baseUrl}/sign-in/code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'two\nlines' }),
        })
        expect(bad.status).toBe(400)
        expect(await (await fetch(`${baseUrl}/sign-in`, { method: 'DELETE' })).json()).toEqual({ state: 'idle' })
      })
      const call = spawnCalls().find((c) => c.command === 'claude' && c.args.join(' ') === 'auth login')
      expect(call).toBeTruthy()
      expect(call?.options.env?.ANTHROPIC_API_KEY).toBeUndefined()
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
  })

  it('sign-out runs `claude auth logout`', async () => {
    whenCommand('claude', () => ({ code: 0, stdout: '' }))
    const { claudeCodeRouter } = await import('./claudeCode.js')
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/sign-out`, { method: 'POST' })
      expect(res.status).toBe(200)
    })
    expect(spawnCalls().some((c) => c.command === 'claude' && c.args.join(' ') === 'auth logout')).toBe(true)
  })

  it.each([
    ['an account on a plan', { loggedIn: true, authMethod: 'claude.ai' }, true],
    ['a long-lived token', { loggedIn: true, authMethod: 'oauth_token' }, true],
    ['an API key', { loggedIn: true, authMethod: 'api_key' }, false],
    ['a way of paying it did not have before', { loggedIn: true, authMethod: 'something_new' }, false],
    ['nobody', { loggedIn: false, authMethod: 'none' }, false],
  ])('asks Claude Code who is signed in: %s', async (_who, answer, authenticated) => {
    whenCommand('claude', (call) =>
      call.args[0] === 'auth'
        ? { code: answer.loggedIn ? 0 : 1, stdout: JSON.stringify(answer) }
        : { code: 0, stdout: '2.1.358 (Claude Code)' })
    const { claudeCodeStatus } = await import('./claudeCode.js')
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-be-stripped'
    try {
      expect(await claudeCodeStatus(true)).toMatchObject({ installed: true, authenticated })
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
    const asked = spawnCalls().find((c) => c.args.join(' ') === 'auth status')
    expect(asked?.options.env).not.toHaveProperty('ANTHROPIC_API_KEY')
  })

  it('counts a long-lived token in CLAUDE_CODE_OAUTH_TOKEN as signed in, with a version that cannot be asked', async () => {
    whenCommand('claude', () => ({ code: 0, stdout: '2.1.330 (Claude Code)' }))
    const { claudeCodeStatus } = await import('./claudeCode.js')
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-test'
    try {
      expect((await claudeCodeStatus(true)).authenticated).toBe(true)
    } finally {
      delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    }
  })
})

describe('POST /generate: Claude declined', () => {
  const answerTo = async (run: { code: number; stdout?: string; stderr?: string }) => {
    whenCommand('claude', () => run)
    const { claudeCodeRouter } = await import('./claudeCode.js')
    let answer: { status: number; code?: string } = { status: 0 }
    await withRouter('/api/claude-code', claudeCodeRouter(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', prompt: 'hello' }),
      })
      answer = { status: res.status, code: ((await res.json()) as { code?: string }).code }
    })
    return answer
  }
  const said = 'API Error: Claude Code is unable to respond to this request, which appears to violate our Usage Policy'

  it.each([
    ['an error reply at exit 1', { code: 1, stdout: JSON.stringify({ is_error: true, result: said }) }],
    ['an error reply at exit 0', { code: 0, stdout: JSON.stringify({ is_error: true, result: said }) }],
    ['words on stderr', { code: 1, stderr: said }],
    ['a refusal stop reason', { code: 0, stdout: JSON.stringify({ is_error: false, result: '', stop_reason: 'refusal' }) }],
  ])('answers %s as refused', async (_name, run) => {
    expect(await answerTo(run)).toEqual({ status: 422, code: 'refused' })
  })

  it('leaves a reply that uses the same words alone', async () => {
    expect((await answerTo({ code: 0, stdout: JSON.stringify({ is_error: false, result: said }) })).status).toBe(200)
  })
})
