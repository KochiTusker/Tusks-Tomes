// Who a Claude Code or Codex call belongs to, on real processes. A stand-in
// CLI goes first on PATH and answers only when told to, so "the page left
// half-way" is a real socket closing on a real, still-working process. No AI
// is called. On Windows the stand-in sits behind a .cmd shim, as the real
// CLIs do, so stopping it means stopping what the shell started.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, promises as fs } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import { claudeCodeRouter } from '../routes/claudeCode.js'
import { codexRouter } from '../routes/codex.js'
import { generateWithClaudeCode } from './claudeCodeCli.js'
import { generateWithCodex } from './codexCli.js'

/** Writes down its process id and system-prompt file, reads its prompt, then
 *  works until the `finish` file appears. */
const STAND_IN = `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const dir = process.env.TT_CLI_DIR
const args = process.argv.slice(2)
// What Codex is asked before a call: its features, each off once told so, its servers and its sign-in.
if (args[0] === 'login') {
  console.error('Logged in using ChatGPT')
  process.exit(0)
}
if (args.includes('features') || args[0] === 'mcp') {
  const on = !args.includes('--disable')
  console.log(args[0] === 'mcp' ? '[]' : ['shell_tool', 'code_mode_host', 'view_image'].map((f) => f + ' stable ' + on).join('\\n'))
  process.exit(0)
}
const reply = args[0] === 'exec'
  ? { type: 'item.completed', item: { type: 'agent_message', text: 'Place-Delta lay quiet.' } }
  : { is_error: false, result: 'Place-Delta lay quiet.' }
process.stdin.resume().on('end', () => {
  const at = args.indexOf('--append-system-prompt-file')
  const started = path.join(dir, 'started')
  fs.writeFileSync(started + '.part', JSON.stringify({ pid: process.pid, systemFile: at < 0 ? null : args[at + 1] }))
  fs.renameSync(started + '.part', started)
  setInterval(() => {
    if (!fs.existsSync(path.join(dir, 'finish'))) return
    process.stdout.write(JSON.stringify(reply) + '\\n', () => process.exit(0))
  }, 20)
})
`

let bin: string
let dir: string
let server: http.Server
let port: number
const env = { PATH: process.env.PATH, TT_CLI_DIR: process.env.TT_CLI_DIR }
/** Calls the server made for itself when a page asked it to. */
let owned: Promise<{ text: string }>[] = []

beforeAll(async () => {
  bin = await fs.mkdtemp(path.join(os.tmpdir(), 'tt-cli-bin-'))
  for (const name of ['claude', 'codex']) {
    await fs.writeFile(path.join(bin, name), STAND_IN, { mode: 0o755 })
    await fs.writeFile(path.join(bin, `${name}.cmd`), `@node "%~dp0${name}" %*\r\n`)
  }
  process.env.PATH = `${bin}${path.delimiter}${env.PATH}`
  const app = express()
  app.use(express.json())
  app.use('/api/claude-code', claudeCodeRouter())
  app.use('/api/codex', codexRouter())
  // What a server-side run does: start the call for itself, not for the page.
  app.post('/owned/claude-code/generate', (req) => void owned.push(generateWithClaudeCode(req.body)))
  app.post('/owned/codex/generate', (req) => void owned.push(generateWithCodex(req.body)))
  server = app.listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  process.env.PATH = env.PATH
  if (env.TT_CLI_DIR === undefined) delete process.env.TT_CLI_DIR
  else process.env.TT_CLI_DIR = env.TT_CLI_DIR
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
  await fs.rm(bin, { recursive: true, force: true })
})

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tt-cli-run-'))
  process.env.TT_CLI_DIR = dir
  owned = []
})

afterEach(async () => {
  // Whatever a failed test left working ends itself.
  await finish()
  if (existsSync(path.join(dir, 'started'))) await vi.waitFor(async () => expect(alive((await started()).pid)).toBe(false), 5000)
  await fs.rm(dir, { recursive: true, force: true })
})

const finish = () => fs.writeFile(path.join(dir, 'finish'), '')

async function started(): Promise<{ pid: number; systemFile: string | null }> {
  return vi.waitFor(async () => JSON.parse(await fs.readFile(path.join(dir, 'started'), 'utf8')), 10_000)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const gone = (pid: number) => vi.waitFor(() => expect(alive(pid)).toBe(false), 5000)

/** A page asking; `leave` is the tab closing. */
function page(url: string, body: object): { leave: () => void } {
  const req = http.request({ port, host: '127.0.0.1', path: url, method: 'POST', headers: { 'Content-Type': 'application/json' } })
  req.on('error', () => undefined)
  req.end(JSON.stringify(body))
  return { leave: () => req.destroy() }
}

describe.each([
  { cli: 'claude-code', generate: generateWithClaudeCode, body: { prompt: 'chunk one', system: 'Lore of Place-Delta.' } },
  { cli: 'codex', generate: generateWithCodex, body: { prompt: 'chunk one' } },
])('a $cli call', ({ cli, generate, body }) => {
  it('made for a page is stopped when the page closes, and leaves nothing running', async () => {
    const tab = page(`/api/${cli}/generate`, body)
    const { pid, systemFile } = await started()
    expect(alive(pid)).toBe(true)
    tab.leave()
    await gone(pid)
    if (systemFile) await vi.waitFor(() => expect(existsSync(path.dirname(systemFile))).toBe(false), 5000)
  })

  it('the server makes for itself carries on after the page closes, and gives its reply', async () => {
    const tab = page(`/owned/${cli}/generate`, body)
    const { pid } = await started()
    tab.leave()
    await vi.waitFor(async () => {
      const open = await new Promise((r) => server.getConnections((_e, n) => r(n)))
      expect(open).toBe(0)
    }, 5000)
    await new Promise((r) => setTimeout(r, 300))
    expect(alive(pid)).toBe(true)
    await finish()
    expect((await owned[0]).text).toBe('Place-Delta lay quiet.')
    await gone(pid)
  })

  it('the server makes for itself stops when the server says so', async () => {
    const stop = new AbortController()
    const call = generate({ ...body, signal: stop.signal })
    const outcome = expect(call).rejects.toMatchObject({ name: 'AbortError' })
    const { pid } = await started()
    stop.abort()
    await outcome
    await gone(pid)
  })

  it('stopped while it is being prepared never starts', async () => {
    const stop = new AbortController()
    const call = generate({ ...body, signal: stop.signal })
    stop.abort()
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    await new Promise((r) => setTimeout(r, 300))
    expect(existsSync(path.join(dir, 'started'))).toBe(false)
  })
})
