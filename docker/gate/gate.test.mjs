// Tests for the sign-in gate. Run with: node --test docker/gate/gate.test.mjs
// They open sockets on the loopback only, and write only inside one
// temporary folder of their own, which they remove.

import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import {
  cookieName,
  COOKIE_PREFIX,
  createGateServer,
  decideAccess,
  dockerAnswer,
  DOCKER_ANSWERS,
  DOCKER_UPDATE_HINT,
  dockerUpdaterStatus,
  DOCKER_UPDATE_GUIDE,
  latestReleasedVersion,
  emptyFolder,
  forwardHeaders,
  GRAPHIFY_HINT,
  hostAllowed,
  LOCAL_LAUNCH_HINT,
  LORE_DIR,
  LORE_LOCATION_HINT,
  LORE_LOCATION_PATH,
  LORE_PICK_PATH,
  LORE_PREVIEW_PATH,
  mountedPathAnswer,
  OBSIDIAN_CONFIG_PATH,
  makeTokenCheck,
  originAllowed,
  parseCookies,
  publicLogLine,
  PICK_FOLDER_PATH,
  pickFolderAnswer,
  readableBody,
  readAppVersion,
  readBuildIdentity,
  RELEASE_CHANNEL_HINT,
  requestStop,
  rewriteLocation,
  routeKey,
  signInHint,
  signInLinkLine,
  stripToken,
  unwritableDirs,
  UPDATER_APPLY_PATH,
  vaultPathAnswer,
  WHISPER_BUILT_IN_HINT,
  WHISPER_CPP_HINT,
} from './gate.mjs'

const TOKEN = 'test-token-0123456789abcdefghijklmnopqrstuvwxyz'
const isValid = makeTokenCheck(TOKEN)

describe('dockerUpdaterStatus', () => {
  it('disables Update with the launcher hint, never as a ZIP install or a channel switch', () => {
    const status = dockerUpdaterStatus('2.8.0')
    assert.equal(status.installedViaGit, true)
    assert.equal(status.blockedReason, DOCKER_UPDATE_HINT)
    assert.equal(status.head.shortSha, 'v2.8.0')
    assert.deepEqual(status.pendingCommits, [])
    assert.equal('remoteName' in status, false)
    assert.equal('remoteHead' in status, false)
    assert.equal('fetchOk' in status, false)
  })


  it('leaves the version out when it cannot be read', () => {
    assert.equal('head' in dockerUpdaterStatus(null), false)
  })

  it('names the build beside the version, so a report says which image it is', () => {
    assert.equal(dockerUpdaterStatus('2.8.0', { build: '2.8.0-docker.3' }).head.subject, 'Tusk\'s Tomes in Docker, build 2.8.0-docker.3')
    assert.equal(dockerUpdaterStatus('2.8.0').head.subject, 'Tusk\'s Tomes in Docker')
    assert.equal(dockerUpdaterStatus('2.8.0', { check: true, build: 'local' }).head.subject, 'Tusk\'s Tomes in Docker, build local')
  })
})

