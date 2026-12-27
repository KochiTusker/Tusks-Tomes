// Tests for the sign-in gate. Run with: node --test docker/gate/gate.test.mjs
// They open sockets on the loopback only, and write only inside one
// temporary folder of their own, which they remove.

import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CAMPAIGN_FOLDER_HINT,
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
  FOUNDRY_DOORS,
  FROM_FOUNDRY_PAGE,
  hostAllowed,
  LOCAL_LAUNCH_HINT,
  LORE_DIR,
  loreLocationHint,
  LORE_LOCATION_PATH,
  LORE_PICK_PATH,
  LORE_PREVIEW_PATH,
  mountedPathAnswer,
  INPUT_FOLDER_PATH,
  makeTokenCheck,
  originAllowed,
  parseCookies,
  publicLogLine,
  keptBefore,
  keptElsewhere,
  folderIsNew,
  inputFolderPathHint,
  lineWithFolders,
  startFrom,
  startLine,
  KEEP_PATH,
  FOLDERS_PATH,
  readyBlock,
  writableDirs,
  scriptPaths,
  BROWSER_COPY_DIR,
  PICK_FOLDER_PATH,
  pickFolderAnswer,
  readableBody,
  readAppVersion,
  readBuildIdentity,
  RELEASE_CHANNEL_HINT,
  VAULT_SHARED_FOLDER_HINT,
  requestStop,
  rewriteLocation,
  routeKey,
  signInHint,
  LINE_UPDATE_HINT,
  signInSteps,
  afterSignIn,
  stripToken,
  unwritableDirs,
  UPDATER_APPLY_PATH,
  inputFolderPathAnswer,
  WHISPER_BUILT_IN_HINT,
  WHISPER_CPP_HINT,
} from './gate.mjs'
import { VAULT_DIR } from './gate.mjs'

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


  it('names the exact Updates card button and link labels in DOCKER_UPDATE_HINT', () => {
    assert.match(DOCKER_UPDATE_HINT, /\bCheck for updates\b/)
    assert.match(DOCKER_UPDATE_HINT, /\bHow to update the Docker version\b/)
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

  it('reports whisper.cpp as unavailable in the status shape Settings reads', () => {
    assert.deepEqual(dockerAnswer('GET', '/api/whisper-cpp/status'), {
      status: 200,
      body: {
        unavailable: true,
        configured: false,
        binaryPath: null,
        modelPath: null,
        binaryOk: false,
        version: null,
        modelOk: false,
        modelSizeMb: null,
        backends: null,
        summary: WHISPER_CPP_HINT,
      },
    })
  })

  it('leaves everything else, and other methods on the same paths, to the app', () => {
    assert.equal(dockerAnswer('GET', '/api/local/launch'), null)
    assert.equal(dockerAnswer('POST', '/api/whisper-cpp/status'), null)
    assert.equal(dockerAnswer('GET', '/api/whisper-cpp/config'), null)
    assert.equal(dockerAnswer('GET', '/api/input-folder/pick'), null)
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

  it('answers the Vault pairing status as not paired, with the shared-folder hint the card lists', () => {
    for (const method of ['GET', 'HEAD']) {
      assert.deepEqual(dockerAnswer(method, '/api/vault/pair'), {
        status: 200,
        body: { paired: false, source: 'none', link: 'by-folder', notes: [VAULT_SHARED_FOLDER_HINT] },
      })
    }
    assert.match(VAULT_SHARED_FOLDER_HINT, /Output folder/)
    assert.match(VAULT_SHARED_FOLDER_HINT, /Input folder/)
    assert.match(VAULT_SHARED_FOLDER_HINT, /Obsidian vault/)
  })

  it('refuses Send to Vault with the same hint, in the shape the screen shows as an error', () => {
    assert.deepEqual(dockerAnswer('POST', '/api/vault/export-chronicle'), {
      status: 409,
      body: { error: VAULT_SHARED_FOLDER_HINT },
    })
    assert.equal(dockerAnswer('GET', '/api/vault/export-chronicle'), null)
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
    assert.equal(routeKey('/api/input-folder//'), '/api/input-folder')
    assert.equal(routeKey('/'), '/')
  })
})

describe('inputFolderPathAnswer', () => {
  const vault = '/tomes/obsidian-vault'
  const ask = (path) => inputFolderPathAnswer(Buffer.from(JSON.stringify({ path })), vault)

  it('lets through no path, the mounted vault and folders inside it', () => {
    assert.equal(ask(undefined), null)
    assert.equal(ask(''), null)
    assert.equal(ask(vault), null)
    assert.equal(ask(`${vault}/`), null)
    assert.equal(ask(`${vault}/Campaign`), null)
  })

  it('explains where the folder is for a path typed as it is on the computer', () => {
    for (const typed of ['D:\\Obsidian', 'C:/Users/<you>/Vault', '/Users/<you>/Vault', '~/Vault', 'Vault']) {
      const answer = ask(typed)
      assert.equal(answer?.status, 400, typed)
      assert.match(answer.body.error, /pick your Input folder in your browser/)
      assert.match(answer.body.error, /\/tomes\/obsidian-vault/)
    }
  })

  it('is not fooled by a look-alike folder or a step back out', () => {
    assert.equal(ask('/tomes/obsidian-vault-other')?.status, 400)
    assert.equal(ask('/tomes/obsidian-vault/../home')?.status, 400)
  })

  it('lets through a folder the browser read, which lives in the container\'s data volume', () => {
    const copies = path.posix.join('/tomes', 'home', '.local', 'share', 'tusks-tomes', 'input-copies', 'folders')
    assert.equal(ask(`${copies}/Vault-Alpha`), null)
    assert.equal(ask(`${copies}-other/x`)?.status, 400)
    assert.equal(ask(`${copies}/../../../../../../tomes/home`)?.status, 400)
    assert.equal(ask('/tmp')?.status, 400)
  })

  it('reads past a byte-order mark, as the app\'s parser does', () => {
    const body = Buffer.from(`\uFEFF${JSON.stringify({ path: 'D:\\Notes\\Vault' })}`)
    assert.equal(inputFolderPathAnswer(body, vault)?.status, 400)
    assert.equal(inputFolderPathAnswer(Buffer.from(`\uFEFF${JSON.stringify({ path: vault })}`), vault), null)
  })

  it('leaves a body that is not JSON for the app to refuse', () => {
    assert.equal(inputFolderPathAnswer(Buffer.from('not json'), vault), null)
  })
})

describe('campaigns with their own folders', () => {
  const ask = (route, body) => mountedPathAnswer(route, Buffer.from(JSON.stringify(body)))
  const refused = { status: 409, body: { error: CAMPAIGN_FOLDER_HINT } }

  it('answers the folder window with where a campaign can keep its files', () => {
    assert.deepEqual(dockerAnswer('POST', '/api/campaigns/pick'), {
      status: 200,
      body: { ok: false, reason: 'unavailable', detail: CAMPAIGN_FOLDER_HINT },
    })
  })

  it('refuses a folder that is only inside the container, for a new campaign and for one kept elsewhere', () => {
    for (const folder of ['/tmp', '/vault', 'D:\\Campaigns']) {
      assert.deepEqual(ask('/api/campaigns', { name: 'PC-Alpha Road', home: 'elsewhere', folder }), refused)
      assert.deepEqual(ask('/api/campaigns/folder', { id: 'campaign-1', folder }), refused)
    }
  })

  it('lets a campaign with a folder inside the Output folder through', () => {
    assert.equal(ask('/api/campaigns', { name: 'PC-Alpha Road', home: 'own' }), null)
  })
})

describe('the Tusk\'s Lore location', () => {
  const ask = (route, typed) => mountedPathAnswer(route, Buffer.from(JSON.stringify({ path: typed })))

  it('answers the Browse button with where the lore folder is set, since no folder window can open here', () => {
    const answer = dockerAnswer('POST', LORE_PICK_PATH)
    assert.deepEqual(answer, { status: 200, body: { ok: false, reason: 'unavailable', detail: loreLocationHint() } })
    assert.match(loreLocationHint(), /TOMES_LORE_DIR/)
    assert.match(loreLocationHint(), /\/tomes\/Tusks-Lore/)
    assert.match(loreLocationHint(), /Choose-Output-Folder\.bat/)
    assert.match(loreLocationHint(), /Choose Output Folder\.command/)
    assert.match(loreLocationHint(), /\.\/tomes\.sh choose-output/)
  })

  it("names the folder on the owner's own computer, when the launcher passed it, never the container's", () => {
    const label = 'D:/Campaign/Tusks-Lore'
    const hint = loreLocationHint(label)
    assert.match(hint, /^In Docker, Tomes saves to D:\/Campaign\/Tusks-Lore\. To use another folder, run Choose-Output-Folder\.bat/)
    assert.doesNotMatch(hint, /\/tomes\/Tusks-Lore/)
    assert.deepEqual(dockerAnswer('POST', LORE_PICK_PATH, { loreLabel: label }), { status: 200, body: { ok: false, reason: 'unavailable', detail: hint } })
    assert.deepEqual(mountedPathAnswer(LORE_LOCATION_PATH, Buffer.from('{"path":"/tmp"}'), { loreLabel: label }), { status: 400, body: { error: hint } })
  })

  it('refuses an Output folder that is only inside the container, where Word files would not reach the disk', () => {
    for (const typed of ['/tmp', BROWSER_COPY_DIR, '/models', '/tomes/Tusks-Tomes/Sessions']) {
      for (const route of [LORE_PREVIEW_PATH, LORE_LOCATION_PATH]) {
        assert.notEqual(ask(route, typed), null, `${route} ${typed}`)
      }
    }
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
      assert.deepEqual(ask(LORE_PREVIEW_PATH, typed), { status: 200, body: { ok: false, error: loreLocationHint() } }, typed)
      assert.deepEqual(ask(LORE_LOCATION_PATH, typed), { status: 400, body: { error: loreLocationHint() } }, typed)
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
  it('explains how to switch via the launcher when the mounted folder has files, instead of silently re-selecting it', () => {
    const vault = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-pick-'))
    try {
      const absent = pickFolderAnswer(path.join(vault, 'absent'))
      assert.equal(absent.ok, false)
      assert.equal(absent.reason, 'unavailable')
      assert.match(absent.detail, /keeps a copy of the folder you pick/)
      assert.match(absent.detail, /with no copy, press Cancel and run Choose-Obsidian-Vault\.bat/)
      assert.doesNotMatch(absent.detail, /is reading/)

      writeFileSync(path.join(vault, '.tomes-write-test-1'), '')
      const probeOnly = pickFolderAnswer(vault)
      assert.equal(probeOnly.ok, false)
      assert.equal(probeOnly.reason, 'unavailable')
      assert.doesNotMatch(probeOnly.detail, /is reading/)

      writeFileSync(path.join(vault, 'Note.md'), '')
      const mounted = pickFolderAnswer(vault)
      assert.equal(mounted.ok, false)
      assert.equal(mounted.reason, 'unavailable')
      assert.match(mounted.detail, /Choose-Obsidian-Vault\.bat/)
      assert.match(mounted.detail, /Choose Obsidian Vault\.command/)
      assert.match(mounted.detail, /\.\/tomes\.sh choose-vault/)

      const labelled = pickFolderAnswer(vault, 'D:/Campaign/Notes')
      assert.equal(labelled.ok, false)
      assert.equal(labelled.reason, 'unavailable')
      assert.match(labelled.detail, /D:\/Campaign\/Notes/)
      assert.doesNotMatch(labelled.detail, /\/tomes\/obsidian-vault/)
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
    assert.equal(afterSignIn('//a//evil.example/x?tomes_token=abc'), '/evil.example/x', 'an address on this computer only')
    assert.equal(afterSignIn('/.//evil.example/?tomes_token=abc'), '/evil.example/')
    assert.equal(afterSignIn('/library?tomes_token=abc&tab=2'), '/library?tab=2')
    assert.equal(stripToken('/.//api/updater/apply'), '//api/updater/apply', 'passed on as it was asked')
  })

  it('names the cookie after the port, so two copies of Tomes keep separate sign-ins', () => {
    assert.equal(cookieName(5180), `${COOKIE_PREFIX}_5180`)
    assert.notEqual(cookieName(5180), cookieName(5181))
  })

  it('says how to sign in as plain text, and as steps on a page', () => {
    assert.match(signInHint(), /Start-Tomes\.bat on Windows, Start Tomes\.command on a Mac, \.\/tomes\.sh start on Linux/)
    assert.doesNotMatch(signInHint(), /[<>]/)
    assert.match(signInSteps(), /<b>Start-Tomes\.bat<\/b> on Windows/)
  })

  it('names no launcher to someone who started Tomes with one line and has none', () => {
    for (const text of [signInHint(true), signInSteps(true), dockerUpdaterStatus('3.1.0', { byLine: true }).blockedReason]) {
      assert.match(text, /[Pp]aste the line you started Tomes with again/)
      assert.doesNotMatch(text, /launcher|\.bat|tomes\.sh/i)
    }
    assert.equal(dockerUpdaterStatus('3.1.0', { byLine: true }).blockedReason, LINE_UPDATE_HINT)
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
  let appIsReady = true

  before(async () => {
    app = http.createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers })
      if (req.url === '/api/health') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, ready: appIsReady }))
        return
      }
      if (req.url === '/sse') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: one\n\n')
        setTimeout(() => { res.write('data: two\n\n'); res.end() }, 300)
        return
      }
      if (req.url === INPUT_FOLDER_PATH || req.url === LORE_LOCATION_PATH) {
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

  it('lets the dice recorder in Foundry reach its two addresses without a sign-in, as itself', async () => {
    const origin = 'https://table-alpha.example'
    for (const door of FOUNDRY_DOORS) {
      for (const method of ['POST', 'OPTIONS']) {
        seen.length = 0
        const res = await request(door, { method, headers: { origin, cookie, authorization: 'Bearer key' } })
        assert.equal(res.status, 200, `${method} ${door}`)
        assert.equal(seen[0].headers.origin, origin)
        assert.equal(seen[0].headers.authorization, 'Bearer key')
        assert.equal(seen[0].headers.cookie, undefined)
      }
    }
  })

  it('lets nothing through that only resembles those addresses', async () => {
    const origin = 'https://table-alpha.example'
    seen.length = 0
    const [link, sessions] = FOUNDRY_DOORS
    const near = ['/api/foundry/links', '/api/foundry/received', '/api/foundry/code', '/api/settings', `${link}/`, `${sessions}?x=1`, `${sessions}/../../settings`,
      '/api/foundry/%73essions', `/${sessions}`, `http://localhost${sessions}`, sessions.toUpperCase()]
    for (const address of near) assert.equal((await request(address, { method: 'POST', headers: { origin } })).status, 401, address)
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await request(sessions, { method, headers: { origin } })).status, 401, method)
    assert.notEqual((await request(sessions, { method: 'POST', headers: { origin, host: 'rebound.example' } })).status, 200)
    assert.equal(seen.length, 0)
  })

  it('asks again by itself, once, when Foundry opens the Tomes window', async () => {
    seen.length = 0
    const first = await request(FROM_FOUNDRY_PAGE)
    assert.equal(first.status, 200)
    assert.match(first.body, /http-equiv="refresh" content="0;url=\/from-foundry\?again"/)
    assert.equal(seen.length, 0)
    assert.equal((await request(`${FROM_FOUNDRY_PAGE}?again`)).status, 401)
    assert.equal((await request(FROM_FOUNDRY_PAGE, { method: 'POST' })).status, 401)
    assert.equal((await request(`${FROM_FOUNDRY_PAGE}?again`, { headers: { cookie } })).status, 200)
  })

  it('refuses a request with no sign-in, naming the launcher on every system', async () => {
    const res = await request('/', { headers: { accept: 'text/html' } })
    assert.equal(res.status, 401)
    assert.match(res.body, /Start-Tomes\.bat/)
    assert.match(res.body, /Start Tomes\.command/)
    assert.match(res.body, /tomes\.sh start/)
  })

  it('answers the folder picker itself, explaining how to switch a mounted vault without asking the app', async () => {
    const vault = mkdtempSync(path.join(os.tmpdir(), 'tomes-gate-vault-'))
    try {
      opts.vaultDir = vault
      opts.inputLabel = 'D:/Campaign/Notes'
      seen.length = 0
      const headers = { cookie, origin: `http://localhost:${opts.publicPort}` }
      const empty = JSON.parse((await request(PICK_FOLDER_PATH, { method: 'POST', headers })).body)
      assert.equal(empty.ok, false)
      assert.equal(empty.reason, 'unavailable')
      assert.match(empty.detail, /with no copy, press Cancel and run Choose-Obsidian-Vault/)
      assert.doesNotMatch(empty.detail, /is reading/)
      writeFileSync(path.join(vault, 'Note.md'), '# A note\n')
      const mounted = JSON.parse((await request(PICK_FOLDER_PATH, { method: 'POST', headers })).body)
      assert.equal(mounted.ok, false)
      assert.equal(mounted.reason, 'unavailable')
      assert.match(mounted.detail, /D:\/Campaign\/Notes/)
      assert.match(mounted.detail, /Choose-Obsidian-Vault\.bat/)
      assert.match(mounted.detail, /Choose Obsidian Vault\.command/)
      assert.match(mounted.detail, /\.\/tomes\.sh choose-vault/)
      assert.equal(seen.length, 0)
    } finally {
      delete opts.vaultDir
      delete opts.inputLabel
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
      assert.equal(check.updateGuide.latestVersion, 'v10.0.0')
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
    const typed = await request(INPUT_FOLDER_PATH, { method: 'PUT', headers, body: JSON.stringify({ path: 'D:\\Obsidian' }) })
    assert.equal(typed.status, 400)
    assert.match(JSON.parse(typed.body).error, /pick your Input folder in your browser/)
    assert.equal(seen.length, 0)

    const sent = JSON.stringify({ path: '/tomes/obsidian-vault' })
    const mounted = await request(INPUT_FOLDER_PATH, { method: 'PUT', headers, body: sent })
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

  it('answers the Output folder picker itself with reason unavailable, without reaching the app', async () => {
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}` }
    seen.length = 0
    const res = await request(LORE_PICK_PATH, { method: 'POST', headers })
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: 'unavailable', detail: loreLocationHint() })
    assert.equal(seen.length, 0)
  })

  it('refuses an oversized Input folder settings request without reaching the app', async () => {
    seen.length = 0
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    const res = await request(INPUT_FOLDER_PATH, { method: 'PUT', headers, body: 'x'.repeat(70 * 1024) })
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
    const typed = await request('/api/Input-Folder/', { method: 'PUT', headers, body: JSON.stringify({ path: 'D:\\Obsidian' }) })
    assert.equal(typed.status, 400)
    const status = await request('/API/updater/status/', { headers: { cookie } })
    assert.equal(JSON.parse(status.body).blockedReason, DOCKER_UPDATE_HINT)
    assert.equal(seen.length, 0)
  })

  it('outlives a client that leaves mid-body and a malformed request target', async () => {
    await new Promise((resolve) => {
      const sock = net.connect(opts.publicPort, '127.0.0.1', () => {
        sock.write(
          `PUT ${INPUT_FOLDER_PATH} HTTP/1.1\r\nHost: localhost:${opts.publicPort}\r\nCookie: ${cookie}\r\n` +
          'Content-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"path":',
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

  it('answers a malformed request with the refusal page for HTML and JSON error for API callers', async () => {
    const html = await request('http://[', { headers: { accept: 'text/html' } })
    assert.equal(html.status, 400)
    assert.match(html.headers['content-type'], /^text\/html\b/)
    assert.equal(html.headers['cache-control'], 'no-store')
    assert.match(html.body, /^<!doctype html>/i)
    assert.match(html.body, /<body style=/)
    assert.match(html.body, /<h1>.*<\/h1>/)
    assert.match(html.body, /Bad request\./)

    const json = await request('http://[', { headers: { accept: 'application/json' } })
    assert.equal(json.status, 400)
    assert.match(json.headers['content-type'], /^application\/json\b/)
    assert.equal(json.headers['cache-control'], 'no-store')
    assert.deepEqual(JSON.parse(json.body), { error: 'Bad request.' })
  })

  it('answers the local-model launch route without reaching the app', async () => {
    seen.length = 0
    const headers = { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' }
    const res = await request('/api/local/launch', { method: 'POST', headers, body: '{"provider":"ollama"}' })
    assert.equal(JSON.parse(res.body).spawned, false)
    assert.equal(seen.length, 0)
  })

  it('answers the whisper.cpp status route itself without reaching the app', async () => {
    seen.length = 0
    const unauth = await request('/api/whisper-cpp/status')
    assert.equal(unauth.status, 401)
    const res = await request('/api/whisper-cpp/status', { headers: { cookie } })
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), {
      unavailable: true,
      configured: false,
      binaryPath: null,
      modelPath: null,
      binaryOk: false,
      version: null,
      modelOk: false,
      modelSizeMb: null,
      backends: null,
      summary: WHISPER_CPP_HINT,
    })
    const head = await request('/api/whisper-cpp/status', { method: 'HEAD', headers: { cookie } })
    assert.equal(head.status, 200)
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

  it('passes an address on as it was asked, never as another one', async () => {
    const own = { cookie, origin: `http://localhost:${opts.publicPort}` }
    for (const asked of ['/.//api/updater/apply', '/a/..//api/updater/apply']) {
      await request(asked, { method: 'POST', headers: own })
      assert.equal(seen.at(-1).url, '//api/updater/apply')
    }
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

  it('names the public port in the wrong-host refusal page and JSON error', async () => {
    const expected = `http://localhost:${opts.publicPort}.`
    const html = await request('/', { headers: { host: 'localhost', accept: 'text/html' } })
    assert.equal(html.status, 421)
    assert.match(html.body, new RegExp(`Use http://localhost:${opts.publicPort}\\.`))
    const json = await request('/api/thing', {
      headers: { host: `evil.example:${opts.publicPort}`, accept: 'application/json', cookie },
    })
    assert.equal(json.status, 421)
    assert.equal(JSON.parse(json.body).error, `This address is not one Tusk's Tomes answers on. Use ${expected}`)
  })

  it('serves refusal and starting HTML pages through one shared shell with specific titles', async () => {
    const signedOut = await request('/', { headers: { accept: 'text/html' } })
    const wrongHost = await request('/', { headers: { host: 'localhost', accept: 'text/html' } })
    const crossSite = await request('/api/thing', {
      method: 'POST',
      headers: { cookie, origin: 'http://evil.example', accept: 'text/html' },
      body: '{}',
    })

    const closed = net.createServer()
    closed.listen(0, '127.0.0.1')
    await once(closed, 'listening')
    const closedPort = closed.address().port
    closed.close()
    await once(closed, 'close')

    const originalAppPort = opts.appPort
    opts.appPort = closedPort
    let startingRes
    try {
      startingRes = await request('/', { headers: { cookie, accept: 'text/html' } })
    } finally {
      opts.appPort = originalAppPort
    }

    const pages = [
      [signedOut, 401, 'Sign in once'],
      [wrongHost, 421, 'Wrong address'],
      [crossSite, 403, 'Request refused'],
      [startingRes, 503, 'Starting up'],
    ]

    const bodyStyles = new Set()
    for (const [res, status, label] of pages) {
      assert.equal(res.status, status, label)
      assert.match(res.body, /<html lang="en">/, label)
      assert.match(res.body, /<meta name="viewport" content="width=device-width,initial-scale=1">/, label)
      assert.match(res.body, new RegExp(`<title>${label} — Tusk's Tomes</title>`), label)
      assert.match(res.body, new RegExp(`<h1>${label}</h1>`), label)
      const styleMatch = res.body.match(/<body style="([^"]+)">/)
      assert.ok(styleMatch, `${label} body style`)
      assert.match(styleMatch[1], /line-height:1\.5/, label)
      assert.match(styleMatch[1], /padding:/, label)
      bodyStyles.add(styleMatch[1])
    }
    assert.equal(bodyStyles.size, 1, 'refusal and starting pages share the exact same body style')
    assert.match(startingRes.body, /<meta http-equiv="refresh" content="2">/)
    assert.equal(startingRes.headers['retry-after'], '2')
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

  it('checks the Input folder path in a body that starts with a byte-order mark', async () => {
    seen.length = 0
    const res = await request(INPUT_FOLDER_PATH, {
      method: 'PUT',
      headers: { cookie, origin: `http://localhost:${opts.publicPort}`, 'content-type': 'application/json' },
      body: `\uFEFF${JSON.stringify({ path: 'D:\\Notes\\Vault' })}`,
    })
    assert.equal(res.status, 400)
    assert.match(JSON.parse(res.body).error, /pick your Input folder in your browser/)
    assert.deepEqual(seen, [])
  })

  it('does not pass on Input folder settings it cannot read as the app would', async () => {
    seen.length = 0
    const origin = `http://localhost:${opts.publicPort}`
    for (const extra of [{ 'content-encoding': 'gzip' }, { 'content-type': 'application/json; charset=utf-16' }]) {
      const res = await request(INPUT_FOLDER_PATH, {
        method: 'PUT',
        headers: { cookie, origin, 'content-type': 'application/json', ...extra },
        body: JSON.stringify({ path: 'D:\\Notes\\Vault' }),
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

  it('reports not healthy while Tomes is still starting', async () => {
    appIsReady = false
    try {
      const res = await request('/__gate/health')
      assert.equal(res.status, 503)
      assert.deepEqual(JSON.parse(res.body), { ok: false })
    } finally {
      appIsReady = true
    }
  })
})

describe('publicLogLine', () => {
  const shown = (line) => publicLogLine(line, 5173, 5180, 'the ready block')
  it('gives no address to open while Tomes is still starting', () => {
    assert.equal(shown("  Tusk's Tomes — http://127.0.0.1:5173 (starting…)"), null)
  })
  it("has the ready block in place of the app's own ready line", () => {
    assert.equal(shown('  READY in 0.31s — http://127.0.0.1:5173'), 'the ready block')
  })
  it('shows the published address anywhere else, and leaves other lines alone', () => {
    assert.equal(shown('see http://127.0.0.1:5173/x'), 'see http://localhost:5180/x')
    assert.equal(shown('  [2/3] +0.20s loading add-ons'), '  [2/3] +0.20s loading add-ons')
    assert.equal(shown('see http://127.0.0.1:11434'), 'see http://127.0.0.1:11434')
  })
})

describe('scriptPaths', () => {
  it('names the scripts of the system the folder is on', () => {
    assert.equal(scriptPaths('/srv/my tomes/docker').start, 'bash "/srv/my tomes/docker/tomes.sh" start')
    assert.equal(scriptPaths('\\\\nas\\share\\docker').start, '\\\\nas\\share\\docker\\Start-Tomes.bat')
  })
  it('is null with no folder, and lets no control character into the log', () => {
    assert.equal(scriptPaths(''), null)
    assert.equal(scriptPaths('D:\\a\u001b[31m\nb').start, 'D:\\a[31mb\\Start-Tomes.bat')
  })
})

describe('readyBlock', () => {
  const linesOf = (block) => block.split('\n').map((l) => l.trim())
  const LINK = `http://localhost:5999/?tomes_token=${TOKEN}`

  it('leads with the sign-in link on the first start, and with the address after that', () => {
    const first = linesOf(readyBlock(5999, { token: TOKEN, first: true }))
    assert.ok(first.includes("WELCOME TO TUSK'S TOMES. One step left:"))
    assert.ok(first.indexOf(LINK) > first.indexOf('First time in this browser? Click this link:'))
    assert.ok(first.indexOf(LINK) < first.indexOf('http://localhost:5999'))
    const later = linesOf(readyBlock(5999, { token: TOKEN }))
    assert.ok(later.includes("Tusk's Tomes is ready. Open:"))
    assert.ok(later.indexOf('http://localhost:5999') < later.indexOf(LINK), 'a new browser still finds its link')
  })
  it('colours headings only, so nothing can end up inside a link', () => {
    for (const first of [true, false]) {
      const coloured = readyBlock(5999, { token: TOKEN, first, colour: true })
      assert.match(coloured, /\x1b\[/)
      assert.ok(linesOf(coloured).includes(LINK) && linesOf(coloured).includes('http://localhost:5999'))
      assert.equal(coloured.replace(/\x1b\[[\d;]*m/g, ''), readyBlock(5999, { token: TOKEN, first }), 'the same words without it')
    }
  })
  it('has a key only the Support launcher has to remove, and none where the log may not show it', () => {
    assert.equal(readyBlock(5999, { token: TOKEN }).replace(/(tomes_token=)[A-Za-z0-9_-]+/, '$1<removed>').includes(TOKEN), false)
    assert.match(readyBlock(5180), /First time in this browser\? Run the start launcher\./)
    assert.doesNotMatch(readyBlock(5180), /tomes_token/)
  })
  it('gives both scripts by their full path when the launcher handed its folder over', () => {
    const windows = 'D:\\My Games\\Tomes\\docker'
    for (const first of [true, false]) {
      const lines = linesOf(readyBlock(5999, { token: TOKEN, first, kitDir: `${windows}\\` }))
      assert.ok(lines.includes(`${windows}\\Start-Tomes.bat`), 'alone on its line, ready to copy')
      assert.ok(lines.includes(`${windows}\\Choose-Obsidian-Vault.bat`))
    }
    assert.match(readyBlock(5999, { first: true, kitDir: windows }), /Next time, press Start in Docker Desktop/)
    assert.match(readyBlock(5999, { first: true }), /run Choose-Obsidian-Vault\. It is with\n {2}Start-Tomes, in the docker folder of your Tomes download/)
  })
  it('the sign-in page, which anyone on the computer can open, names no folder', () => {
    assert.doesNotMatch(signInHint() + signInSteps(), /[A-Z]:\\/)
  })
  it('the sign-in page says where the link is', () => {
    assert.match(signInHint(), /open this container's Logs and click the link under "First time in this browser\?" \(near the end\)\. Or run/)
    const page = signInSteps()
    assert.ok(page.indexOf('Docker Desktop') < page.indexOf('Start-Tomes.bat'), 'the Docker Desktop way comes first')
    assert.match(page, /<b>Logs<\/b>[\s\S]*<b>First time in this browser\?<\/b>/)
  })
})

describe('where this install keeps its work', () => {
  const dirs = []
  const dir = () => dirs[dirs.push(mkdtempSync(path.join(os.tmpdir(), 'gate-kept-'))) - 1]
  after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

  it('a new install is what it was started as, and stays that', () => {
    for (const inside of [true, false]) {
      const home = dir()
      assert.equal(keptBefore(home, inside, true), null)
      assert.equal(keptBefore(home, inside, false), null)
      assert.equal(keptBefore(home, !inside, false), inside ? 'inside' : 'folder', 'started the other way round')
      assert.equal(keptBefore(home, inside, false), null, 'asking changed nothing')
    }
  })
  it('an install from before this was written down kept its work in a folder', () => {
    const home = dir()
    assert.equal(keptBefore(home, true, false), 'folder')
    assert.equal(keptBefore(home, false, false), null)
  })
  it('an install whose sign-in link was cancelled is not taken for a new one', async () => {
    const home = dir()
    mkdirSync(path.join(home, '.tomes-gate'))
    const gate = spawn(process.execPath, [fileURLToPath(new URL('./gate.mjs', import.meta.url))], {
      env: { ...process.env, HOME: home, TMPDIR: home, GATE_TOKEN_FILE: undefined, GATE_PORT: '0', GATE_LISTEN: '127.0.0.1', FORWARD_PORTS: '', GATE_KEPT_INSIDE: '1', APP_DIR: home, APP_ENTRY: 'none.js' },
    })
    let said = ''
    try {
      await new Promise((resolve) => {
        gate.stdout.on('data', (chunk) => { said += chunk; if (/\n  To see this/.test(said)) resolve() })
        gate.on('exit', resolve)
      })
      assert.match(said, /Your work is in a folder on your computer/)
    } finally {
      gate.kill('SIGKILL')
    }
  })
  it('checks only the folders that are there', () => {
    assert.ok(writableDirs({}).includes('/tomes/tusks-vault'))
    assert.ok(!writableDirs({}).includes('/tomes/copy'))
    const inside = { GATE_KEPT_INSIDE: '1', TUSKS_BACKUP_DIR: '' }
    assert.ok(!writableDirs(inside).some((d) => d === '/tomes/copy' || d === '/tomes/tusks-vault'))
    assert.ok(writableDirs({ ...inside, TUSKS_BACKUP_DIR: '/tomes/copy' }).includes('/tomes/copy'))
  })
  it('sends nobody to a folder launcher when everything is inside Docker', () => {
    assert.match(loreLocationHint('', true), /Settings, Storage and backup/)
    assert.doesNotMatch(loreLocationHint('', true), /Choose-Output-Folder/)
  })

  it('asks instead of showing an empty Library, and starts only on the owner\'s word', async () => {
    let kept = 0
    const opts = { token: TOKEN, publicPort: 0, appHost: '127.0.0.1', appPort: 1, kept: 'folder', keep() { kept++; opts.kept = null } }
    const server = createGateServer(opts)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    opts.publicPort = server.address().port
    const at = `http://127.0.0.1:${opts.publicPort}`
    const cookie = `${cookieName(opts.publicPort)}=${TOKEN}`
    const ask = (init = {}, where = '/') => fetch(at + where, { redirect: 'manual', ...init })
    try {
      assert.equal((await ask({}, '/__gate/health')).status, 200, 'the launchers and Docker see it as up')
      assert.equal((await ask({ method: 'POST' }, KEEP_PATH)).status, 401, 'not without signing in')
      const shown = await ask({ headers: { cookie, accept: 'text/html' } })
      assert.match(shown.headers.get('content-security-policy'), /^frame-ancestors 'none'; script-src 'sha256-[^' ]+'$/)
      const page = await shown.text()
      assert.match(page, /Your work is in a folder on your computer/)
      assert.match(page, /Start-Tomes\.bat/)
      assert.ok(page.indexOf('the way you did before') < page.indexOf('<button'), 'the way back comes first')
      assert.equal((await ask({ headers: { cookie } }, '/api/health')).status, 503)
      assert.equal((await ask({ method: 'POST', headers: { cookie, origin: 'http://evil.example' } }, KEEP_PATH)).status, 403)
      assert.equal((await ask({ headers: { cookie } }, KEEP_PATH)).status, 503, 'a link cannot press the button')
      assert.equal(kept, 0)
      assert.equal((await ask({ method: 'POST', headers: { cookie, origin: at } }, KEEP_PATH)).status, 303)
      assert.equal(kept, 1)
    } finally {
      server.close()
    }
  })
  describe('the one line, for an install that has folders', () => {
    // As the app's own shared/lib/startLine answers; engineering/tests/start-line.test.ts
    // puts the real one behind this page.
    const lines = {
      cleanFolder: (typed) => typed.trim().replace(/^"(.*)"$/, '$1'),
      folderProblem: (folder, windows) => ((windows ? /^[A-Z]:/.test(folder) : folder.startsWith('/')) ? null : 'full address, please'),
      startLineWith: (line, folders, more) => JSON.stringify({ line, ...folders, ...more }),
    }
    const start = { startLine: 'the line' }
    const make = (typed, windows = false) => lineWithFolders(new URLSearchParams(typed), { start, publicPort: 5180, lines, windows })
    it('takes the data folder as Windows copies it', () => {
      const { line } = make({ data: '"D:\\My Tomes\\docker\\data\\"' }, true)
      assert.deepEqual(JSON.parse(line), { line: 'the line', copyFolder: '', notesFolder: '', outputFolder: 'D:\\My Tomes\\docker\\data\\Tusks-Lore', savedFolder: 'D:\\My Tomes\\docker\\data\\Sessions', windows: true, port: '5180' })
    })
    it('takes another Output folder and the notes as they are, and says what is wrong', () => {
      const { line } = make({ data: '/t/data', output: '/lore', notes: '/notes' })
      assert.deepEqual([JSON.parse(line).outputFolder, JSON.parse(line).notesFolder], ['/lore', '/notes'])
      assert.match(make({ data: '' }).problem, /data folder first/)
      assert.match(make({ data: 'D:\\x', notes: 'notes' }, true).problem, /full address/)
      assert.equal(JSON.parse(make({ data: 'D:\\x', notes: 'G:\\' }, true).line).notesFolder, 'G:\\')
    })
    it('quotes for the computer it is on, whatever is typed', () => {
      assert.match(make({ data: '/a', output: "/a'; more; '" }, true).problem, /full address/)
      assert.match(make({ data: 'D:\\x' }).problem, /full address/)
    })
    it('asks on the page, shows the line, and prints nothing typed as mark-up', async () => {
      const opts = { token: TOKEN, publicPort: 0, appHost: '127.0.0.1', appPort: 1, kept: 'folder', byLine: true, start, lines, keep() {} }
      const server = createGateServer(opts)
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      opts.publicPort = server.address().port
      const at = `http://localhost:${opts.publicPort}`
      const headers = { cookie: `${cookieName(opts.publicPort)}=${TOKEN}`, accept: 'text/html' }
      const page = async (query = '') => (await fetch(`${at}/${query}`, { headers })).text()
      const send = (typed, origin = at) => fetch(`${at}${FOLDERS_PATH}`, { method: 'POST', headers: { ...headers, origin }, body: new URLSearchParams(typed) })
      try {
        assert.match(await page(), /Where is your folder\?/)
        assert.doesNotMatch(await page(), /Your line/)
        assert.match(await (await send({ data: '/t/data' })).text(), /Your line is ready[^]*\/t\/data\/Tusks-Lore[^]*Copy the line[^]*names no notes folder/)
        const sly = await (await send({ data: '/a"><script>x</script>' })).text()
        assert.ok(!sly.includes('<script>x') && !sly.includes('a">'))
        // A link fills in nothing, and another page can't send the form.
        const linked = await page('?data=/t/data')
        assert.ok(!linked.includes('/t/data') && !linked.includes('Your line'))
        assert.equal((await send({ data: '/t/data' }, 'http://localhost:1')).status, 403)
      } finally {
        server.close()
      }
    })
    it('stops at a folder Tomes never saved into, once there is an install to lose', () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'gate-folder-'))
      const used = { byLine: true, inside: false, newInstall: false }
      assert.equal(folderIsNew(dir, used), true)
      assert.equal(folderIsNew(dir, { ...used, newInstall: true }), false)
      assert.equal(folderIsNew(dir, { ...used, byLine: false }), false)
      writeFileSync(path.join(dir, 'tusks-lore.json'), '{}')
      assert.equal(folderIsNew(dir, used), false)
      rmSync(dir, { recursive: true })
    })
    it('gives a launcher install its own line, where the line can do the same', () => {
      const empty = mkdtempSync(path.join(os.tmpdir(), 'gate-notes-'))
      const env = { TUSKS_KIT_DIR_LABEL: 'D:\\t\\docker', TUSKS_LORE_DIR_LABEL: 'D:\\lore', TUSKS_INPUT_DIR_LABEL: 'D:\\notes', TUSKS_DIAGNOSE_DIR_LABEL: 'D:\\t\\docker\\data\\diagnose' }
      const from = (more = {}, vaultDir = empty, hasCard = false) => startFrom({ ...env, ...more }, { vaultDir, hasCard })
      assert.deepEqual(from(), { startLine: startLine(), byLine: false, copyFolder: '', notesFolder: '', outputFolder: 'D:\\lore', savedFolder: 'D:\\t\\docker\\data\\Sessions' })
      assert.equal(from({}, empty, true).startLine, startLine(':gpu'))
      writeFileSync(path.join(empty, 'note.md'), 'x')
      assert.equal(from().notesFolder, 'D:\\notes')
      assert.equal(from({ GATE_LISTEN: '127.0.0.1' }), null, 'Linux without Docker Desktop')
      assert.equal(from({ TUSKS_KIT_DIR_LABEL: '' }), null, 'no full addresses to name')
      const line = from({ TUSKS_START_LINE: 'mine', GATE_KEPT_INSIDE: '1', TUSKS_BACKUP_DIR_LABEL: 'D:\\copy' })
      assert.deepEqual([line.startLine, line.byLine, line.copyFolder, line.outputFolder, line.savedFolder], ['mine', true, 'D:\\copy', '', ''])
      rmSync(empty, { recursive: true })
    })
    it('sends nobody who pasted it to a launcher', () => {
      for (const said of [inputFolderPathHint(VAULT_DIR, '', true), pickFolderAnswer('/none', '', '', true).detail, loreLocationHint('D:\\x', false, true), readyBlock(5180, { byLine: true, token: TOKEN }), keptElsewhere('folder', true).goOn])
        assert.doesNotMatch(said, /\.bat|\.command|tomes\.sh|launcher|Start-Tomes/)
    })
  })
  it('says the same in the log, with the link that opens it', () => {
    const block = readyBlock(5999, { token: TOKEN, asking: keptElsewhere('inside') })
    assert.match(block, /Your work is inside Docker\./)
    assert.ok(block.includes(`http://localhost:5999/?tomes_token=${TOKEN}`))
    assert.doesNotMatch(block, /is ready/)
  })
})

describe('the Docker update check', () => {
  const pkg = (version) => async () => new Response(JSON.stringify({ name: 'tusks-tomes', version }))
  it('links the update page from the status, without checking', () => {
    const status = dockerUpdaterStatus('2.9.1')
    assert.deepEqual(status.updateGuide, { url: DOCKER_UPDATE_GUIDE })
    assert.match(DOCKER_UPDATE_GUIDE, /^https:\/\/kochitusker\.github\.io\/Tusks-Tomes\/.*#updating$/)
  })
  it('says an update is available when the released version is newer, using one version format', async () => {
    const latest = await latestReleasedVersion(pkg('2.10.0'))
    const check = dockerUpdaterStatus('2.9.1', { check: true, latest })
    assert.equal(check.fetchOk, true)
    assert.equal(check.head.shortSha, 'v2.9.1')
    assert.deepEqual(check.updateGuide, { url: DOCKER_UPDATE_GUIDE, latestVersion: 'v2.10.0', available: true })
    assert.equal(dockerUpdaterStatus('v2.9.1', { check: true, latest }).head.shortSha, 'v2.9.1')
  })
  it('treats a missing or unparseable installed version as unknown instead of claiming an update is available', async () => {
    const latest = await latestReleasedVersion(pkg('2.10.0'))
    for (const missing of [null, undefined, '', 'unknown']) {
      const check = dockerUpdaterStatus(missing, { check: true, latest })
      assert.equal(check.fetchOk, false, String(missing))
      assert.match(check.fetchError, /unknown/i, String(missing))
      assert.match(check.fetchError, /v2\.10\.0/, String(missing))
      assert.deepEqual(check.updateGuide, { url: DOCKER_UPDATE_GUIDE }, String(missing))
      assert.equal(check.updateGuide.available, undefined, String(missing))
    }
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

describe('the mounted Input folder the app is told about', () => {
  it('is the folder the pick route answers with, named in the image for the app', () => {
    // The app moves a saved Input folder that was a gone browser copy to this
    // folder (TUSKS_INPUT_DIR); it must be the one Change… picks.
    const dockerfile = readFileSync(new URL('../image/Dockerfile', import.meta.url), 'utf8')
    assert.match(dockerfile, new RegExp(`^ENV TUSKS_INPUT_DIR=${VAULT_DIR}$`, 'm'))
  })
})

describe('the speech library in the image', () => {
  it('has its usage reporting off for anything that loads it, not only transcription', () => {
    const dockerfile = readFileSync(new URL('../image/Dockerfile', import.meta.url), 'utf8')
    assert.match(dockerfile, /^\s+ORT_DISABLE_TELEMETRY=1 \\$/m)
  })
})
