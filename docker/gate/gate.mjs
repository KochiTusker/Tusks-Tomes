// The sign-in gate for Tusk's Tomes in a container, and its process supervisor.
//
// Tomes trusts a request when its TCP peer is the same machine. Behind a
// Docker port publish every request reaches the container from the bridge
// gateway, so that check cannot be made in here. The gate asks a different
// question instead (does the caller hold the token the launcher was given?)
// and forwards trusted requests to Tomes over the container's own loopback,
// where every one of Tomes' own checks applies unchanged. Nothing under src/,
// server/ or shared/ knows the gate exists.
//
// What it guards against, and what it does not:
// - A request reaching the published port from another machine, should the
//   loopback-only publish in compose.yaml ever be widened: it lacks the token.
// - DNS rebinding: the Host header must name this machine on the public port.
// - Cross-site requests: the cookie is SameSite=Strict, and a state-changing
//   request must carry this origin or none.
// - It does not separate local processes from one another. A cookie is scoped
//   to a host, not a port, so the browser also sends this one to other
//   localhost services. That is no wider than native Tomes, which trusts every
//   process on the machine.
//
// The gate also starts Tomes as its child and exits when Tomes does, so
// Docker's restart policy covers both. And it forwards the local-model ports
// (Ollama, LM Studio, llama.cpp, Unsloth) from the container's loopback to the
// host, where those runners live, so Tomes' built-in localhost addresses work.

import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** The sign-in cookie is named after the port the browser uses. A browser
 *  keeps one set of cookies for `localhost` whatever the port, so two copies
 *  of Tomes on one computer would otherwise replace each other's sign-in. */
export const COOKIE_PREFIX = 'tomes_gate'
export function cookieName(publicPort) {
  return `${COOKIE_PREFIX}_${publicPort}`
}
export const TOKEN_PARAM = 'tomes_token'
/** Tomes' "Browse…" button for an Obsidian vault, and where the vault the
 *  user chose is mounted (compose.yaml, TOMES_OBSIDIAN_VAULT). */
export const PICK_FOLDER_PATH = '/api/obsidian/pick-folder'
export const VAULT_DIR = '/tomes/obsidian-vault'
/** Where Tomes keeps a vault the browser read for it, for one run
 *  (server/features/lore/services/browserCopy.ts). Inside the container, so
 *  the vault setting may name it as well as the mounted vault. */
export const BROWSER_COPY_DIR = '/tmp/tusks-tomes-browser-copy'
/** Tomes' in-app updater (Settings → Maintenance → Updates) pulls a git
 *  checkout, which the Docker version is not; the gate answers it instead. */
export const UPDATER_APPLY_PATH = '/api/updater/apply'
/** The one page that says how to update the Docker version. The steps live
 *  only there, so changing them never needs a new image. */
export const DOCKER_UPDATE_GUIDE = 'https://kochitusker.github.io/Tusks-Tomes/docs/getting-started/docker/#updating'
export const DOCKER_UPDATE_HINT =
  'This is the Docker version of Tusk\'s Tomes, so it updates outside the app. ' +
  'Check shows whether a newer version is out; How to update has the steps.'
/** Where Check reads the newest released version: package.json on the public
 *  repository's main branch, which moves only when a release is published. */
const LATEST_PACKAGE_URL = 'https://raw.githubusercontent.com/KochiTusker/Tusks-Tomes/main/package.json'
const VERSION = /^\d+\.\d+\.\d+$/

/** The newest released version, read when someone presses Check (never in
 *  the background): `{ version }`, or `{ error }` when it cannot be read. */
export async function latestReleasedVersion(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(LATEST_PACKAGE_URL, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { error: `GitHub answered ${res.status}` }
    const version = String((await res.json())?.version ?? '')
    return VERSION.test(version) ? { version } : { error: 'no version in the answer' }
  } catch {
    return { error: 'could not reach GitHub' }
  }
}

/** True when `a` is a newer x.y.z version than `b`. */
function newerVersion(a, b) {
  const pa = a.split('.').map(Number)
  const pb = String(b ?? '0.0.0').split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
  return false
}
/** The app's route for starting Ollama, LM Studio or Unsloth Studio. No
 *  screen calls it today (its button was removed), but it remains. Inside
 *  the container a launch finds no such program while the shell that runs
 *  it starts fine, so the app would report "Launching…" for nothing. */
export const LOCAL_LAUNCH_PATH = '/api/local/launch'
export const LOCAL_LAUNCH_HINT =
  'The Docker version cannot start programs on your computer. Start Ollama, LM Studio or ' +
  'Unsloth Studio yourself (open the app, or run "ollama serve"), then press Detect again: ' +
  'Tomes finds it at its usual address.'
