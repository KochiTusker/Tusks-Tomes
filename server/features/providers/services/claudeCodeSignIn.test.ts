import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createSignInSession,
  findSignInUrl,
  lastLine,
  signInArgv,
  validCode,
  type SignInSession,
} from './claudeCodeSignIn.js'

// A stand-in for `claude auth login`, printing what the real one prints
// (measured against Claude Code 2.1.351 with no terminal attached): the link,
// then a prompt that reads codes from stdin; an incomplete one gets a one-line
// reply and Claude Code waits for another, with no new prompt.
const FAKE = `
const url = 'https://claude.ai/oauth/authorize?code=true&client_id=x&state=S3CRET'
if (process.env.FAKE_MODE === 'fail') { console.error('Error: network unreachable'); process.exit(1) }
if (process.env.FAKE_MODE === 'evil') { console.log('visit https://evil.example/oauth/authorize?x=1') }
console.log('Opening browser to sign in…')
console.log('If the browser didn\\'t open, visit:')
console.log(url)
process.stdout.write('Paste code here if prompted > ')
let buf = ''
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1)
    if (line === 'good#code') {
      if (process.env.FAKE_MODE === 'chatty') console.log('Exchanging the code…')
      console.log('Login successful.'); setTimeout(() => process.exit(0), 50); return
    }
    process.stdout.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\\n")
  }
})
`
const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-signin-'))
const fake = path.join(dir, 'fake-claude.mjs')
writeFileSync(fake, FAKE)

const sessions: SignInSession[] = []
function session(mode = '', timeoutMs?: number, onSignedIn?: () => void): SignInSession {
  const s = createSignInSession({
    command: () => ({ command: process.execPath, args: [fake], shell: false, env: { ...process.env, FAKE_MODE: mode } }),
    onSignedIn,
    timeoutMs,
  })
  sessions.push(s)
  return s
}
afterEach(() => sessions.splice(0).forEach((s) => s.cancel()))

async function until(s: SignInSession, states: string[]): Promise<ReturnType<SignInSession['state']>> {
  for (let i = 0; i < 200; i++) {
    if (states.includes(s.state().state)) return s.state()
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`still ${JSON.stringify(s.state())}`)
}