describe('readBuildIdentity', () => {
  it('reads the build and the commit the image was made from, and gives null for a file it cannot use', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-build-'))
    const file = path.join(dir, 'build.json')
    try {
      assert.equal(readBuildIdentity(file), null)
      writeFileSync(file, 'not json')
      assert.equal(readBuildIdentity(file), null)
      writeFileSync(file, JSON.stringify({ version: '2.8.0', build: '2.8.0-docker.3', commit: 'abc1234' }))
      assert.deepEqual(readBuildIdentity(file), { build: '2.8.0-docker.3', commit: 'abc1234' })
      writeFileSync(file, JSON.stringify({ build: 7 }))
      assert.equal(readBuildIdentity(file), null)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('dockerAnswer', () => {
  it('says plainly that a local-model runner cannot be started from here', () => {
    const answer = dockerAnswer('POST', '/api/local/launch')
    assert.equal(answer.status, 200)
    assert.deepEqual(answer.body, { ok: false, spawned: false, message: LOCAL_LAUNCH_HINT })
    assert.match(LOCAL_LAUNCH_HINT, /cannot start programs on your computer/)
  })

  it('turns whisper.cpp settings away with the reason', () => {
    assert.deepEqual(dockerAnswer('POST', '/api/whisper-cpp/config'), { status: 400, body: { error: WHISPER_CPP_HINT } })
  })

  it('says Graphify is not in the Docker version, where the app would advise a pip install', () => {
    assert.deepEqual(dockerAnswer('POST', '/api/obsidian/graphify-build'), { status: 400, body: { error: GRAPHIFY_HINT } })
    assert.match(GRAPHIFY_HINT, /Graphify is not part of the Docker version/)
    assert.doesNotMatch(GRAPHIFY_HINT, /pip install/)
    assert.equal(dockerAnswer('GET', '/api/obsidian/readiness'), null)
  })

  it('leaves everything else, and other methods on the same paths, to the app', () => {
    assert.equal(dockerAnswer('GET', '/api/local/launch'), null)
    assert.equal(dockerAnswer('GET', '/api/whisper-cpp/status'), null)
    assert.equal(dockerAnswer('GET', '/api/obsidian/pick-folder'), null)
    assert.equal(dockerAnswer('POST', '/api/local/generate'), null)
    assert.equal(dockerAnswer('GET', '/api/updater/statusx'), null)
    assert.equal(dockerAnswer('GET', '/api/whisper'), null)
    assert.equal(dockerAnswer('GET', '/api/settings/dev-auth'), null)
  })

  it('spells every route the way routeKey() returns it, or a row could never match', () => {
    for (const row of DOCKER_ANSWERS) {
      for (const route of row.paths) assert.equal(routeKey(route), route)
      for (const method of row.methods) assert.equal(method, method.toUpperCase())
    }
  })

  it('answers HEAD wherever it answers GET, as the app\'s router would run the GET handler', async () => {
    const opts = { fetchImpl: async () => new Response(JSON.stringify({ version: '1.0.0' })) }
    for (const row of DOCKER_ANSWERS.filter((entry) => entry.methods.includes('GET'))) {
      for (const route of row.paths) {
        assert.deepEqual(await dockerAnswer('HEAD', route, opts), await dockerAnswer('GET', route, opts))
      }
    }
    assert.equal(dockerAnswer('HEAD', '/api/updater/apply'), null)
  })

  it('says Whisper is built in when asked to uninstall it, by either button', () => {
    for (const route of ['/api/addons/audio-addon', '/api/whisper']) {
      assert.deepEqual(dockerAnswer('DELETE', route), { status: 409, body: { error: WHISPER_BUILT_IN_HINT } })
    }
    assert.match(WHISPER_BUILT_IN_HINT, /Nothing was changed and transcription still works/)
    assert.equal(dockerAnswer('DELETE', '/api/addons/another'), null)
  })

  it('refuses the release-channel switch, which no screen offers here', () => {
    for (const route of ['/api/settings/dev-auth', '/api/settings/dev-auth/lock']) {
      assert.deepEqual(dockerAnswer('POST', route), { status: 403, body: { error: RELEASE_CHANNEL_HINT } })
    }
    assert.equal(dockerAnswer('POST', '/api/settings'), null)
  })
})

describe('readableBody', () => {
  it('takes plain JSON, with or without a stated UTF-8', () => {
    assert.ok(readableBody({}))
    assert.ok(readableBody({ 'content-type': 'application/json' }))
    assert.ok(readableBody({ 'content-type': 'application/json; charset=UTF-8' }))
    assert.ok(readableBody({ 'content-type': 'application/json; charset="utf-8"', 'content-encoding': 'identity' }))
  })

  it('turns away what the app would unpack or decode differently', () => {
    assert.equal(readableBody({ 'content-encoding': 'gzip' }), false)
    assert.equal(readableBody({ 'content-encoding': 'deflate' }), false)
    assert.equal(readableBody({ 'content-type': 'application/json; charset=utf-16' }), false)
    assert.equal(readableBody({ 'content-type': 'application/json;charset=utf-16le' }), false)
  })
})

describe('routeKey', () => {
  it('compares paths the way the app router does: any case, trailing slashes ignored', () => {
    assert.equal(routeKey('/API/Local/Launch/'), '/api/local/launch')
    assert.equal(routeKey('/api/obsidian/config//'), '/api/obsidian/config')
    assert.equal(routeKey('/'), '/')
  })
})

describe('vaultPathAnswer', () => {
  const vault = '/tomes/obsidian-vault'
  const ask = (vaultPath) => vaultPathAnswer(Buffer.from(JSON.stringify({ vaultPath, enabled: true })), vault)

  it('lets through no path, the mounted vault and folders inside it', () => {
    assert.equal(ask(undefined), null)
    assert.equal(ask(''), null)
    assert.equal(ask(vault), null)
    assert.equal(ask(`${vault}/`), null)
    assert.equal(ask(`${vault}/Campaign`), null)
  })

  it('explains where the vault is for a path typed as it is on the computer', () => {
    for (const typed of ['D:\\Obsidian', 'C:/Users/<you>/Vault', '/Users/<you>/Vault', '~/Vault', 'Vault']) {
      const answer = ask(typed)
      assert.equal(answer?.status, 400, typed)
      assert.match(answer.body.error, /Choose Obsidian Vault/)
      assert.match(answer.body.error, /\/tomes\/obsidian-vault/)
    }
  })

  it('is not fooled by a look-alike folder or a step back out', () => {
    assert.equal(ask('/tomes/obsidian-vault-other')?.status, 400)
    assert.equal(ask('/tomes/obsidian-vault/../home')?.status, 400)
  })

  it('lets through a vault the browser read, which lives in the container', () => {
    assert.equal(ask('/tmp/tusks-tomes-browser-copy/vaults/Vault-Alpha'), null)
    assert.equal(ask('/tmp/tusks-tomes-browser-copy-other/x')?.status, 400)
    assert.equal(ask('/tmp/tusks-tomes-browser-copy/../../tomes/home')?.status, 400)
    assert.equal(ask('/tmp')?.status, 400)
  })

  it('reads past a byte-order mark, as the app\'s parser does', () => {
    const body = Buffer.from(`\uFEFF${JSON.stringify({ vaultPath: 'D:\\Notes\\Vault' })}`)
    assert.equal(vaultPathAnswer(body, vault)?.status, 400)
    assert.equal(vaultPathAnswer(Buffer.from(`\uFEFF${JSON.stringify({ vaultPath: vault })}`), vault), null)
  })

  it('leaves a body that is not JSON for the app to refuse', () => {
    assert.equal(vaultPathAnswer(Buffer.from('not json'), vault), null)
  })
})

describe('the Tusk\'s Lore location', () => {
  const ask = (route, typed) => mountedPathAnswer(route, Buffer.from(JSON.stringify({ path: typed })))

  it('answers the Browse button with where the lore folder is set, since no folder window can open here', () => {
    const answer = dockerAnswer('POST', LORE_PICK_PATH)
    assert.deepEqual(answer, { status: 200, body: { ok: false, reason: 'error', detail: LORE_LOCATION_HINT } })
    assert.match(LORE_LOCATION_HINT, /TOMES_LORE_DIR/)
    assert.match(LORE_LOCATION_HINT, /\/tomes\/Tusks-Lore/)
  })

  it('lets the app handle the mounted lore folder, folders inside it, and no path at all', () => {
    for (const route of [LORE_PREVIEW_PATH, LORE_LOCATION_PATH]) {
      assert.equal(ask(route, undefined), null)
      assert.equal(ask(route, LORE_DIR), null)
      assert.equal(ask(route, `${LORE_DIR}/Campaign`), null)
    }
  })

  it('explains a path typed as it is on the computer, in the shape each screen reads', () => {
    for (const typed of ['E:\\Campaign Lore', 'C:/Users/<you>/Lore', '/Users/<you>/Tusks-Lore', '/tomes/Tusks-Lore-other', '/tomes/Tusks-Lore/../home']) {
      assert.deepEqual(ask(LORE_PREVIEW_PATH, typed), { status: 200, body: { ok: false, error: LORE_LOCATION_HINT } }, typed)
      assert.deepEqual(ask(LORE_LOCATION_PATH, typed), { status: 400, body: { error: LORE_LOCATION_HINT } }, typed)
    }
  })

  it('leaves forgetting the chosen folder to the app, which falls back to the mounted one', () => {
    assert.equal(dockerAnswer('DELETE', LORE_LOCATION_PATH), null)
    assert.equal(mountedPathAnswer('/api/lore/status', Buffer.from('{"path":"D:\\x"}')), null)
  })
})

describe('readAppVersion', () => {
  it('reads package.json, and gives null when there is none', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-version-'))
    try {
      assert.equal(readAppVersion(dir), null)
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }))
      assert.equal(readAppVersion(dir), '1.2.3')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('pickFolderAnswer', () => {
  it('offers the vault once anything is in it, ignoring the write-check probe', () => {
    const vault = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-pick-'))
    try {
      assert.equal(pickFolderAnswer(path.join(vault, 'absent')).ok, false)
      writeFileSync(path.join(vault, '.tomes-write-test-1'), '')
      assert.equal(pickFolderAnswer(vault).ok, false)
      writeFileSync(path.join(vault, 'Note.md'), '')
      assert.deepEqual(pickFolderAnswer(vault), { ok: true, path: vault })
    } finally {
      rmSync(vault, { recursive: true, force: true })
    }
  })
})

describe('unwritableDirs', () => {
  it('names only the folders it cannot save into, and leaves no probe behind', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-test-'))
    try {
      const missing = path.join(tmp, 'not-there')
      assert.deepEqual(unwritableDirs([tmp, missing]), [missing])
      assert.deepEqual(readdirSync(tmp), [])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('emptyFolder', () => {
  it('removes what is inside, files and folders, and keeps the folder', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-test-'))
    try {
      const uploads = path.join(tmp, 'uploads')
      mkdirSync(path.join(uploads, 'unpacked-zip', 'tracks'), { recursive: true })
      writeFileSync(path.join(uploads, 'unpacked-zip', 'tracks', 'DM.flac'), 'x')
      writeFileSync(path.join(uploads, 'left-behind.zip'), 'x')
      writeFileSync(path.join(tmp, 'beside.txt'), 'x')
      emptyFolder(uploads)
      assert.deepEqual(readdirSync(uploads), [])
      assert.ok(existsSync(path.join(tmp, 'beside.txt')), 'nothing outside the folder is touched')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('does nothing when the folder is not there', () => {
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-test-'))
    try {
      emptyFolder(path.join(tmp, 'never-made'))
      assert.deepEqual(readdirSync(tmp), [])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('requestStop', () => {
  it('asks the app to stop, then insists, then kills', async () => {
    const signals = []
    const child = { kill: (signal) => signals.push(signal) }
    const timers = requestStop(child, { insistAfterMs: 10, killAfterMs: 40 })
    assert.deepEqual(signals, ['SIGTERM'])
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.deepEqual(signals, ['SIGTERM', 'SIGTERM', 'SIGKILL'])
    timers.forEach(clearTimeout)
  })
})

describe('decideAccess', () => {
  const cases = [
    // [description, input, expected]
    ['nothing presented', { cookieToken: null, queryToken: null, method: 'GET' }, 'deny'],
    ['a valid cookie on a page load', { cookieToken: TOKEN, queryToken: null, method: 'GET' }, 'allow'],
    ['a valid cookie on a write', { cookieToken: TOKEN, queryToken: null, method: 'POST' }, 'allow'],
    ['a wrong cookie', { cookieToken: 'nope', queryToken: null, method: 'GET' }, 'deny'],
    ['a valid link token, no cookie yet', { cookieToken: null, queryToken: TOKEN, method: 'GET' }, 'exchange'],
    ['a wrong link token', { cookieToken: null, queryToken: 'nope', method: 'GET' }, 'deny'],
    ['a link token on a write', { cookieToken: null, queryToken: TOKEN, method: 'POST' }, 'deny'],
    ['a signed-in browser opening an old link', { cookieToken: TOKEN, queryToken: 'stale', method: 'GET' }, 'exchange'],
    ['a signed-in browser opening the launcher link again', { cookieToken: TOKEN, queryToken: TOKEN, method: 'GET' }, 'exchange'],
    ['a signed-in write that carries a stray link token', { cookieToken: TOKEN, queryToken: 'stale', method: 'POST' }, 'allow'],
    ['a wrong cookie with a wrong link token', { cookieToken: 'nope', queryToken: 'nope', method: 'GET' }, 'deny'],
    ['a valid link token on a HEAD request', { cookieToken: null, queryToken: TOKEN, method: 'HEAD' }, 'exchange'],
  ]
  for (const [description, input, expected] of cases) {
    it(`${description} -> ${expected}`, () => {
      assert.equal(decideAccess(input, isValid), expected)
    })
  }
})

describe('pure helpers', () => {
  it('accepts only this machine on the public port as Host', () => {
    assert.ok(hostAllowed('localhost:5180', 5180))
    assert.ok(hostAllowed('127.0.0.1:5180', 5180))
    assert.ok(hostAllowed('[::1]:5180', 5180))
    assert.ok(!hostAllowed('localhost:5173', 5180))
    assert.ok(!hostAllowed('evil.example:5180', 5180))
    assert.ok(!hostAllowed(undefined, 5180))
  })

  it('accepts a missing Origin or this machine, and nothing else', () => {
    assert.ok(originAllowed(undefined, 5180))
    assert.ok(originAllowed('http://localhost:5180', 5180))
    assert.ok(!originAllowed('null', 5180))
    assert.ok(!originAllowed('http://evil.example', 5180))
  })

  it('compares tokens', () => {
    assert.ok(isValid(TOKEN))
    assert.ok(!isValid(TOKEN + 'x'))
    assert.ok(!isValid(''))
    assert.ok(!isValid(null))
  })

  it('parses cookies and strips the token from URLs', () => {
    assert.equal(parseCookies(`a=1; ${cookieName(5180)}=xyz; b=2`).get(cookieName(5180)), 'xyz')
    assert.equal(stripToken('/library?tomes_token=abc&tab=2'), '/library?tab=2')
    assert.equal(stripToken('/?tomes_token=abc'), '/')
  })

  it('names the cookie after the port, so two copies of Tomes keep separate sign-ins', () => {
    assert.equal(cookieName(5180), `${COOKIE_PREFIX}_5180`)
    assert.notEqual(cookieName(5180), cookieName(5181))
  })

  it('says how to sign in as plain text, and marks the launchers up only when asked', () => {
    assert.match(signInHint(), /Start-Tomes\.bat on Windows, Start Tomes\.command on a Mac, \.\/tomes\.sh start on Linux/)
    assert.doesNotMatch(signInHint(), /[<>]/)
    assert.match(signInHint((launcher) => `<b>${launcher}</b>`), /<b>Start-Tomes\.bat<\/b> on Windows/)
  })

  it('addresses forwarded requests to the app and drops only the gate cookies', () => {
    const out = forwardHeaders({ host: 'localhost:5180', origin: 'http://localhost:5180', cookie: `x=1; ${cookieName(5180)}=t; ${cookieName(5181)}=u` }, 5173)
    assert.equal(out.host, '127.0.0.1:5173')
    assert.equal(out.origin, 'http://127.0.0.1:5173')
    assert.equal(out.cookie, 'x=1')
    assert.equal(forwardHeaders({ cookie: `${cookieName(5180)}=t` }, 5173).cookie, undefined)
  })

  it('points the app\'s own redirects back at the public address', () => {
    assert.equal(rewriteLocation('http://127.0.0.1:5173/x', 5173, 5180), 'http://localhost:5180/x')
    assert.equal(rewriteLocation('/relative', 5173, 5180), '/relative')
  })
})

describe('the gate in front of a stand-in app', () => {
  let app
  let gate
  const opts = { token: TOKEN, publicPort: 0, appHost: '127.0.0.1', appPort: 0 }
  const seen = []

  before(async () => {
    app = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers })
      if (req.url === '/sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: one\n\n')
        setTimeout(() => { res.write('data: two\n\n'); res.end() }, 300)
        return
      }
      if (req.url === OBSIDIAN_CONFIG_PATH || req.url === LORE_LOCATION_PATH) {
        let received = ''
        req.on('data', (c) => { received += c })
        req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ received })) })
        return
      }
      if (req.url === '/upload') {
        let bytes = 0
        req.on('data', (c) => { bytes += c.length })
        req.on('end', () => { res.writeHead(200); res.end(String(bytes)) })
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    opts.appPort = app.address().port

    gate = createGateServer(opts)
    gate.listen(0, '127.0.0.1')
    await once(gate, 'listening')
    opts.publicPort = gate.address().port
    cookie = `${cookieName(opts.publicPort)}=${TOKEN}`
  })

  after(() => { gate.close(); app.close() })

  function request(pathname, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: opts.publicPort,
        method,
        path: pathname,
        headers: { host: `localhost:${opts.publicPort}`, ...headers },
      }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }))
      })
      req.on('error', reject)
      if (body) req.end(body)
      else req.end()
    })
  }

  let cookie

  it('refuses a request with no sign-in, naming the launcher on every system', async () => {
    const res = await request('/', { headers: { accept: 'text/html' } })
    assert.equal(res.status, 401)
    assert.match(res.body, /Start-Tomes\.bat/)
    assert.match(res.body, /Start Tomes\.command/)
    assert.match(res.body, /tomes\.sh start/)
  })

  it('answers the folder picker itself, from the mounted vault, without asking the app', async () => {
    const vault = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-vault-'))
    try {
      opts.vaultDir = vault
      seen.length = 0
      const headers = { cookie, origin: `http://localhost:${opts.publicPort}` }
      const empty = JSON.parse((await request(PICK_FOLDER_PATH, { method: 'POST', headers })).body)
      assert.equal(empty.ok, false)
      assert.equal(empty.reason, 'unavailable')
      assert.match(empty.detail, /Choose Obsidian Vault/)
      writeFileSync(path.join(vault, 'Note.md'), '# A note\n')
      const chosen = JSON.parse((await request(PICK_FOLDER_PATH, { method: 'POST', headers })).body)
      assert.deepEqual(chosen, { ok: true, path: vault })
      assert.equal(seen.length, 0)
    } finally {
      delete opts.vaultDir
      rmSync(vault, { recursive: true, force: true })
    }
  })

  it('answers the Updates card itself, and refuses to apply, without asking the app', async () => {
    opts.appVersion = '9.9.9'
    opts.build = '9.9.9-docker.1'
    opts.fetchImpl = async () => new Response(JSON.stringify({ version: '10.0.0' }))
    try {
      seen.length = 0
      const headers = { cookie, origin: `http://localhost:${opts.publicPort}` }
      const status = JSON.parse((await request('/api/updater/status', { headers: { cookie } })).body)
      assert.equal(status.head.shortSha, 'v9.9.9')
      assert.match(status.head.subject, /build 9\.9\.9-docker\.1$/)
      assert.equal(status.blockedReason, DOCKER_UPDATE_HINT)
      const check = JSON.parse((await request('/api/updater/check', { method: 'POST', headers })).body)
      assert.equal(check.fetchOk, true)
      assert.equal(check.updateGuide.available, true)
      assert.equal(check.updateGuide.latestVersion, '10.0.0')
      const apply = await request(UPDATER_APPLY_PATH, { method: 'POST', headers, body: '{}' })
      assert.equal(apply.status, 412)
      assert.equal(JSON.parse(apply.body).error, DOCKER_UPDATE_HINT)
      assert.equal(seen.length, 0)
    } finally {
      delete opts.appVersion
      delete opts.build
      delete opts.fetchImpl
    }
  })

  it('answers a computer path for the Obsidian vault itself, and passes the mounted vault through unchanged', async () => {
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    seen.length = 0
    const typed = await request(OBSIDIAN_CONFIG_PATH, { method: 'POST', headers, body: JSON.stringify({ vaultPath: 'D:\\Obsidian', enabled: true }) })
    assert.equal(typed.status, 400)
    assert.match(JSON.parse(typed.body).error, /Choose Obsidian Vault/)
    assert.equal(seen.length, 0)

    const sent = JSON.stringify({ vaultPath: '/tomes/obsidian-vault', enabled: true, modeB: false })
    const mounted = await request(OBSIDIAN_CONFIG_PATH, { method: 'POST', headers, body: sent })
    assert.equal(mounted.status, 200)
    assert.equal(JSON.parse(mounted.body).received, sent)
    assert.equal(seen.length, 1)
  })

  it('answers a computer path for Tusk\'s Lore itself, and passes the mounted folder through unchanged', async () => {
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    seen.length = 0
    const typed = await request(LORE_LOCATION_PATH, { method: 'PUT', headers, body: JSON.stringify({ path: 'E:\\Campaign Lore' }) })
    assert.equal(typed.status, 400)
    assert.match(JSON.parse(typed.body).error, /TOMES_LORE_DIR/)
    const preview = await request(LORE_PREVIEW_PATH, { method: 'POST', headers, body: JSON.stringify({ path: 'E:\\Campaign Lore' }) })
    assert.equal(preview.status, 200)
    assert.equal(JSON.parse(preview.body).ok, false)
    assert.equal(seen.length, 0)

    const sent = JSON.stringify({ path: LORE_DIR })
    const mounted = await request(LORE_LOCATION_PATH, { method: 'PUT', headers, body: sent })
    assert.equal(mounted.status, 200)
    assert.equal(JSON.parse(mounted.body).received, sent)
    assert.equal(seen.length, 1)
  })

  it('refuses an oversized Obsidian settings request without reaching the app', async () => {
    seen.length = 0
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    const res = await request(OBSIDIAN_CONFIG_PATH, { method: 'POST', headers, body: 'x'.repeat(70 * 1024) })
    assert.equal(res.status, 413)
    assert.equal(seen.length, 0)
  })

  it('answers every spelling of its paths that the app router would accept', async () => {
    seen.length = 0
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    for (const p of ['/api/local/launch/', '/API/Local/Launch', '/api/local/launch//']) {
      const res = await request(p, { method: 'POST', headers, body: '{"provider":"ollama"}' })
      assert.equal(JSON.parse(res.body).spawned, false, p)
    }
    const typed = await request('/api/Obsidian/Config/', { method: 'POST', headers, body: JSON.stringify({ vaultPath: 'D:\\Obsidian' }) })
    assert.equal(typed.status, 400)
    const status = await request('/API/updater/status/', { headers: { cookie } })
    assert.equal(JSON.parse(status.body).blockedReason, DOCKER_UPDATE_HINT)
    assert.equal(seen.length, 0)
  })

  it('outlives a client that leaves mid-body and a malformed request target', async () => {
    await new Promise((resolve) => {
      const sock = net.connect(opts.publicPort, '127.0.0.1', () => {
        sock.write(
          `POST ${OBSIDIAN_CONFIG_PATH} HTTP/1.1\r\nHost: localhost:${opts.publicPort}\r\nCookie: ${cookie}\r\n` +
          'Content-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"vaultPath":',
        )
        setTimeout(() => { sock.destroy(); resolve() }, 100)
      })
    })
    const reply = await new Promise((resolve) => {
      let data = ''
      const sock = net.connect(opts.publicPort, '127.0.0.1', () => {
        sock.write(`GET http://[ HTTP/1.1\r\nHost: localhost:${opts.publicPort}\r\nCookie: ${cookie}\r\n\r\n`)
      })
      sock.on('data', (d) => { data += d })
      sock.on('close', () => resolve(data))
      sock.on('error', () => resolve(data))
      setTimeout(() => sock.destroy(), 1000)
    })
    assert.match(reply, /^HTTP\/1\.1 400/)
    assert.equal((await request('/__gate/health')).status, 200)
  })

  it('answers the local-model launch route without reaching the app', async () => {
    seen.length = 0
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    const res = await request('/api/local/launch', { method: 'POST', headers, body: '{"provider":"ollama"}' })
    assert.equal(JSON.parse(res.body).spawned, false)
    assert.equal(seen.length, 0)
  })

  it('still refuses the Updates card without a sign-in or from another site', async () => {
    assert.equal((await request('/api/updater/status')).status, 401)
    const foreign = await request(UPDATER_APPLY_PATH, {
      method: 'POST',
      headers: { cookie, origin: 'https://evil.example' },
    })
    assert.equal(foreign.status, 403)
  })

  it('still refuses the folder picker without a sign-in or from another site', async () => {
    assert.equal((await request(PICK_FOLDER_PATH, { method: 'POST' })).status, 401)
    const foreign = await request(PICK_FOLDER_PATH, {
      method: 'POST',
      headers: { cookie, origin: 'https://evil.example' },
    })
    assert.equal(foreign.status, 403)
  })

  it('swaps a link token for a cookie and removes it from the address', async () => {
    const res = await request(`/library?tomes_token=${TOKEN}`)
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, '/library')
    const setCookie = res.headers['set-cookie'][0]
    assert.match(setCookie, new RegExp(`^${cookieName(opts.publicPort)}=`))
    assert.match(setCookie, /HttpOnly/)
    assert.match(setCookie, /SameSite=Strict/)
  })

  it('forwards a signed-in request as if it came from the app\'s own machine', async () => {
    seen.length = 0
    const res = await request('/api/thing', { headers: { cookie: `other=1; ${cookie}` } })
    assert.equal(res.status, 200)
    assert.equal(seen[0].headers.host, `127.0.0.1:${opts.appPort}`)
    assert.equal(seen[0].headers.cookie, 'other=1')
  })

  it('refuses a Host that does not name this machine', async () => {
    const res = await request('/api/thing', { headers: { host: `evil.example:${opts.publicPort}`, cookie } })
    assert.equal(res.status, 421)
  })

  it('refuses a write from another website even with the cookie', async () => {
    const res = await request('/api/thing', { method: 'POST', headers: { cookie, origin: 'http://evil.example' }, body: '{}' })
    assert.equal(res.status, 403)
  })

  it('passes a same-origin write with the Origin rewritten for the app', async () => {
    seen.length = 0
    const res = await request('/api/thing', { method: 'POST', headers: { cookie, origin: `http://localhost:${opts.publicPort}` }, body: '{}' })
    assert.equal(res.status, 200)
    assert.equal(seen[0].headers.origin, `http://127.0.0.1:${opts.appPort}`)
  })

  it('streams server-sent events without holding them back', async () => {
    const firstChunkAt = await new Promise((resolve, reject) => {
      const started = Date.now()
      const req = http.request({ host: '127.0.0.1', port: opts.publicPort, path: '/sse', headers: { host: `localhost:${opts.publicPort}`, cookie } }, (res) => {
        if (res.statusCode !== 200) { res.destroy(); return reject(new Error(`status ${res.statusCode}`)) }
        res.once('data', (chunk) => {
          if (!String(chunk).startsWith('data: one')) return reject(new Error(`unexpected first chunk: ${chunk}`))
          resolve(Date.now() - started)
          res.destroy()
        })
      })
      req.on('error', reject)
      req.end()
    })
    assert.ok(firstChunkAt < 250, `first event took ${firstChunkAt} ms`)
  })

  it('streams a large upload through', async () => {
    const body = Buffer.alloc(20 * 1024 * 1024, 7)
    const res = await request('/upload', { method: 'POST', headers: { cookie }, body })
    assert.equal(res.status, 200)
    assert.equal(res.body, String(body.length))
  })

  // The app shows an API error's text as it is, so tags would be printed.
  it('refuses as plain text when the caller asked for JSON', async () => {
    const res = await request('/api/health', { headers: { accept: 'application/json' } })
    assert.equal(res.status, 401)
    const message = JSON.parse(res.body).error
    assert.match(message, /Start-Tomes\.bat/)
    assert.doesNotMatch(message, /<\/?[a-z]+>/i)
  })

  it('answers HEAD on the Updates card itself', async () => {
    seen.length = 0
    const res = await request('/api/updater/status', { method: 'HEAD', headers: { cookie } })
    assert.equal(res.status, 200)
    assert.deepEqual(seen, [])
  })

  it('answers Uninstall and the release-channel switch itself', async () => {
    seen.length = 0
    const origin = `http://localhost:${opts.publicPort}`
    const uninstall = await request('/api/addons/audio-addon', { method: 'DELETE', headers: { cookie, origin } })
    assert.equal(uninstall.status, 409)
    assert.equal(JSON.parse(uninstall.body).error, WHISPER_BUILT_IN_HINT)
    const channel = await request('/api/settings/dev-auth', { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: '{}' })
    assert.equal(channel.status, 403)
    assert.deepEqual(seen, [])
  })

  it('checks the Obsidian vault path in a body that starts with a byte-order mark', async () => {
    seen.length = 0
    const res = await request(OBSIDIAN_CONFIG_PATH, {
      method: 'POST',
      headers: { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' },
      body: `\uFEFF${JSON.stringify({ vaultPath: 'D:\\Notes\\Vault' })}`,
    })
    assert.equal(res.status, 400)
    assert.match(JSON.parse(res.body).error, /Choose Obsidian Vault/)
    assert.deepEqual(seen, [])
  })

  it('does not pass on Obsidian settings it cannot read as the app would', async () => {
    seen.length = 0
    const origin = `http://localhost:${opts.publicPort}`
    for (const extra of [{ 'content-encoding': 'gzip' }, { 'content-type': 'application/json; charset=utf-16' }]) {
      const res = await request(OBSIDIAN_CONFIG_PATH, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json', ...extra },
        body: JSON.stringify({ vaultPath: 'D:\\Notes\\Vault' }),
      })
      assert.equal(res.status, 415)
    }
    assert.deepEqual(seen, [])
  })

  // One browser keeps one set of cookies for `localhost`, whatever the port.
  it('keeps a browser signed in when it signs in to a second Tomes on another port', async () => {
    const otherOpts = { token: 'another-token-0123456789abcdefghijklmnopqrstuv', publicPort: 0, appHost: '127.0.0.1', appPort: opts.appPort }
    const other = createGateServer(otherOpts)
    other.listen(0, '127.0.0.1')
    await once(other, 'listening')
    otherOpts.publicPort = other.address().port
    try {
      const jar = new Map()
      for (const each of [opts, otherOpts]) {
        const res = await new Promise((resolve, reject) => {
          http.get({ host: '127.0.0.1', port: each.publicPort, path: `/?tomes_token=${each.token}`, headers: { host: `localhost:${each.publicPort}` } }, resolve).on('error', reject)
        })
        res.resume()
        assert.equal(res.statusCode, 302)
        const [name, value] = String(res.headers['set-cookie']).split(';')[0].split(/=(.*)/s)
        jar.set(name, value)
      }
      assert.equal(jar.size, 2)
      const header = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
      for (const each of [opts, otherOpts]) {
        const res = await new Promise((resolve, reject) => {
          http.get({ host: '127.0.0.1', port: each.publicPort, path: '/api/health', headers: { host: `localhost:${each.publicPort}`, cookie: header } }, resolve).on('error', reject)
        })
        res.resume()
        assert.equal(res.statusCode, 200, `port ${each.publicPort}`)
      }
      // Neither token is shown to the app behind either gate.
      assert.equal(seen.at(-1).headers.cookie, undefined)
    } finally {
      other.close()
    }
  })

  it('reports health without a sign-in', async () => {
    const res = await request('/__gate/health')
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { ok: true })
  })
})