/** whisper.cpp is a program built for the computer; it cannot run in here.
 *  Transcription falls back to faster-whisper without it. */
export const WHISPER_CPP_CONFIG_PATH = '/api/whisper-cpp/config'
export const WHISPER_CPP_HINT =
  'whisper.cpp is not available in the Docker version: a program built for your computer ' +
  'cannot run inside it. Transcription uses faster-whisper instead, on an NVIDIA card or the ' +
  'processor, with nothing to set up.'
/** Graphify is not in the image, so the app keeps its "Build graphify map"
 *  button disabled, as on any install without it. A direct call would be
 *  told to `pip install` it, which nothing in here can do. */
export const GRAPHIFY_BUILD_PATH = '/api/obsidian/graphify-build'
export const GRAPHIFY_HINT =
  'Graphify is not part of the Docker version of Tusk\'s Tomes, and nothing can be installed into it. ' +
  'Chronicles do not need a Graphify map: Tomes grounds names from your vault with its own index. ' +
  'To build a map anyway, run Graphify on your computer, on the same vault folder.'
/** Whisper is part of the image, which the container cannot change: the
 *  app's uninstall would fail on a read-only folder and say only that. */
const WHISPER_UNINSTALL_PATHS = ['/api/addons/audio-addon', '/api/whisper']
export const WHISPER_BUILT_IN_HINT =
  'Whisper is built into the Docker version of Tusk\'s Tomes, so it cannot be uninstalled. ' +
  'Nothing was changed and transcription still works.'
/** The hidden switch to another release channel changes a git remote. The
 *  Updates card never shows it here; a direct call gets the same answer. */
const RELEASE_CHANNEL_PATHS = ['/api/settings/dev-auth', '/api/settings/dev-auth/lock']
export const RELEASE_CHANNEL_HINT =
  'The Docker version of Tusk\'s Tomes has one release channel. It updates with its Update launcher.'
/** Settings → Obsidian vault. Tomes can read only the vault mounted at
 *  VAULT_DIR, so a path typed as it is on the computer is answered here. */
export const OBSIDIAN_CONFIG_PATH = '/api/obsidian/config'
export const SETTINGS_BODY_LIMIT = 64 * 1024
export function obsidianPathHint(vaultDir) {
  return `In the Docker version Tomes sees your Obsidian vault at ${vaultDir}, not at its address on ` +
    'your computer. Choose the vault with the Choose Obsidian Vault launcher ' +
    '(Choose-Obsidian-Vault.bat, Choose Obsidian Vault.command or ./tomes.sh choose-vault), ' +
    'then press Browse… here.'
}
/** Settings → Tusk's Lore. Tomes can write only the lore folder mounted at
 *  LORE_DIR (compose.yaml, TOMES_LORE_DIR), so the folder is chosen in
 *  `.env`; Browse… and a path typed as it is on the computer are answered
 *  here. Forgetting a chosen folder still goes to the app, which then falls
 *  back to the mounted one. */
export const LORE_DIR = '/tomes/Tusks-Lore'
export const LORE_PICK_PATH = '/api/lore/location/pick'
export const LORE_PREVIEW_PATH = '/api/lore/location/preview'
export const LORE_LOCATION_PATH = '/api/lore/location'
export const LORE_LOCATION_HINT =
  `In the Docker version Tomes keeps Tusk's Lore in the folder mounted at ${LORE_DIR}. ` +
  'To use another folder on your computer, set TOMES_LORE_DIR in the .env file beside the launchers ' +
  'to that folder, then start Tomes again with its start launcher.'
const START_LAUNCHERS = [['Start-Tomes.bat', 'on Windows'], ['Start Tomes.command', 'on a Mac'], ['./tomes.sh start', 'on Linux']]
/** How to sign in. `name` marks up each launcher's name: bold on a page,
 *  nothing in a JSON answer, which the app prints as it is. */
export function signInHint(name = (launcher) => launcher) {
  const launchers = START_LAUNCHERS.map(([launcher, where]) => `${name(launcher)} ${where}`).join(', ')
  return (
    `Open Tusk's Tomes with its start launcher: ${launchers}. It signs this browser in. ` +
    "Started it from Docker Desktop? Open the sign-in link in this container's Logs once instead."
  )
}

/** The container-log line that signs a browser in, for a Tomes started from
 *  Docker Desktop rather than a launcher. Reading a container's log takes
 *  the same access to Docker as reading the key off its volume, so the log
 *  is shown the key only where it is asked for (GATE_LOG_SIGNIN_LINK=1, set
 *  by the compose file on the user's own computer, never by the image).
 *  The Support launcher removes `tomes_token=` values from what it collects. */
export function signInLinkLine(publicPort, token) {
  return `[gate] Sign in once from Docker Desktop: open http://localhost:${publicPort}/?tomes_token=${token}`
}
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

