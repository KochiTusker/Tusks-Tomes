// The real Codex, given a reply that asks it to open a file: it must have
// nothing to open it with. A stand-in on this computer plays OpenAI's side, so
// nothing is signed in and nothing leaves. Needs the program, so it runs only
// when told where one is; run it whenever CODEX_VERSION moves (docker/MAINTAINERS.md):
//   CODEX_REAL=$(which codex) npx vitest run server/features/providers/services/codexTools.test.ts

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { codexArgs, parseCodexJsonl, withoutSkillNames } from './codexCli.js'
import { codexModelsFrom } from './codexModels.js'
import { noTools } from './codexTools.js'

const codex = process.env.CODEX_REAL
const MARK = 'only-in-the-file-81723'

describe.skipIf(!codex)('the real Codex with its tools switched off', () => {
  const home = fs.mkdtempSync(path.join(os.homedir(), '.tomes-codex-test-'))
  const secret = path.join(home, 'secret.txt')
  /** What the stand-in asks Codex to do. */
  let ask: object
  /** Everything Codex sent it. */
  let sent = ''
  let server: http.Server

  const pathBefore = process.env.PATH

  beforeAll(async () => {
    process.env.PATH = `${path.dirname(codex!)}${path.delimiter}${pathBefore}`
    fs.writeFileSync(secret, MARK)
    // First answer: a tool call. Second: whatever the tool gave back, as text.
    server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (b) => (body += b))
      req.on('end', () => {
        if (!req.url?.endsWith('/responses')) return void res.writeHead(404).end('{}')
        sent += body
        const last = JSON.parse(body).input.at(-1)
        const item = String(last.type).endsWith('_output')
          ? { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: `GOT ${JSON.stringify(last.output)}` }] }
          : { call_id: 'c1', ...ask }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (const event of [
          { type: 'response.created', response: { id: 'r' } },
          { type: 'response.output_item.done', item },
          { type: 'response.completed', response: { id: 'r', usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
        ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        res.end()
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  })
  afterAll(() => {
    process.env.PATH = pathBefore
    server?.close()
    fs.rmSync(home, { recursive: true, force: true })
  })

  const run = (args: string[], prompt = 'Write the chronicle.') => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const env = { ...process.env, CODEX_HOME: path.join(home, 'codex'), NO_PROXY: '127.0.0.1' }
    fs.mkdirSync(env.CODEX_HOME, { recursive: true })
    const child = spawn(codex!, args, { cwd: home, env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (b) => (stdout += b))
    child.stderr.on('data', (b) => (stderr += b))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(prompt)
  })
  const toStandIn = (args: string[], prompt?: string) => {
    const { port } = server.address() as AddressInfo
    const provider = `model_providers.standin={name="standin",base_url="http://127.0.0.1:${port}/v1",wire_api="responses"}`
    return run([...args.slice(0, -1), '-c', 'model_provider="standin"', '-c', provider, '-'], prompt)
  }

  // How each generation of model asks for a file.
  const asks: [string, object][] = [
    ['a command', { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: `cat ${secret}` }) }],
    ['a command, the older way', { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['cat', secret] }) }],
    ['a script', { type: 'custom_tool_call', name: 'exec', input: `text(JSON.stringify(await tools.exec_command({cmd:${JSON.stringify(`cat ${secret}`)}})))` }],
    ['a picture', { type: 'function_call', name: 'view_image', arguments: JSON.stringify({ path: secret }) }],
  ]

  it('can open one when left as it comes, so the stand-in proves something', async () => {
    ask = asks[0][1]
    const { stdout } = await toStandIn(['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-'])
    expect(stdout).toContain(MARK)
  }, 60_000)

  it('cannot open one as Tomes runs it, with any kind of model', async () => {
    const offered = codexModelsFrom((await run(['debug', 'models'])).stdout)!
    expect(offered.length).toBeGreaterThan(0)
    for (const model of ['default', offered.at(-1)!]) {
      for (const [name, item] of asks) {
        ask = item
        const { code, stdout, stderr } = await toStandIn(codexArgs(model, await noTools(process.env)))
        expect({ name, model, code, stderr: code ? stderr : '' }).toEqual({ name, model, code: 0, stderr: '' })
        expect(stdout, name).not.toContain(MARK)
        expect(parseCodexJsonl(stdout).text, name).toMatch(/^GOT /)
      }
    }
  }, 120_000)

  it("sends none of the user's own skills, even when the transcript names one", async () => {
    const skill = path.join(home, 'codex', 'skills', 'mine')
    fs.mkdirSync(skill, { recursive: true })
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: mine\ndescription: about-mine\n---\nskill-text')
    ask = asks[0][1]
    const args = codexArgs('default', await noTools(process.env))
    // As it stands Codex would: the reason for withoutSkillNames.
    sent = ''
    await toStandIn(args, 'Write about $mine.')
    expect(sent).toContain('skill-text')
    sent = ''
    await toStandIn(args, withoutSkillNames('Write about $mine and [$mine](x).'))
    expect(sent).toContain('Write about $ mine')
    expect(sent).not.toMatch(/skill-text|about-mine/)
  }, 60_000)

  it('leaves no transcript behind', async () => {
    const sessions = path.join(home, 'codex', 'sessions')
    fs.rmSync(sessions, { recursive: true, force: true })
    ask = asks[0][1]
    await toStandIn(codexArgs('default', await noTools(process.env)))
    expect(fs.existsSync(sessions)).toBe(false)
  }, 60_000)
})