describe('Claude Code sign-in from Settings', () => {
  it('before: nothing is running and nothing is shown', () => {
    expect(session().state()).toEqual({ state: 'idle' })
  })

  it('shows the link, takes the pasted code, and reports success', async () => {
    let signedIn = 0
    const s = session('', undefined, () => signedIn++)
    await s.start()
    const waiting = await until(s, ['waiting'])
    expect(waiting).toEqual({ state: 'waiting', url: 'https://claude.ai/oauth/authorize?code=true&client_id=x&state=S3CRET' })
    expect(s.sendCode('good#code').state).toBe('checking')
    expect(await until(s, ['done'])).toEqual({ state: 'done' })
    expect(signedIn).toBe(1)
  })

  it('passes on Claude Code\'s reply to a code it refuses, and accepts another', async () => {
    const s = session()
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('half')
    const again = await until(s, ['waiting'])
    expect(again).toMatchObject({ state: 'waiting', message: expect.stringMatching(/doesn't look like the full code/) })
    s.sendCode('good#code')
    expect((await until(s, ['done'])).state).toBe('done')
  })

  it('reports a failed sign-in in Claude Code\'s words', async () => {
    const s = session('fail')
    await s.start()
    expect(await until(s, ['failed'])).toEqual({ state: 'failed', message: 'The sign-in did not finish: Error: network unreachable' })
  })

  it('never offers a link that is not Anthropic\'s', async () => {
    const s = session('evil')
    await s.start()
    const w = await until(s, ['waiting'])
    expect(w.state === 'waiting' && w.url.startsWith('https://claude.ai/')).toBe(true)
  })

  it('says so when Claude Code is not installed', async () => {
    const s = createSignInSession({ command: () => ({ command: path.join(dir, 'no-such-claude'), args: [], shell: false, env: {} }) })
    sessions.push(s)
    await s.start()
    expect((await until(s, ['failed'])).state).toBe('failed')
    expect((s.state() as { message: string }).message).toMatch(/not found/)
  })

  it('ignores output after a code that is not a refusal', async () => {
    const s = session('chatty')
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('good#code')
    expect((await until(s, ['done'])).state).toBe('done')
  })

  it('fails, rather than hanging, when the command cannot be prepared', async () => {
    const s = createSignInSession({ command: () => Promise.reject(new Error('no temp folder')) })
    sessions.push(s)
    expect(await s.start()).toEqual({ state: 'failed', message: "Couldn't start Claude Code: no temp folder" })
  })

  it.skipIf(process.platform === 'win32')('cancel ends what the sign-in started, grandchildren included', async () => {
    const s = createSignInSession({
      command: () => ({ command: '/bin/sh', args: ['-c', `(${JSON.stringify(process.execPath)} ${JSON.stringify(fake)}); echo after`], shell: false, env: { ...process.env } }),
    })
    sessions.push(s)
    await s.start()
    await until(s, ['waiting'])
    const { execSync } = await import('node:child_process')
    const running = () => execSync('ps -eo args').toString().split('\n').filter((l) => l.includes(fake)).length
    expect(running()).toBeGreaterThan(0)
    s.cancel()
    for (let i = 0; i < 40 && running() > 0; i++) await new Promise((r) => setTimeout(r, 25))
    expect(running()).toBe(0)
  })

  it('times out, and cancel stops it', async () => {
    const s = session('', 150)
    await s.start()
    expect(await until(s, ['failed'])).toEqual({ state: 'failed', message: 'The sign-in timed out. Press Sign in to try again.' })
    const t = session()
    await t.start()
    await until(t, ['waiting'])
    expect(t.cancel()).toEqual({ state: 'idle' })
  })
})

describe('sign-in helpers', () => {
  it('runs `claude auth login`, or the install-first fetcher when the image names one', () => {
    expect(signInArgv({}, 'linux')).toEqual({ command: 'claude', args: ['auth', 'login'], shell: false })
    expect(signInArgv({}, 'win32')).toEqual({ command: 'claude', args: ['auth', 'login'], shell: true })
    expect(signInArgv({ TUSKS_CLI_FETCH: 'tomes-fetch' }, 'linux')).toEqual({ command: 'tomes-fetch', args: ['login', 'claude'], shell: false })
  })

  it('finds only Anthropic sign-in links', () => {
    expect(findSignInUrl('go to https://claude.ai/oauth/authorize?a=1 now')).toBe('https://claude.ai/oauth/authorize?a=1')
    expect(findSignInUrl('https://console.anthropic.com/oauth/authorize?a=1\n')).toBe('https://console.anthropic.com/oauth/authorize?a=1')
    // Half a link (the rest not read yet) is not a link; an escape code after one is not part of it.
    expect(findSignInUrl('https://claude.ai/oauth/authorize?a=1&sta')).toBeNull()
    expect(findSignInUrl('https://claude.ai/oauth/authorize?a=1\x1b[0m\n')).toBe('https://claude.ai/oauth/authorize?a=1')
    expect(findSignInUrl('https://claude.ai.evil.test/oauth/authorize?a=1\n')).toBeNull()
    expect(findSignInUrl('https://claude.ai/somewhere-else\n')).toBeNull()
  })

  it('shows no links, tokens or escape codes from the output', () => {
    expect(lastLine(`\x1b[31mError: bad https://claude.ai/x?y=z ${'Q'.repeat(48)}\x1b[0m\n`)).toBe('Error: bad  …')
  })

  it('accepts a pasted code and refuses anything that could add a line', () => {
    expect(validCode('abc#def')).toBe(true)
    expect(validCode('abc\ndef')).toBe(false)
    expect(validCode('abc def')).toBe(false)
    expect(validCode('')).toBe(false)
    expect(validCode('x'.repeat(2049))).toBe(false)
  })
})