// ---------------------------------------------------------------------------
// Pure helpers (exported for gate.test.mjs)
// ---------------------------------------------------------------------------

/** The Host values that name this machine on the port the browser uses. */
export function hostAllowed(hostHeader, publicPort) {
  if (!hostHeader) return false
  const h = hostHeader.toLowerCase()
  return h === `localhost:${publicPort}` || h === `127.0.0.1:${publicPort}` || h === `[::1]:${publicPort}`
}

/** A missing Origin is allowed (same-origin navigations and non-browser
 *  clients send none); a present one must be this machine on the public port. */
export function originAllowed(origin, publicPort) {
  if (origin === undefined) return true
  const o = String(origin).toLowerCase()
  return o === `http://localhost:${publicPort}` || o === `http://127.0.0.1:${publicPort}` || o === `http://[::1]:${publicPort}`
}

export function parseCookies(header) {
  const out = new Map()
  if (!header) return out
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const name = part.slice(0, eq).trim()
    if (name && !out.has(name)) out.set(name, part.slice(eq + 1).trim())
  }
  return out
}

/** A timing-safe comparison against the real token. Both sides are hashed
 *  first so the comparison runs over equal lengths whatever the candidate is. */
export function makeTokenCheck(token) {
  const expected = createHash('sha256').update(token).digest()
  return (candidate) => {
    if (typeof candidate !== 'string' || candidate.length === 0) return false
    const actual = createHash('sha256').update(candidate).digest()
    return timingSafeEqual(expected, actual)
  }
}

/**
 * Decide what to do with a request, given what it presents.
 *
 *   cookieToken  the value of the gate cookie, or null when there is none
 *   queryToken   the `?tomes_token=` value, or null when there is none
 *   method       the HTTP method, upper case
 *   isValid      (candidate) => boolean, a timing-safe check against the token
 *
 * Returns one of:
 *   'allow'     forward the request to Tomes
 *   'exchange'  set the cookie, then redirect to the same URL without the token
 *   'deny'      refuse it
 */
export function decideAccess({ cookieToken, queryToken, method }, isValid) {
  const pageLoad = method === 'GET' || method === 'HEAD'
  const signedIn = isValid(cookieToken)
  // A link token is honoured only on a page load, and never stays in the
  // address bar: a good one, or any one from a browser already signed in
  // (an old bookmark), is answered with a redirect to the clean address.
  if (queryToken !== null && pageLoad) {
    return signedIn || isValid(queryToken) ? 'exchange' : 'deny'
  }
  // Everything else, writes included, stands on the cookie alone.
  return signedIn ? 'allow' : 'deny'
}

/**
 * The answer to Tomes' folder-picker request. Tomes asks the server to open a
 * folder window, which cannot exist inside a container, so the gate answers
 * in the shape Tomes expects: the mounted vault when the user has chosen one
 * (anything is in it), otherwise how to choose one. Tomes shows `detail` in
 * its message and keeps the path field for typing.
 */
export function pickFolderAnswer(vaultDir = VAULT_DIR) {
  let entries = []
  try {
    entries = readdirSync(vaultDir).filter((name) => !name.startsWith('.tomes-write-test'))
  } catch {
    entries = []
  }
  if (entries.length > 0) return { ok: true, path: vaultDir }
  return {
    ok: false,
    reason: 'unavailable',
    detail:
      'Tomes in Docker has no folder window of its own, so your browser opens its own instead ' +
      '(or run the Choose Obsidian Vault launcher to keep the vault mounted)',
  }
}

/**
 * What the Updates card should show in the Docker version: the installed
 * version, and why there is nothing to pull here (the Update launcher
 * replaces the image instead). The card disables Update while
 * `blockedReason` is set; `installedViaGit` stays true so it does not label
 * the install a ZIP download, and `remoteName` is left out so the hidden
 * release-channel switch (a git remote change) never appears. A check
 * reports that nothing was fetched, so the card does not claim "Already up
 * to date" when it cannot know. `build` names the image (readBuildIdentity),
 * so what a user reads off the card is enough to run the same one.
 */
export function dockerUpdaterStatus(appVersion, { check = false, build = null, latest = null } = {}) {
  const status = {
    installedViaGit: true,
    branch: 'Docker version',
    clean: true,
    dirtyFiles: [],
    pendingCommits: [],
    aheadCommits: [],
    blockedReason: DOCKER_UPDATE_HINT,
    nodeModulesStale: false,
    devAuthRequired: false,
  }
  if (appVersion) {
    const subject = build ? `Tusk's Tomes in Docker, build ${build}` : 'Tusk\'s Tomes in Docker'
    status.head = { sha: `v${appVersion}`, shortSha: `v${appVersion}`, subject, author: '', date: '' }
  }
  status.updateGuide = { url: DOCKER_UPDATE_GUIDE }
  if (!check) return status
  if (!latest?.version) {
    return { ...status, fetchOk: false, fetchError: `Couldn't check for a newer version: ${latest?.error ?? 'could not reach GitHub'}` }
  }
  const updateGuide = { url: DOCKER_UPDATE_GUIDE, latestVersion: latest.version, available: newerVersion(latest.version, appVersion) }
  return { ...status, fetchOk: true, updateGuide }
}