describe('publicLogLine', () => {
  it("shows the address people open, not the app's inside port", () => {
    assert.equal(
      publicLogLine("  Tusk's Tomes — http://127.0.0.1:5173 (starting…)", 5173, 5180),
      "  Tusk's Tomes — http://localhost:5180 (starting…)",
    )
  })
  it('says how to sign in on the ready line', () => {
    assert.equal(
      publicLogLine('  READY in 0.31s — http://127.0.0.1:5173', 5173, 5180),
      '  READY in 0.31s — http://localhost:5180 (open it with the start launcher, which signs this browser in)',
    )
  })
  it('leaves other lines alone', () => {
    assert.equal(publicLogLine('[addons] "Audio Transcription" loaded', 5173, 5180), '[addons] "Audio Transcription" loaded')
    assert.equal(publicLogLine('see http://127.0.0.1:11434', 5173, 5180), 'see http://127.0.0.1:11434')
  })
})

describe('signInLinkLine', () => {
  it('names the published address with the key the Support launcher removes', () => {
    const line = signInLinkLine(5180, TOKEN)
    assert.equal(line, `[gate] Sign in once from Docker Desktop: open http://localhost:5180/?tomes_token=${TOKEN}`)
    assert.equal(line.replace(/(tomes_token=)[A-Za-z0-9_-]+/, '$1<removed>').includes(TOKEN), false)
  })
  it('the sign-in page says where the link is', () => {
    assert.match(signInHint(), /Docker Desktop\? Open the sign-in link in this container's Logs/)
  })
})

describe('the Docker update check', () => {
  const pkg = (version) => async () => new Response(JSON.stringify({ name: 'tusks-tomes', version }))
  it('links the update page from the status, without checking', () => {
    const status = dockerUpdaterStatus('2.9.1')
    assert.deepEqual(status.updateGuide, { url: DOCKER_UPDATE_GUIDE })
    assert.match(DOCKER_UPDATE_GUIDE, /^https:\/\/kochitusker\.github\.io\/Tusks-Tomes\/.*#updating$/)
  })
  it('says an update is available when the released version is newer', async () => {
    const latest = await latestReleasedVersion(pkg('2.10.0'))
    const check = dockerUpdaterStatus('2.9.1', { check: true, latest })
    assert.equal(check.fetchOk, true)
    assert.deepEqual(check.updateGuide, { url: DOCKER_UPDATE_GUIDE, latestVersion: '2.10.0', available: true })
  })
  it('says up to date on the same or an older release', async () => {
    for (const v of ['2.9.1', '2.9.0']) {
      const check = dockerUpdaterStatus('2.9.1', { check: true, latest: await latestReleasedVersion(pkg(v)) })
      assert.equal(check.updateGuide.available, false)
    }
  })
  it('reports a failed check plainly', async () => {
    const latest = await latestReleasedVersion(async () => { throw new Error('offline') })
    const check = dockerUpdaterStatus('2.9.1', { check: true, latest })
    assert.equal(check.fetchOk, false)
    assert.match(check.fetchError, /could not reach GitHub/)
    assert.deepEqual(check.updateGuide, { url: DOCKER_UPDATE_GUIDE })
  })
})
