import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { stopEveryCli } from '../../../platform/cliSubscription.js'
import {
  CLAUDE_SIGN_IN,
  CODEX_SIGN_IN,
  createSignInSession,
  findShownCode,
  findSignInUrl,
  lastLine,
  signInArgv,
  validCode,
  type SignInSession,
} from './cliSignIn.js'

// A stand-in for `claude auth login`, printing what the real one prints
// (measured against Claude Code 2.1.356 with no terminal attached): the link,
// then a prompt that reads codes from stdin, its reply to a code on the same
// line as the prompt. It waits for another after an incomplete code or a link,
// with no new prompt, and exits 1 on a code Claude refuses.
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
    if (line === 'old#code') { process.stderr.write("Couldn't log in: That code wasn't accepted. It may be incomplete, expired, already used, or from an earlier sign-in attempt. Sign in again to get a new code.\\n"); setTimeout(() => process.exit(1), 50); return }
    if (line === 'silent#code') return
    if (line.startsWith('https://')) { process.stdout.write("That's a web address, not the code. If it's a sign-in link, open it in your browser. If the last page shows a code, paste it here.\\n"); continue }
    process.stdout.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\\n")
  }
})
`
const dir = mkdtempSync(path.join(os.tmpdir(), 'cli-signin-'))
const fake = path.join(dir, 'fake-claude.mjs')
writeFileSync(fake, FAKE)

const sessions: SignInSession[] = []
type Options = Partial<Parameters<typeof createSignInSession>[0]>
function session(mode = '', opts: Options = {}): SignInSession {
  const s = createSignInSession({
    tool: CLAUDE_SIGN_IN,
    command: () => ({ command: process.execPath, args: [fake], shell: false, env: { ...process.env, FAKE_MODE: mode } }),
    ...opts,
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
    const s = session('', { onSignedIn: async () => ({ authenticated: ++signedIn > 0 }) })
    await s.start()
    const waiting = await until(s, ['waiting'])
    expect(waiting).toEqual({ state: 'waiting', url: 'https://claude.ai/oauth/authorize?code=true&client_id=x&state=S3CRET' })
    expect(s.sendCode('good#code').state).toBe('checking')
    expect(await until(s, ['done'])).toEqual({ state: 'done' })
    expect(signedIn).toBe(1)
  })

  it('reads as done only once the status has been read afresh', async () => {
    let refreshed = () => {}
    const s = session('', { onSignedIn: () => new Promise((r) => { refreshed = () => r({ authenticated: true }) }) })
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('good#code')
    await new Promise((r) => setTimeout(r, 300))
    expect(s.state().state).toBe('checking')
    refreshed()
    expect(await until(s, ['done'])).toEqual({ state: 'done' })
  })

  it('leaves the word to the status once that shows the login, and keeps it when it cannot', async () => {
    const finish = async (authenticated: boolean) => {
      const s = session('', { onSignedIn: async () => ({ authenticated }), doneMs: 60 })
      await s.start()
      await until(s, ['waiting'])
      s.sendCode('good#code')
      expect((await until(s, ['done'])).state).toBe('done')
      await new Promise((r) => setTimeout(r, 150))
      return s.state().state
    }
    expect(await finish(true)).toBe('idle')
    // The Mac's Keychain: signed in, and nothing here can see it.
    expect(await finish(false)).toBe('done')
  })

  it('passes on Claude Code\'s reply to a code it refuses, and accepts another', async () => {
    const s = session()
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('half')
    const again = await until(s, ['waiting'])
    expect(again).toMatchObject({ state: 'waiting', message: expect.stringMatching(/only part of the code/) })
    s.sendCode('good#code')
    expect((await until(s, ['done'])).state).toBe('done')
  })

  it('says so when the link is pasted instead of the code, and takes the code after', async () => {
    const s = session()
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('https://claude.ai/oauth/authorize?code=true')
    expect(await until(s, ['waiting'])).toMatchObject({ message: expect.stringMatching(/^That's the link, not the code/) })
    s.sendCode('good#code')
    expect((await until(s, ['done'])).state).toBe('done')
  })

  it('says why an expired or used code ends the sign-in', async () => {
    const s = session()
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('old#code')
    expect(await until(s, ['failed'])).toEqual({ state: 'failed', message: expect.stringMatching(/^That code didn't work\..*Get a new link/) })
  })

  it('takes another code when one goes unanswered', async () => {
    const s = session('', { answerMs: 100 })
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('silent#code')
    expect(await until(s, ['waiting'])).toMatchObject({ message: expect.stringMatching(/hasn't answered/) })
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
    const s = createSignInSession({ tool: CLAUDE_SIGN_IN, command: () => ({ command: path.join(dir, 'no-such-claude'), args: [], shell: false, env: {} }) })
    sessions.push(s)
    await s.start()
    expect((await until(s, ['failed'])).state).toBe('failed')
    expect((s.state() as { message: string }).message).toMatch(/not found/)
    // Windows: the shell starts, and it is the shell that says so.
    const w = createSignInSession({
      tool: CLAUDE_SIGN_IN,
      command: () => ({ command: process.execPath, args: ['-e', `console.error("'claude' is not recognized as an internal or external command,\\r\\noperable program or batch file."); process.exit(1)`], shell: false, env: process.env }),
    })
    sessions.push(w)
    await w.start()
    expect(await until(w, ['failed'])).toEqual({ state: 'failed', message: CLAUDE_SIGN_IN.notFound })
  })

  it('ends with the server', async () => {
    const s = session()
    await s.start()
    await until(s, ['waiting'])
    await stopEveryCli()
    expect((await until(s, ['failed'])).state).toBe('failed')
  })

  it('ignores output after a code that is not a refusal', async () => {
    const s = session('chatty')
    await s.start()
    await until(s, ['waiting'])
    s.sendCode('good#code')
    expect((await until(s, ['done'])).state).toBe('done')
  })

  it('fails, rather than hanging, when the command cannot be prepared', async () => {
    const s = createSignInSession({ tool: CLAUDE_SIGN_IN, command: () => Promise.reject(new Error('no temp folder')) })
    sessions.push(s)
    expect(await s.start()).toEqual({ state: 'failed', message: "Couldn't start Claude Code: no temp folder" })
  })

  it.skipIf(process.platform === 'win32')('cancel ends what the sign-in started, grandchildren included', async () => {
    const s = createSignInSession({
      tool: CLAUDE_SIGN_IN,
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
    const s = session('', { approveMs: 150 })
    await s.start()
    await until(s, ['waiting'])
    expect(await until(s, ['failed'])).toEqual({ state: 'failed', message: 'The sign-in waited too long and stopped. Try again.' })
    // The time to approve starts with the link, not with the download before it.
    const slow = session('', { startMs: 400, approveMs: 60_000 })
    await slow.start()
    await until(slow, ['waiting'])
    await new Promise((r) => setTimeout(r, 500))
    expect(slow.state().state).toBe('waiting')
    const t = session()
    await t.start()
    await until(t, ['waiting'])
    expect(t.cancel()).toEqual({ state: 'idle' })
  })
})

// What the real `codex login --device-auth` prints (measured on Codex 0.179.0
// with no terminal attached), colours included, after what the Docker fetcher
// says while it downloads.
const FAKE_CODEX = `
const mode = process.env.FAKE_MODE
const say = (l = '') => process.stdout.write(l + '\\n')
const show = () => {
  if (mode === 'offline') { console.error('Error logging in: error sending request for url (https://auth.openai.com/api/accounts/deviceauth/usercode)'); process.exit(1) }
  say('Welcome to Codex [v\\x1b[90m0.179.0\\x1b[0m]')
  say('1. Open this link in your browser and sign in to your account')
  say('   \\x1b[94mhttps://auth.openai.com/codex/device\\x1b[0m')
  say(); say('2. Enter this one-time code \\x1b[90m(expires in 15 minutes)\\x1b[0m')
  setTimeout(() => {
    say('   \\x1b[94mABCD-12345\\x1b[0m')
    if (mode === 'refused') { console.error('Error logging in: device auth failed with status 400 Bad Request'); process.exitCode = 1 }
    else setTimeout(() => { say('Successfully logged in') }, 300)
  }, 100)
}
if (mode === 'docker') { say(' Downloading Codex 0.179.0 from OpenAI. This happens once and takes a minute or two...'); setTimeout(() => { say(' Codex 0.179.0 is installed.'); show() }, 200) } else show()
`
const fakeCodex = path.join(dir, 'fake-codex.mjs')
writeFileSync(fakeCodex, FAKE_CODEX)

describe('Codex sign-in from Settings', () => {
  const codex = (mode = '') => {
    const s = createSignInSession({ tool: CODEX_SIGN_IN, command: () => ({ command: process.execPath, args: [fakeCodex], shell: false, env: { ...process.env, FAKE_MODE: mode } }) })
    sessions.push(s)
    return s
  }

  it('offers the link together with its code, and finishes by itself', async () => {
    const s = codex()
    await s.start()
    const waiting = { state: 'waiting', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' }
    expect(await until(s, ['waiting'])).toEqual(waiting)
    expect(s.sendCode('anything')).toEqual(waiting)
    expect(await until(s, ['done', 'failed'])).toEqual({ state: 'done' })
  })

  it('says while it is downloading, and goes on to the link', async () => {
    const s = codex('docker')
    await s.start()
    for (let i = 0; i < 100 && s.state().state === 'starting' && !('downloading' in s.state()); i++) await new Promise((r) => setTimeout(r, 10))
    expect(s.state()).toEqual({ state: 'starting', downloading: true, seconds: 0 })
    expect(await until(s, ['waiting'])).toMatchObject({ code: 'ABCD-12345' })
  })

  it('says in plain words why it did not finish', async () => {
    const refused = codex('refused')
    await refused.start()
    expect(await until(refused, ['failed'])).toEqual({ state: 'failed', message: "ChatGPT didn't accept the sign-in. Get a new code and try again." })
    const offline = codex('offline')
    await offline.start()
    expect(await until(offline, ['failed'])).toEqual({ state: 'failed', message: "Codex couldn't reach OpenAI. Check the internet connection, then get a new code." })
  })

  it('finds only OpenAI sign-in links and a code on a whole line of its own', () => {
    expect(findSignInUrl(CODEX_SIGN_IN, 'https://auth.openai.com/codex/device\n')).toBe('https://auth.openai.com/codex/device')
    expect(findSignInUrl(CODEX_SIGN_IN, 'https://openai.com.evil.test/codex/device\n')).toBeNull()
    expect(findSignInUrl(CODEX_SIGN_IN, 'https://openai.com/blog\n')).toBeNull()
    expect(findShownCode('   ABCD-123')).toBeNull()
    expect(findShownCode('see ABCD-12345 there\n')).toBeNull()
    expect(findShownCode('   ABCD-12345\r\n')).toBe('ABCD-12345')
  })
})

describe('sign-in helpers', () => {
  it('runs `claude auth login`, or the install-first fetcher when the image names one', () => {
    expect(signInArgv(CLAUDE_SIGN_IN, {}, 'linux')).toEqual({ command: 'claude', args: ['auth', 'login'], shell: false })
    expect(signInArgv(CLAUDE_SIGN_IN, {}, 'win32')).toEqual({ command: 'claude', args: ['auth', 'login'], shell: true })
    expect(signInArgv(CLAUDE_SIGN_IN, { TUSKS_CLI_FETCH: 'tomes-fetch' }, 'linux')).toEqual({ command: 'tomes-fetch', args: ['login', 'claude'], shell: false })
  })

  it('finds only Anthropic sign-in links', () => {
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'go to https://claude.ai/oauth/authorize?a=1 now')).toBe('https://claude.ai/oauth/authorize?a=1')
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'https://console.anthropic.com/oauth/authorize?a=1\n')).toBe('https://console.anthropic.com/oauth/authorize?a=1')
    // Half a link (the rest not read yet) is not a link; an escape code after one is not part of it.
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'https://claude.ai/oauth/authorize?a=1&sta')).toBeNull()
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'https://claude.ai/oauth/authorize?a=1\x1b[0m\n')).toBe('https://claude.ai/oauth/authorize?a=1')
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'https://claude.ai.evil.test/oauth/authorize?a=1\n')).toBeNull()
    expect(findSignInUrl(CLAUDE_SIGN_IN, 'https://claude.ai/somewhere-else\n')).toBeNull()
  })

  it('shows no links, tokens or escape codes from the output', () => {
    expect(lastLine(`\x1b[31mError: bad https://claude.ai/x?y=z ${'Q'.repeat(48)}\x1b[0m\n`)).toBe('Error: bad  …')
  })

  it('reads a reply printed on the prompt\'s own line, without the prompt', () => {
    expect(lastLine("Paste code here if prompted > That's a web address, not the code.")).toBe("That's a web address, not the code.")
    expect(lastLine('Error: x\nPaste code here if prompted > ')).toBe('Error: x')
  })

  it('accepts a pasted code and refuses anything that could add a line', () => {
    expect(validCode('abc#def')).toBe(true)
    expect(validCode('abc\ndef')).toBe(false)
    expect(validCode('abc def')).toBe(false)
    expect(validCode('')).toBe(false)
    expect(validCode('x'.repeat(2049))).toBe(false)
  })
})