/**
 * The answers the gate gives itself, for app features that would act on the
 * computer rather than the container. One row each:
 *
 *   paths    the routes, spelled as routeKey() returns them
 *   methods  the methods answered; HEAD is answered wherever GET is, because
 *            the app's router runs a GET handler for it
 *   answer   (opts) => { status, body }, the body in the shape that
 *            feature's screen already reads, so no app code changes
 *
 * Anything that matches no row goes to the app.
 */
export const DOCKER_ANSWERS = [
  {
    paths: [PICK_FOLDER_PATH],
    methods: ['POST'],
    answer: (opts) => ({ status: 200, body: pickFolderAnswer(opts.vaultDir ?? VAULT_DIR) }),
  },
  {
    paths: [LORE_PICK_PATH],
    methods: ['POST'],
    answer: () => ({ status: 200, body: { ok: false, reason: 'error', detail: LORE_LOCATION_HINT } }),
  },
  {
    paths: ['/api/updater/status'],
    methods: ['GET', 'POST'],
    answer: (opts) => ({ status: 200, body: dockerUpdaterStatus(opts.appVersion, { build: opts.build }) }),
  },
  {
    paths: ['/api/updater/check'],
    methods: ['GET', 'POST'],
    answer: async (opts) => ({
      status: 200,
      body: dockerUpdaterStatus(opts.appVersion, {
        check: true,
        build: opts.build,
        latest: await latestReleasedVersion(opts.fetchImpl),
      }),
    }),
  },
  {
    paths: [UPDATER_APPLY_PATH],
    methods: ['POST'],
    answer: () => ({ status: 412, body: { ok: false, error: DOCKER_UPDATE_HINT } }),
  },
  {
    paths: [LOCAL_LAUNCH_PATH],
    methods: ['POST'],
    answer: () => ({ status: 200, body: { ok: false, spawned: false, message: LOCAL_LAUNCH_HINT } }),
  },
  {
    paths: [WHISPER_CPP_CONFIG_PATH],
    methods: ['POST'],
    answer: () => ({ status: 400, body: { error: WHISPER_CPP_HINT } }),
  },
  {
    paths: [GRAPHIFY_BUILD_PATH],
    methods: ['POST'],
    answer: () => ({ status: 400, body: { error: GRAPHIFY_HINT } }),
  },
  {
    paths: WHISPER_UNINSTALL_PATHS,
    methods: ['DELETE'],
    answer: () => ({ status: 409, body: { error: WHISPER_BUILT_IN_HINT } }),
  },
  {
    paths: RELEASE_CHANNEL_PATHS,
    methods: ['POST'],
    answer: () => ({ status: 403, body: { error: RELEASE_CHANNEL_HINT } }),
  },
]

/** The gate's own answer to a request, or null to forward it to the app.
 *  `pathname` is the route as routeKey() returns it. */
export function dockerAnswer(method, pathname, opts = {}) {
  const asked = method === 'HEAD' ? 'GET' : method
  const row = DOCKER_ANSWERS.find((entry) => entry.paths.includes(pathname) && entry.methods.includes(asked))
  return row ? row.answer(opts) : null
}

/**
 * Whether a request body is one the gate reads exactly as the app will:
 * uncompressed UTF-8. The app's parser also takes compressed bodies and the
 * other UTF encodings; a body the gate cannot read is one it cannot check,
 * so it is not passed on. No screen sends one.
 */
export function readableBody(headers) {
  const encoding = String(headers['content-encoding'] ?? 'identity').trim().toLowerCase()
  const charset = /charset\s*=\s*"?([^;"\s]+)/i.exec(String(headers['content-type'] ?? ''))?.[1].toLowerCase() ?? 'utf-8'
  return encoding === 'identity' && (charset === 'utf-8' || charset === 'utf8')
}

/**
 * The settings that name a folder, which inside the container must be one
 * of the folders mounted from the computer. One row each, and one row per route:
 *
 *   method, route  the request, the route spelled as routeKey() returns it
 *   field          the body's field that holds the path
 *   dir            (opts) => the mounted folder the path must be inside
 *   also           (optional) folders inside the container it may name instead
 *   answer         (dir) => { status, body } in the shape that screen reads
 */
export const MOUNTED_PATH_SETTINGS = [
  {
    method: 'POST',
    route: OBSIDIAN_CONFIG_PATH,
    field: 'vaultPath',
    dir: (opts) => opts.vaultDir ?? VAULT_DIR,
    // A vault read in the browser lives in the container, not on the computer.
    also: [BROWSER_COPY_DIR],
    answer: (dir) => ({ status: 400, body: { error: obsidianPathHint(dir) } }),
  },
  {
    method: 'POST',
    route: LORE_PREVIEW_PATH,
    field: 'path',
    dir: () => LORE_DIR,
    answer: () => ({ status: 200, body: { ok: false, error: LORE_LOCATION_HINT } }),
  },
  {
    method: 'PUT',
    route: LORE_LOCATION_PATH,
    field: 'path',
    dir: () => LORE_DIR,
    answer: () => ({ status: 400, body: { error: LORE_LOCATION_HINT } }),
  },
]

/** The MOUNTED_PATH_SETTINGS row for a request, or undefined. */
export function mountedPathSetting(method, route) {
  return MOUNTED_PATH_SETTINGS.find((row) => row.method === method && row.route === route)
}

/** Whether `typed` names `dir` or a folder inside it, however it is spelled. */
function insideDir(typed, dir) {
  const resolved = path.posix.resolve('/', typed.trim())
  return resolved === dir || resolved.startsWith(`${dir}/`)
}

/**
 * For a request to one of MOUNTED_PATH_SETTINGS: null when the app can take
 * it (no path, one inside the mounted folder, or a body the app should
 * reject itself), otherwise the answer explaining where the folder is.
 */
export function mountedPathAnswer(route, rawBody, opts = {}) {
  const row = MOUNTED_PATH_SETTINGS.find((entry) => entry.route === route)
  if (!row) return null
  let typed
  try {
    // The app's parser drops a leading byte-order mark; JSON.parse does not.
    typed = JSON.parse(rawBody.toString('utf8').replace(/^\uFEFF/, ''))?.[row.field]
  } catch {
    return null
  }
  if (typeof typed !== 'string' || typed.trim() === '') return null
  const dir = row.dir(opts)
  if ((row.also ?? []).some((other) => insideDir(typed, other))) return null
  return insideDir(typed, dir) ? null : row.answer(dir)
}

/** The Obsidian settings' check, as mountedPathAnswer makes it. */
export function vaultPathAnswer(rawBody, vaultDir) {
  return mountedPathAnswer(OBSIDIAN_CONFIG_PATH, rawBody, { vaultDir })
}

/** A path as the app's router compares it: any case, trailing slashes ignored. */
export function routeKey(pathname) {
  return pathname.toLowerCase().replace(/\/+$/, '') || '/'
}

/**
 * A small request body: `{ body }`, `{ tooLarge }` once it passes `limit`
 * bytes, or `{ aborted }` when the client goes before sending it all. It
 * always settles, so a dropped request cannot leave the gate waiting.
 */
function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let settled = false
    const settle = (result) => {
      if (!settled) {
        settled = true
        resolve(result)
      }
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) settle({ tooLarge: true })
      else chunks.push(chunk)
    })
    req.on('end', () => settle({ body: Buffer.concat(chunks) }))
    req.on('error', () => settle({ aborted: true }))
    req.on('close', () => settle({ aborted: true }))
  })
}

function sendJson(res, { status, body }) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** The app's version, from its package.json, for the Updates card. */
export function readAppVersion(appDir) {
  try {
    return JSON.parse(readFileSync(path.join(appDir, 'package.json'), 'utf8')).version ?? null
  } catch {
    return null
  }
}

/** Where the image says what it is; written once, when the image is built. */
export const BUILD_FILE = '/tomes/build.json'

/** Which build this image is and the commit it was made from, or null when
 *  the file is missing or is not what the build writes. */
export function readBuildIdentity(file = BUILD_FILE) {
  try {
    const { build, commit } = JSON.parse(readFileSync(file, 'utf8'))
    return typeof build === 'string' && typeof commit === 'string' ? { build, commit } : null
  } catch {
    return null
  }
}

/** The request URL with the sign-in token removed, as a path plus query. */
export function stripToken(rawUrl) {
  const url = new URL(rawUrl, 'http://gate.invalid')
  url.searchParams.delete(TOKEN_PARAM)
  return url.pathname + url.search
}

/** Headers as Tomes should see them: addressed to its own loopback listener,
 *  with every gate's cookie removed (this one's, and another copy's on
 *  another port, which the browser sends here too). Origin is rewritten only after the gate has
 *  checked it, so Tomes' own Origin check sees a same-origin request. */
export function forwardHeaders(headers, appPort) {
  const out = { ...headers }
  out.host = `127.0.0.1:${appPort}`
  if (out.origin !== undefined) out.origin = `http://127.0.0.1:${appPort}`
  if (out.cookie !== undefined) {
    const kept = String(out.cookie)
      .split(';')
      .map((p) => p.trim())
      .filter((p) => p && !p.startsWith(COOKIE_PREFIX))
    if (kept.length) out.cookie = kept.join('; ')
    else delete out.cookie
  }
  return out
}

/** A redirect from Tomes to its own loopback address, pointed back at the
 *  address the browser uses. Relative and foreign locations pass unchanged. */
export function rewriteLocation(location, appPort, publicPort) {
  if (typeof location !== 'string') return location
  for (const prefix of [`http://127.0.0.1:${appPort}`, `http://localhost:${appPort}`]) {
    if (location.startsWith(prefix)) return `http://localhost:${publicPort}${location.slice(prefix.length)}`
  }
  return location
}

/** A line of the app's own log, as the container log shows it. The app
 *  prints the address it listens on inside the container, which nobody can
 *  open; the log shows the published address instead, and the ready line
 *  says how this browser gets signed in. */
export function publicLogLine(line, appPort, publicPort) {
  let out = line
  for (const prefix of [`http://127.0.0.1:${appPort}`, `http://localhost:${appPort}`]) {
    out = out.split(prefix).join(`http://localhost:${publicPort}`)
  }
  if (out !== line && /\bREADY in\b/.test(out)) out += ' (open it with the start launcher, which signs this browser in)'
  return out
}

/** Copies a stream of the app's log to `target` line by line through publicLogLine. */
function relayLog(source, target, appPort, publicPort) {
  let rest = ''
  source.setEncoding('utf8')
  source.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) target.write(publicLogLine(line, appPort, publicPort) + '\n')
  })
  source.on('end', () => { if (rest) target.write(publicLogLine(rest, appPort, publicPort) + '\n') })
}

// ---------------------------------------------------------------------------
// The gate server
// ---------------------------------------------------------------------------

function wantsHtml(req) {
  return String(req.headers.accept ?? '').includes('text/html')
}

/** Refuse a request. `message` is plain text; `htmlMessage` is the same with
 *  mark-up, for a page. */
function refuse(res, status, message, req, htmlMessage = message) {
  if (wantsHtml(req)) {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(
      `<!doctype html><meta charset="utf-8"><title>Tusk's Tomes</title>` +
        `<body style="font-family:system-ui;max-width:36rem;margin:4rem auto;line-height:1.5">` +
        `<h1>Tusk's Tomes</h1><p>${htmlMessage}</p></body>`,
    )
  } else {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: message }))
  }
}

function starting(res, req) {
  if (wantsHtml(req)) {
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '2' })
    res.end(
      `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>Tusk's Tomes</title>` +
        `<body style="font-family:system-ui;max-width:36rem;margin:4rem auto">` +
        `<h1>Tusk's Tomes is starting…</h1><p>This page refreshes by itself.</p></body>`,
    )
  } else {
    res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '2' })
    res.end(JSON.stringify({ error: "Tusk's Tomes is starting." }))
  }
}

function appReachable(appHost, appPort) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: appHost, port: appPort })
    socket.setTimeout(1000)
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('timeout', () => { socket.destroy(); resolve(false) })
    socket.once('error', () => resolve(false))
  })
}

/**
 * The gate's HTTP server. `opts` is read on every request, so a test can set
 * `publicPort` after listening on port 0.
 *   token       the sign-in token
 *   publicPort  the port the browser uses (the published host port)
 *   appHost     Tomes' loopback address inside the container
 *   appPort     Tomes' port inside the container
 *   appVersion  Tomes' version, and
 *   build       which build of the image this is, both for the Updates card
 */
export function createGateServer(opts) {
  const isValid = makeTokenCheck(opts.token)

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      // A request the gate cannot handle (a malformed target, a client that
      // left mid-body) ends that request only, never the gate, which is the
      // container's main process: an uncaught rejection would stop Tomes.
      if (!res.headersSent) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        res.end('Bad request.')
      } else {
        res.destroy()
      }
    })
  })

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://gate.invalid')

    // Docker's health check calls this from inside the container, where the
    // Host is not the public address. It answers {ok} and nothing else.
    if (url.pathname === '/__gate/health') {
      const ok = await appReachable(opts.appHost, opts.appPort)
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok }))
    }

    if (!hostAllowed(req.headers.host, opts.publicPort)) {
      return refuse(res, 421, 'This address is not one Tusk\'s Tomes answers on. Use http://localhost.', req)
    }

    const cookieToken = parseCookies(req.headers.cookie).get(cookieName(opts.publicPort)) ?? null
    const queryToken = url.searchParams.get(TOKEN_PARAM)
    const method = (req.method ?? 'GET').toUpperCase()
    const decision = decideAccess({ cookieToken, queryToken, method }, isValid)

    if (decision === 'exchange') {
      res.writeHead(302, {
        'set-cookie': `${cookieName(opts.publicPort)}=${opts.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
        location: stripToken(req.url ?? '/'),
        'cache-control': 'no-store',
      })
      return res.end()
    }
    if (decision !== 'allow') {
      return refuse(res, 401, signInHint(), req, signInHint((launcher) => `<b>${launcher}</b>`))
    }

    if (!SAFE_METHODS.has(method) && !originAllowed(req.headers.origin, opts.publicPort)) {
      return refuse(res, 403, 'That request came from another website, so it was refused.', req)
    }

    // Match the way the app's router does (any case, a trailing slash
    // allowed), so no spelling of a path reaches the app's own handler.
    const route = routeKey(url.pathname)
    const answer = await dockerAnswer(method, route, opts)
    if (answer) return sendJson(res, answer)

    let body = null
    if (mountedPathSetting(method, route)) {
      if (!readableBody(req.headers)) {
        return sendJson(res, { status: 415, body: { error: 'Send these settings as plain JSON.' } })
      }
      const read = await readBody(req, SETTINGS_BODY_LIMIT)
      if (read.aborted) return res.destroy()
      if (read.tooLarge) return sendJson(res, { status: 413, body: { error: 'That request is too large.' } })
      body = read.body
      const pathAnswer = mountedPathAnswer(route, body, opts)
      if (pathAnswer) return sendJson(res, pathAnswer)
    }

    const upstream = http.request({
      host: opts.appHost,
      port: opts.appPort,
      method,
      path: stripToken(req.url ?? '/'),
      headers: forwardHeaders(req.headers, opts.appPort),
    })

    upstream.on('response', (upRes) => {
      const headers = { ...upRes.headers }
      if (headers.location) headers.location = rewriteLocation(headers.location, opts.appPort, opts.publicPort)
      res.writeHead(upRes.statusCode ?? 502, headers)
      // Server-sent events and large downloads stream through as they arrive.
      res.flushHeaders()
      upRes.pipe(res)
    })
    upstream.on('error', () => {
      if (!res.headersSent) starting(res, req)
      else res.destroy()
    })
    res.on('close', () => { if (!res.writableFinished) upstream.destroy() })
    if (body) upstream.end(body)
    else req.pipe(upstream)
  }

  // Uploads of a long session's audio and long-running streams must not be
  // cut off by Node's default request timeout.
  server.requestTimeout = 0
  server.headersTimeout = 60_000
  return server
}

// ---------------------------------------------------------------------------
// Local-model port forwards
// ---------------------------------------------------------------------------

/** Listen on the container's loopback and pass each connection to the host. */
export function startForward(port, targetHost, log = console.log) {
  const servers = []
  for (const address of ['127.0.0.1', '::1']) {
    const server = net.createServer((client) => {
      const target = net.connect({ host: targetHost, port })
      client.pipe(target).pipe(client)
      const close = () => { client.destroy(); target.destroy() }
      client.on('error', close)
      target.on('error', close)
    })
    server.on('error', (err) => {
      // ::1 is absent when the container has no IPv6 loopback; that is fine.
      if (address !== '::1') log(`[gate] could not forward ${address}:${port}: ${err.message}`)
    })
    server.listen(port, address)
    servers.push(server)
  }
  return servers
}

// ---------------------------------------------------------------------------
// Token and supervisor
// ---------------------------------------------------------------------------

export function loadOrCreateToken(file) {
  try {
    const existing = readFileSync(file, 'utf8').trim()
    if (existing.length >= 32) return existing
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  const token = randomBytes(32).toString('base64url')
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, token + '\n', { mode: 0o600 })
  return token
}

/**
 * Stop the app the gate started, within Docker's stop allowance. Tomes
 * answers a first SIGTERM by flushing its log without exiting, so the gate
 * asks, then asks again (which ends a process whose one-shot handler has
 * run), then kills as a last resort. Returns the timers.
 */
export function requestStop(child, { insistAfterMs = 1_000, killAfterMs = 5_000 } = {}) {
  child.kill('SIGTERM')
  const insist = setTimeout(() => child.kill('SIGTERM'), insistAfterMs)
  const kill = setTimeout(() => child.kill('SIGKILL'), killAfterMs)
  insist.unref()
  kill.unref()
  return [insist, kill]
}

/** Every folder Tomes writes to: the volumes and the folders mounted from
 *  the computer. Everything else in the container is read-only. */
export const WRITABLE_DIRS = [
  '/tomes/Tusks-Tomes/Sessions',
  '/tomes/Tusks-Tomes/.diagnose',
  LORE_DIR,
  '/tomes/tusks-vault',
  '/tomes/obsidian-vault',
  '/tomes/home',
  '/models',
  '/tmp',
]

/** The folders in `dirs` this process cannot create a file in. A mounted
 *  folder owned by another user ID, rootless Docker or SELinux each make a
 *  folder look present but refuse writes; the launchers report them. */
export function unwritableDirs(dirs) {
  const refused = []
  for (const dir of dirs) {
    const probe = path.join(dir, `.tomes-write-test-${process.pid}`)
    try {
      writeFileSync(probe, '')
      rmSync(probe, { force: true })
    } catch {
      refused.push(dir)
    }
  }
  return refused
}

/** Remove everything inside a folder and keep the folder. Tomes unpacks each
 *  uploaded recording into its temporary folder and removes the copy only
 *  when an import fails; that folder is a volume here, so without this the
 *  copies would stay for good, unseen. Called before Tomes starts, when no
 *  upload can be under way. A folder that is not there is left alone. */
export function emptyFolder(dir) {
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) rmSync(path.join(dir, name), { recursive: true, force: true })
}

/** Where Tomes keeps an upload while it is being imported
 *  (server/features/transcription/routes/upload.ts: the system's temporary folder). */
const UPLOAD_FOLDER = 'tusks-tomes-uploads'

/** Where the token lives: in the home volume, so it survives restarts and
 *  updates and an open tab or bookmark stays signed in. */
function tokenFilePath(env) {
  return env.GATE_TOKEN_FILE ?? path.join(env.HOME ?? process.cwd(), '.tomes-gate', 'token')
}

function main() {
  const env = process.env
  const listenPort = Number(env.GATE_PORT ?? 5180)
  const publicPort = Number(env.GATE_PUBLIC_PORT ?? listenPort)
  const appPort = Number(env.APP_PORT ?? 5173)
  const appHost = '127.0.0.1'
  const appDir = env.APP_DIR ?? '/tomes/Tusks-Tomes'
  const appEntry = env.APP_ENTRY ?? 'dist-server/server/index.js'
  const tokenFile = tokenFilePath(env)
  const forwardHost = env.FORWARD_HOST ?? 'host.docker.internal'
  const forwardPorts = (env.FORWARD_PORTS ?? '11434,1234,8080,8888')
    .split(',').map((p) => Number(p.trim())).filter((p) => Number.isInteger(p) && p > 0)

  const token = loadOrCreateToken(tokenFile)
  emptyFolder(path.join(os.tmpdir(), UPLOAD_FOLDER))

  const child = spawn(process.execPath, [appEntry], {
    cwd: appDir,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: { ...env, NODE_ENV: 'production', PORT: String(appPort), TUSKS_HOST: appHost },
  })
  relayLog(child.stdout, process.stdout, appPort, publicPort)
  relayLog(child.stderr, process.stderr, appPort, publicPort)

  for (const port of forwardPorts) startForward(port, forwardHost)

  const appVersion = readAppVersion(appDir)
  const identity = readBuildIdentity(env.BUILD_FILE ?? BUILD_FILE)
  // In the log, so a support file names the image even when nobody opened Settings.
  console.log(`[gate] Tusk's Tomes ${appVersion ?? '(version unknown)'}, build ${identity?.build ?? 'unknown'}, commit ${identity?.commit ?? 'unknown'}`)
  const server = createGateServer({ token, publicPort, appHost, appPort, appVersion, build: identity?.build ?? null })
  server.listen(listenPort, env.GATE_LISTEN ?? '0.0.0.0', () => {
    console.log(`[gate] Tusk's Tomes will answer on http://localhost:${publicPort} (sign in with the start launcher)`)
    if (env.GATE_LOG_SIGNIN_LINK === '1') console.log(signInLinkLine(publicPort, token))
  })

  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    requestStop(child)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  child.on('exit', (code, signal) => {
    // A stop that was asked for is a clean exit. Anything else is reported
    // with a failing code, so Docker's restart policy brings Tomes back.
    if (stopping) process.exit(0)
    console.log(`[gate] Tusk's Tomes exited (${signal ?? code}); stopping the container`)
    process.exit(code ?? 1)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // `--print-token` is how the launcher signs the browser in
  // (`docker compose exec tomes node /tomes/gate/gate.mjs --print-token`).
  // `--check-writable` prints each folder Tomes cannot save into, one per
  // line, and exits 1 when there is any.
  if (process.argv.includes('--print-token')) console.log(loadOrCreateToken(tokenFilePath(process.env)))
  else if (process.argv.includes('--check-writable')) {
    const refused = unwritableDirs(WRITABLE_DIRS)
    for (const dir of refused) console.log(dir)
    process.exit(refused.length ? 1 : 0)
  } else main()
}
