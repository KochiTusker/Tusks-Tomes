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
// - The dice recorder's page in Foundry is another website and has no cookie.
//   Two exact addresses pass without one (FOUNDRY_DOORS); Tomes itself asks
//   them for a link code or a link's key.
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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
/** Tomes' "Change…" button for the Input folder, and where a folder the owner
 *  chose to have read in place is mounted (compose.yaml, TOMES_OBSIDIAN_VAULT,
 *  set by the Choose-Obsidian-Vault launcher). */
export const PICK_FOLDER_PATH = '/api/input-folder/pick'
export const VAULT_DIR = '/tomes/obsidian-vault'
/** How to run the start and Input folder scripts, by their full path, and
 *  where to paste that. `kitDir` is the launchers' own folder on the owner's
 *  computer, which they hand over (compose.yaml, TUSKS_KIT_DIR_LABEL), display
 *  only. Null when no launcher has handed it over. */
export function scriptPaths(kitDir = '') {
  const dir = kitDir.replace(/\p{Cc}/gu, '').trim().replace(/[\\/]+$/, '')
  if (!dir) return null
  if (/^([A-Za-z]:|\\\\)/.test(dir)) {
    return { start: `${dir}\\Start-Tomes.bat`, chooseInput: `${dir}\\Choose-Obsidian-Vault.bat`, pasteInto: "File Explorer's address bar" }
  }
  return { start: `bash "${dir}/tomes.sh" start`, chooseInput: `bash "${dir}/tomes.sh" choose-vault`, pasteInto: 'a terminal' }
}
/** Where Tomes was started by the pasted line, its page writes the line again
 *  with a folder in it (src/platform/components/StartLine.tsx). */
const NOTES_LINE = 'open "Read my notes where they are" under Campaign in Tomes, which gives you a line to paste'
function chooseInputLauncher(kitDir, byLine = false) {
  if (byLine) return NOTES_LINE
  return `run ${launcherForInput(kitDir)}`
}
function launcherForInput(kitDir) {
  return scriptPaths(kitDir)?.chooseInput ??
    'Choose-Obsidian-Vault.bat on Windows, Choose Obsidian Vault.command on a Mac, or ./tomes.sh choose-vault on Linux, in the docker folder of your Tomes download'
}
/** Where Tomes keeps a folder the browser read for it, in its own data
 *  directory, which is the volume that outlives the container
 *  (server/features/lore/services/browserCopy.ts). Inside the container, so
 *  the Input folder setting may name it as well as the mounted folder. */
export const BROWSER_COPY_DIR = path.posix.join('/tomes', 'home', '.local', 'share', 'tusks-tomes', 'input-copies', 'folders')
/** Tomes' in-app updater (Settings → Maintenance → Updates) pulls a git
 *  checkout, which the Docker version is not; the gate answers it instead. */
export const UPDATER_APPLY_PATH = '/api/updater/apply'
/** The one page that says how to update the Docker version. The steps live
 *  only there, so changing them never needs a new image. */
export const DOCKER_UPDATE_GUIDE = 'https://kochitusker.github.io/Tusks-Tomes/docs/getting-started/docker/#updating'
export const DOCKER_UPDATE_HINT =
  'This is the Docker version of Tusk\'s Tomes, so it updates outside the app. ' +
  'Check for updates shows whether a newer version is out; How to update the Docker version has the steps.'
/** The same where Tomes was started by one pasted line (TUSKS_START_LINE), with
 *  no launcher on the computer: that line also fetches the newest version. */
export const LINE_UPDATE_HINT =
  'This is the Docker version of Tusk\'s Tomes, so it updates outside the app. ' +
  'Check for updates shows whether a newer version is out. To update, paste the line you started Tomes with again: your work and settings are kept.'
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

/** Strip an optional leading `v` and return `x.y.z`, or null if not a release version. */
function parseVersion(v) {
  const raw = String(v ?? '').trim().replace(/^v/i, '')
  return VERSION.test(raw) ? raw : null
}

/** One display format (`v2.10.0`) for both `head.shortSha` and `updateGuide.latestVersion`. */
function formatVersion(v) {
  return `v${String(v).trim().replace(/^v/i, '')}`
}

/** True when `a` is a newer x.y.z version than `b`, false when same/older, or null if either is unknown. */
function newerVersion(a, b) {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  if (!va || !vb) return null
  const pa = va.split('.').map(Number)
  const pb = vb.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i]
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
export const WHISPER_CPP_STATUS_PATH = '/api/whisper-cpp/status'
export const WHISPER_CPP_CONFIG_PATH = '/api/whisper-cpp/config'
export const WHISPER_CPP_HINT =
  'whisper.cpp is not available in the Docker version: a program built for your computer ' +
  'cannot run inside it. Transcription uses faster-whisper instead, on an NVIDIA card or the ' +
  'processor, with nothing to set up.'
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
  'The Docker version of Tusk\'s Tomes has one release channel. It updates outside the app.'
/** Send to Vault pushes into a Tusk's Vault source checkout, which has no
 *  place in the container. Docker Vault reads whichever folder holds the finished chronicles, so
 *  the status route says "not paired" and lists this sentence in the notes the
 *  pairing card already shows (`by-folder`: there is no link to switch), and the export route refuses with it. */
export const VAULT_PAIR_PATH = '/api/vault/pair'
export const VAULT_EXPORT_PATH = '/api/vault/export-chronicle'
export const VAULT_SHARED_FOLDER_HINT =
  'In Docker, Tomes and Vault share lore through a folder, not pairing: choose as Docker Vault\'s Input folder wherever you keep finished chronicles, such as your Obsidian vault or Tomes\' Output folder. Nothing needs to be sent.'
/** The Input folder setting. Tomes can read in place only the folder mounted
 *  at VAULT_DIR (or its own copy of a folder the browser read), so a path
 *  typed as it is on the computer is answered here. */
export const INPUT_FOLDER_PATH = '/api/input-folder'
export const SETTINGS_BODY_LIMIT = 64 * 1024
export function inputFolderPathHint(vaultDir, kitDir, byLine) {
  return `In the Docker version Tomes cannot open a folder by its address on your computer (it reads only ${vaultDir} and its own copies). ` +
    `To have it read your folder where it is, ${chooseInputLauncher(kitDir, byLine)}. ` +
    'Or press Change… and pick your Input folder in your browser: Tomes keeps a copy in its own storage, ' +
    'and Refresh sends only the files that changed.'
}
/** The Output folder. Tomes can write only the folder mounted at LORE_DIR
 *  (compose.yaml, TOMES_LORE_DIR), which is a folder on the owner's computer,
 *  so the folder is chosen in `.env`; Change… and a path typed as it is on the
 *  computer, or any folder that is only inside the container, are answered
 *  here. `label` is the folder's place on the owner's computer, which the
 *  launchers hand over (TUSKS_LORE_DIR_LABEL); display only. */
export const LORE_DIR = '/tomes/Tusks-Lore'
/** Why a campaign can't be kept in another folder of the computer. */
export const CAMPAIGN_FOLDER_HINT =
  'In Docker, Tomes can only save inside your Output folder. Choose "its own folder inside my Output folder" instead.'
export const LORE_PICK_PATH = '/api/lore/location/pick'
export const LORE_PREVIEW_PATH = '/api/lore/location/preview'
export const LORE_LOCATION_PATH = '/api/lore/location'
/** The same where everything is kept in Docker's own storage. */
export const INSIDE_HINT =
  'Tomes keeps everything in its own storage in Docker. For a copy in a folder on your computer, open Settings, Storage and backup.'
export function loreLocationHint(label = '', inside = false, byLine = false) {
  if (inside) return INSIDE_HINT
  const where = label ? label : `the folder mounted at ${LORE_DIR}`
  if (byLine) return `In Docker, Tomes saves to ${where}. Settings, Storage and backup gives you a line to paste for another folder.`
  return `In Docker, Tomes saves to ${where}. To use another folder, run Choose-Output-Folder.bat on Windows, ` +
    'Choose Output Folder.command on a Mac, or ./tomes.sh choose-output on Linux ' +
    '(which sets TOMES_LORE_DIR in .env and restarts Tomes). ' +
    'Tomes can only save into that folder, so a folder inside Docker alone is refused.'
}
const START_LAUNCHERS = [['Start-Tomes.bat', 'on Windows'], ['Start Tomes.command', 'on a Mac'], ['./tomes.sh start', 'on Linux']]
const SIGN_IN_LINK_LABEL = 'First time in this browser?'
const launchersNamed = (name) => START_LAUNCHERS.map(([launcher, where]) => `${name(launcher)} ${where}`).join(', ')
/** How to sign in, for a JSON answer, which the app prints as it is. */
export function signInHint(byLine = false) {
  return (
    `This browser needs to sign in to Tusk's Tomes once. In Docker Desktop, open this container's Logs and click the link under "${SIGN_IN_LINK_LABEL}" ` +
    `(near the end). Or ${byLine ? 'paste the line you started Tomes with again: it ends with that link' : `run the start launcher: ${launchersNamed((launcher) => launcher)}`}.`
  )
}
/** The same as steps on a page. Someone who pressed Start in Docker Desktop
 *  meets this page first, so their way in comes first. */
export function signInSteps(byLine = false) {
  const b = (text) => `<b>${text}</b>`
  return (
    "Tusk's Tomes is running. This browser needs to sign in once; after that, Start in Docker Desktop is all you need.</p>" +
    '<h2>If you use Docker Desktop</h2><ol>' +
    `<li>Open ${b('Containers')} and click the entry for Tomes, usually ${b('tusks-tomes-docker')}, then the container inside it.</li>` +
    `<li>Open its ${b('Logs')}.</li>` +
    `<li>Click the link under ${b(SIGN_IN_LINK_LABEL)}, near the end. It is your key, so don't share it.</li></ol>` +
    (byLine
      ? '<h2>Or use your terminal</h2><p>Paste the line you started Tomes with again. It ends with that link.'
      : `<h2>Or use the start launcher</h2><p>${launchersNamed(b)}. It opens Tomes already signed in. The ${b('Logs')} give its full path, ready to copy.`)
  )
}

/** What the container log says once Tomes can be opened: the last thing
 *  printed at every start, with each address on its own line so a log window
 *  makes it clickable. `first` is a Tomes started for the first time, which
 *  leads with the sign-in; later starts lead with the plain address. `colour`
 *  marks headings only: a code beside an address could end up inside the link,
 *  and the words read the same without it.
 *
 *  `token` is given only where the log may show the key. Reading a
 *  container's log takes the same access to Docker as reading the key off its
 *  volume, so it is shown only where that is asked for (GATE_LOG_SIGNIN_LINK=1,
 *  set by the compose file on the user's own computer, never by the image).
 *  The Support launcher removes `tomes_token=` values from what it collects. */
export function readyBlock(publicPort, { token = null, first = false, colour = false, kitDir = '', byLine = false, asking = null } = {}) {
  const address = `http://localhost:${publicPort}`
  const paint = (code, text) => (colour ? `\x1b[1;${code}m${text}\x1b[0m` : text)
  const [accent, signIn] = first ? [33, 33] : [32, 36]
  const rule = paint(accent, '='.repeat(60))
  const title = first ? "WELCOME TO TUSK'S TOMES. One step left:" : "Tusk's Tomes is ready. Open:"
  const signInSteps = [
    `  ${paint(signIn, `${SIGN_IN_LINK_LABEL} ${token ? 'Click this link:' : 'Run the start launcher.'}`)}`, '',
    ...(token ? [`  ${address}/?tomes_token=${token}`, '', "  It is your key, so don't share it.", ''] : []),
  ]
  const scripts = scriptPaths(kitDir)
  const help = [
    ...(first ? ["  Next time, press Start in Docker Desktop. You won't need a script."] : []),
    ...(byLine
      ? ['  Everything else is on its pages: your notes folder is under Campaign.',
          '  Docker may say that this is "stored in" C:\\ or /. Nothing of Tomes is put there.']
      : scripts
      ? [`  To choose your notes folder, paste this into ${scripts.pasteInto}:`, `  ${scripts.chooseInput}`,
          '  To run the start script, paste this:', `  ${scripts.start}`]
      : ['  To choose your notes folder, run Choose-Obsidian-Vault. It is with', '  Start-Tomes, in the docker folder of your Tomes download.']),
    '',
  ]
  const steps = first
    ? [...signInSteps, '  From then on, just open:', '', `  ${address}`, '']
    : [`  ${address}`, '', ...signInSteps]
  if (asking) {
    // Tomes has not started: it asks the owner something first.
    const ruled = paint(33, '='.repeat(60))
    return ['', ruled, '', `  ${paint(33, `${asking.title}.`)}`, '', `  ${asking.text}`, '', `  ${asking.goOn}`, '', '  To see this in your browser:', '', ...signInSteps, `  ${address}`, '', ruled, ''].join('\n')
  }
  return ['', rule, '', `  ${paint(accent, title)}`, '', ...steps, ...help, rule, ''].join('\n')
}
/** Added to the app's "nothing is running" status line, since only the Docker
 *  version knows how it was started. */
export const STOP_HINT = 'To stop it, run the Stop launcher or press Stop in Docker Desktop.'
export const LINE_STOP_HINT = 'To stop it, press Stop in Docker Desktop.'

/** The two addresses the dice recorder in Foundry calls, named in
 *  shared/contracts/foundryLink.ts. Compared with the address exactly as it was
 *  sent, before any tidying, so nothing that only resembles them passes. */
export const FOUNDRY_DOORS = ['/api/foundry/link', '/api/foundry/sessions']
export function isFoundryDoor(method, rawUrl) {
  return FOUNDRY_DOORS.includes(rawUrl) && (method === 'POST' || method === 'OPTIONS')
}
/** The page Foundry opens to hand sessions over by hand. A browser leaves out a
 *  Strict cookie when another website opens a page, so the first request gets a
 *  page that asks again by itself, and the second one brings the cookie. */
export const FROM_FOUNDRY_PAGE = '/from-foundry'
const FROM_FOUNDRY_AGAIN = `${FROM_FOUNDRY_PAGE}?again`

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
 * in the shape Tomes expects: always 'unavailable', never silently
 * re-selecting the mounted folder. When a folder is mounted for reading in
 * place (anything is in `vaultDir`), `detail` explains how to switch it with
 * the launcher; otherwise `detail` explains that the browser opens its own
 * folder window and keeps a copy in Tomes' own storage.
 */
export function pickFolderAnswer(vaultDir = VAULT_DIR, inputLabel = '', kitDir = '', byLine = false) {
  let entries = []
  try {
    entries = readdirSync(vaultDir).filter((name) => !name.startsWith('.tomes-write-test'))
  } catch {
    entries = []
  }
  if (entries.length > 0) {
    const where = inputLabel ? inputLabel : `the folder mounted at ${vaultDir}`
    return {
      ok: false,
      reason: 'unavailable',
      detail:
        `In Docker, Tomes is reading ${where} in place. To switch to another folder in place, ` +
        `${chooseInputLauncher(kitDir, byLine)} (or pick a folder in your browser to keep a copy in Tomes).`,
    }
  }
  return {
    ok: false,
    reason: 'unavailable',
    detail:
      'Your browser opens its folder window, and Tomes keeps a copy of the folder you pick. ' +
      'To have Tomes read your folder where it is, with no copy, press Cancel and ' +
      `${chooseInputLauncher(kitDir, byLine)}.`,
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
export function dockerUpdaterStatus(appVersion, { check = false, build = null, latest = null, byLine = false, start = null } = {}) {
  const status = {
    installedViaGit: true,
    branch: 'Docker version',
    clean: true,
    dirtyFiles: [],
    pendingCommits: [],
    aheadCommits: [],
    blockedReason: byLine ? LINE_UPDATE_HINT : DOCKER_UPDATE_HINT,
    nodeModulesStale: false,
    devAuthRequired: false,
  }
  const installed = typeof appVersion === 'string' ? appVersion.trim() : ''
  if (installed) {
    const version = formatVersion(installed)
    const subject = build ? `Tusk's Tomes in Docker, build ${build}` : 'Tusk\'s Tomes in Docker'
    status.head = { sha: version, shortSha: version, subject, author: '', date: '' }
  }
  const guide = { url: DOCKER_UPDATE_GUIDE, ...(start ? { start } : {}) }
  status.updateGuide = guide
  if (!check) return status
  const latestParsed = parseVersion(latest?.version)
  if (!latestParsed) {
    return { ...status, fetchOk: false, fetchError: `Couldn't check for a newer version: ${latest?.error ?? 'could not reach GitHub'}` }
  }
  const latestVersion = formatVersion(latestParsed)
  const available = newerVersion(latestParsed, installed)
  if (available === null) {
    return {
      ...status,
      fetchOk: false,
      fetchError: `Installed version is unknown; latest released version is ${latestVersion}.`,
    }
  }
  const updateGuide = { ...guide, latestVersion, available }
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
    answer: (opts) => ({ status: 200, body: pickFolderAnswer(opts.vaultDir ?? VAULT_DIR, opts.inputLabel, opts.kitDir, opts.byLine) }),
  },
  {
    // A campaign's own folder is inside the Output folder there, or nowhere.
    paths: ['/api/campaigns/pick'],
    methods: ['POST'],
    answer: () => ({ status: 200, body: { ok: false, reason: 'unavailable', detail: CAMPAIGN_FOLDER_HINT } }),
  },
  {
    paths: [LORE_PICK_PATH],
    methods: ['POST'],
    answer: (opts) => ({ status: 200, body: { ok: false, reason: 'unavailable', detail: loreLocationHint(opts.loreLabel, opts.inside, opts.byLine) } }),
  },
  {
    paths: ['/api/updater/status'],
    methods: ['GET', 'POST'],
    answer: (opts) => ({ status: 200, body: dockerUpdaterStatus(opts.appVersion, { build: opts.build, byLine: opts.byLine, start: opts.start }) }),
  },
  {
    paths: ['/api/updater/check'],
    methods: ['GET', 'POST'],
    answer: async (opts) => ({
      status: 200,
      body: dockerUpdaterStatus(opts.appVersion, {
        byLine: opts.byLine,
        start: opts.start,
        check: true,
        build: opts.build,
        latest: await latestReleasedVersion(opts.fetchImpl),
      }),
    }),
  },
  {
    paths: [UPDATER_APPLY_PATH],
    methods: ['POST'],
    answer: (opts) => ({ status: 412, body: { ok: false, error: opts.byLine ? LINE_UPDATE_HINT : DOCKER_UPDATE_HINT } }),
  },
  {
    paths: [LOCAL_LAUNCH_PATH],
    methods: ['POST'],
    answer: () => ({ status: 200, body: { ok: false, spawned: false, message: LOCAL_LAUNCH_HINT } }),
  },
  {
    paths: [WHISPER_CPP_STATUS_PATH],
    methods: ['GET'],
    answer: () => ({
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
    }),
  },
  {
    paths: [WHISPER_CPP_CONFIG_PATH],
    methods: ['POST'],
    answer: () => ({ status: 400, body: { error: WHISPER_CPP_HINT } }),
  },
  {
    paths: WHISPER_UNINSTALL_PATHS,
    methods: ['DELETE'],
    answer: () => ({ status: 409, body: { error: WHISPER_BUILT_IN_HINT } }),
  },
  {
    paths: [VAULT_PAIR_PATH],
    methods: ['GET'],
    answer: () => ({ status: 200, body: { paired: false, source: 'none', link: 'by-folder', notes: [VAULT_SHARED_FOLDER_HINT] } }),
  },
  {
    paths: [VAULT_EXPORT_PATH],
    methods: ['POST'],
    answer: () => ({ status: 409, body: { error: VAULT_SHARED_FOLDER_HINT } }),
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
 *   answer         (dir, opts) => { status, body } in the shape that screen reads
 */
export const MOUNTED_PATH_SETTINGS = [
  {
    method: 'PUT',
    route: INPUT_FOLDER_PATH,
    field: 'path',
    dir: (opts) => opts.vaultDir ?? VAULT_DIR,
    // A folder read in the browser lives in the container, not on the computer.
    also: [BROWSER_COPY_DIR],
    answer: (dir, opts) => ({ status: 400, body: { error: inputFolderPathHint(dir, opts.kitDir, opts.byLine) } }),
  },
  // A campaign's folder may never touch the mounted one: no path here will do.
  ...[['POST', '/api/campaigns'], ['PUT', '/api/campaigns/folder']].map(([method, route]) => ({
    method,
    route,
    field: 'folder',
    dir: () => LORE_DIR,
    answer: () => ({ status: 409, body: { error: CAMPAIGN_FOLDER_HINT } }),
  })),
  {
    method: 'POST',
    route: LORE_PREVIEW_PATH,
    field: 'path',
    dir: () => LORE_DIR,
    answer: (_dir, opts) => ({ status: 200, body: { ok: false, error: loreLocationHint(opts.loreLabel, opts.inside, opts.byLine) } }),
  },
  {
    method: 'PUT',
    route: LORE_LOCATION_PATH,
    field: 'path',
    dir: () => LORE_DIR,
    answer: (_dir, opts) => ({ status: 400, body: { error: loreLocationHint(opts.loreLabel, opts.inside, opts.byLine) } }),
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
  return insideDir(typed, dir) ? null : row.answer(dir, opts)
}

/** The Input folder setting's check, as mountedPathAnswer makes it. */
export function inputFolderPathAnswer(rawBody, vaultDir) {
  return mountedPathAnswer(INPUT_FOLDER_PATH, rawBody, { vaultDir })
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

/** The request URL with the sign-in token removed, as a path plus query. It
 *  starts with one slash: a browser reads `//name` as another website. */
export function stripToken(rawUrl) {
  const url = new URL(rawUrl, 'http://gate.invalid')
  url.searchParams.delete(TOKEN_PARAM)
  return url.pathname + url.search
}

/** Where a browser goes once it is signed in. It starts with one slash: a
 *  browser reads `//name` as another website. Only for that: the path passed on
 *  to Tomes must be the one the gate's own answers were matched against. */
export const afterSignIn = (rawUrl) => stripToken(rawUrl).replace(/^\/+/, '/')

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

/** A line of the app's own log, as the container log shows it, or null for
 *  one it leaves out. The app prints the address it listens on inside the
 *  container, which nobody can open: the log shows the published address
 *  instead, says nothing about it while Tomes is still starting, and has
 *  `ready` (readyBlock) in place of the app's own ready line. */
export function publicLogLine(line, appPort, publicPort, ready) {
  let out = line
  for (const prefix of [`http://127.0.0.1:${appPort}`, `http://localhost:${appPort}`]) {
    out = out.split(prefix).join(`http://localhost:${publicPort}`)
  }
  if (out === line) return line
  if (/\bREADY in\b/.test(out)) return ready
  return out.endsWith('(starting…)') ? null : out
}

/** Copies a stream of the app's log to `target` line by line through publicLogLine. */
function relayLog(source, target, appPort, publicPort, ready) {
  let rest = ''
  const relay = (line) => {
    const shown = publicLogLine(line, appPort, publicPort, ready)
    if (shown !== null) target.write(shown + '\n')
  }
  source.setEncoding('utf8')
  source.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    lines.forEach(relay)
  })
  source.on('end', () => { if (rest) relay(rest) })
}

// ---------------------------------------------------------------------------
// Where this install keeps its work
// ---------------------------------------------------------------------------

/** Which of the two ways of keeping work this install was last started in,
 *  saved beside the token. */
const KEPT_FILE = 'kept'

/**
 * Tomes can keep its work in a folder on the computer or in Docker's own
 * storage (compose.inside.yaml). Started the other way round than last time it
 * would show an empty Library, and save new work apart from the old. Returns
 * how it was kept until now when that differs, or null; the first start, and a
 * start that agrees, are written down. An install from before this was written
 * down kept its work in a folder.
 */
export function keptBefore(dir, inside, first) {
  const now = inside ? 'inside' : 'folder'
  const file = path.join(dir, KEPT_FILE)
  let before = first ? now : 'folder'
  try {
    before = readFileSync(file, 'utf8').trim() === 'inside' ? 'inside' : 'folder'
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  if (before !== now) return before
  keepFromNowOn(dir, inside)
  return null
}
export function keepFromNowOn(dir, inside) {
  writeFileSync(path.join(dir, KEPT_FILE), inside ? 'inside\n' : 'folder\n', { mode: 0o600 })
}

export const KEEP_PATH = '/__gate/keep'
export const FOLDERS_PATH = '/__gate/folders'
/** Is this an install that has been used, started by the pasted line with a
 *  folder that holds none of Tomes' work? Docker makes a folder that isn't
 *  there, so one letter wrong in its address would show an empty Library. */
export function folderIsNew(loreDir, { byLine, inside, newInstall }) {
  return byLine && !inside && !newInstall && !existsSync(path.join(loreDir, 'tusks-lore.json'))
}
/** What to say, on the page and in the log, instead of an empty Library. */
export function keptElsewhere(before, byLine = false) {
  if (before === 'other folder')
    return {
      title: 'Your work isn\'t in this folder',
      text:
        'The line that started Tomes names an Output folder that Tomes has never saved into. ' +
        'Your Library would look empty, so Tomes stopped here. Nothing was moved or changed. ' +
        'If there was a mistake in the address, Docker made an empty folder there, which you can delete.',
      goOn: 'To carry on with your work, open Tomes in your browser: it asks where the folder is and gives you the line to paste.',
      button: 'Use this folder from now on',
    }
  return before === 'folder'
    ? {
        title: 'Your work is in a folder on your computer',
        text:
          'This time Tomes was started in the way that keeps everything inside Docker, where that folder can\'t be seen. ' +
          'Your Library would look empty, so Tomes stopped here. Nothing was moved or changed.',
        goOn: byLine
          ? 'To carry on with your work, open Tomes in your browser: it asks where the folder is and gives you the line to paste.'
          : `To carry on with your work, start Tomes the way you did before: ${launchersNamed((launcher) => launcher)}.`,
        button: 'Start with an empty Library inside Docker',
      }
    : {
        title: 'Your work is inside Docker',
        text:
          'This time Tomes was started in the way that saves into a folder on your computer, and your work isn\'t in that folder. ' +
          'Your Library would look empty, so Tomes stopped here. Nothing was moved or changed.',
        goOn: 'To carry on with your work, start Tomes the way you did before: with the line you pasted, or with the start launcher in the folder you used until now.',
        button: 'Use the folder from now on',
      }
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** The folders an install with launchers has, asked for on the page that says
 *  where its work is: `name` in its form, and what it is called. */
const ASKED_FOLDERS = [
  { name: 'data', label: 'The data folder, beside Start-Tomes in the docker folder of your Tomes download', example: 'D:\\Tusks-Tomes\\docker\\data', needed: true },
  { name: 'output', label: 'Your Output folder, if you chose one yourself (the .env file beside Start-Tomes names it after TOMES_LORE_DIR=). Otherwise leave this empty', example: '' },
  { name: 'notes', label: 'Your notes folder, if Tomes reads your notes where they are: the one you chose, or the obsidian-vault folder in that data folder if you put them there. Otherwise leave this empty', example: '' },
]
/**
 * The pasted line with the folders typed on that page in it: `{ line }`, or
 * `{ problem }` in words. `lines` is the app's own shared/lib/startLine, which
 * writes this line everywhere else too. `windows` is the computer the line is
 * for: it decides the quoting, so it never comes from what was typed.
 */
export function lineWithFolders(typed, { start, publicPort, lines, windows }) {
  const folders = Object.fromEntries(ASKED_FOLDERS.map(({ name }) => [name, lines.cleanFolder(typed.get(name) ?? '').replace(/([^:])[\\/]+$/, '$1')]))
  if (!folders.data) return { problem: 'Name the data folder first.' }
  for (const folder of Object.values(folders)) {
    const problem = folder && lines.folderProblem(folder, windows)
    if (problem) return { problem }
  }
  const within = (name) => `${folders.data}${windows ? '\\' : '/'}${name}`
  return {
    line: lines.startLineWith(
      start.startLine,
      { copyFolder: '', notesFolder: folders.notes, outputFolder: folders.output || within('Tusks-Lore'), savedFolder: within('Sessions') },
      { windows, port: String(publicPort) },
    ),
  }
}
/** Asks for those folders, and shows the line once they are typed. A plain
 *  form: this page runs no script. It is posted, so that no link can fill in
 *  what ends up in a line people paste. */
function askFolders(typed, opts) {
  const { line, problem } = typed.has('data') ? lineWithFolders(typed, opts) : {}
  const field = ({ name, label, example, needed }) =>
    `<p><label>${label}<br><input name="${name}" value="${escapeHtml(typed.get(name) ?? '')}" placeholder="${escapeHtml(example)}"${needed ? ' required' : ''} ` +
    'style="font:inherit;width:100%;box-sizing:border-box;padding:.4rem"></label></p>'
  const form =
    `<form method="post" action="${FOLDERS_PATH}">` +
    '<p>On Windows, right-click the folder in File Explorer and choose Copy as path, then paste it here.</p>' +
    `${ASKED_FOLDERS.map(field).join('')}<button style="font:inherit;padding:.5rem 1rem">Make my line</button></form>`
  if (!line) return `<h2>Where is your folder?</h2>${problem ? `<p role="alert"><b>${escapeHtml(problem)}</b></p>` : ''}${form}`
  return (
    '<p>Copy this line, paste it into the Terminal in Docker Desktop and press Enter. Then <a href="/">open Tomes</a>.</p>' +
    `<p><code id="line" style="display:block;user-select:all;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid;padding:.6rem">${escapeHtml(line)}</code></p>` +
    `<p><button type="button" id="copy" style="font:inherit;padding:.5rem 1rem">Copy the line</button></p><script>${COPY_SCRIPT}</script>` +
    (typed.get('notes')?.trim() ? '' : '<p>It names no notes folder. You can add one later, under Campaign in Tomes.</p>') +
    `<h2>Is a folder wrong?</h2>${form}`
  )
}
const COPY_SCRIPT =
  "const b=document.getElementById('copy');b.onclick=()=>navigator.clipboard.writeText(document.getElementById('line').textContent)" +
  ".then(()=>{b.textContent='Copied'},()=>{b.textContent='Select the line and copy it'})"
/** That button's few words are the only script this page may run. */
const KEPT_PAGE_POLICY = `frame-ancestors 'none'; script-src 'sha256-${createHash('sha256').update(COPY_SCRIPT).digest('base64')}'`

/** The page for it. The way back comes first; the button is the exception. */
function keptElsewherePage(opts, typed, windows) {
  const { title, text, goOn, button } = keptElsewhere(opts.kept, opts.byLine)
  const leave =
    `<form method="post" action="${KEEP_PATH}"><p>Or leave that work where it is:</p>` +
    `<button style="font:inherit;padding:.5rem 1rem">${button}</button></form>`
  if (!(opts.byLine && opts.kept !== 'inside' && opts.lines)) return gatePage({ title, body: `${text}</p><p><b>${goOn}</b></p>${leave}<p>` })
  const asked = askFolders(typed, { ...opts, windows })
  if (asked.includes('id="line"')) return gatePage({ title: 'Your line is ready', body: `</p>${asked}<p>` })
  return gatePage({ title, body: `${text}</p>${asked}${leave}<p>` })
}

// ---------------------------------------------------------------------------
// The gate server
// ---------------------------------------------------------------------------

function wantsHtml(req) {
  return String(req.headers.accept ?? '').includes('text/html')
}

/** One HTML shell for every page the gate serves itself (refusals and the
 *  starting screen), so they share language, viewport and layout. */
function gatePage({ title, body, head = '' }) {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">${head}` +
    `<title>${title} — Tusk's Tomes</title></head>` +
    `<body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem;line-height:1.5">` +
    `<h1>${title}</h1><p>${body}</p></body></html>`
  )
}

/** Refuse a request. `title` names the situation on the HTML page; `message`
 *  is plain text; `htmlMessage` is the same with mark-up, for a page. */
function refuse(res, status, title, message, req, htmlMessage = message) {
  if (wantsHtml(req)) {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(gatePage({ title, body: htmlMessage }))
  } else {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: message }))
  }
}

function starting(res, req) {
  if (wantsHtml(req)) {
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '2' })
    res.end(
      gatePage({
        title: 'Starting up',
        head: '<meta http-equiv="refresh" content="2">',
        body: "Tusk's Tomes is starting. This page refreshes by itself.",
      }),
    )
  } else {
    res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '2' })
    res.end(JSON.stringify({ error: "Tusk's Tomes is starting." }))
  }
}

/**
 * Is Tomes ready to use? Its port opens before start-up has finished (it shows
 * a "starting" page meanwhile), so this asks the app itself.
 */
function appReady(appHost, appPort) {
  return new Promise((resolve) => {
    const req = http.get({ host: appHost, port: appPort, path: '/api/health', timeout: 2000 }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        try {
          resolve(res.statusCode === 200 && JSON.parse(body).ready === true)
        } catch {
          resolve(false)
        }
      })
      res.on('error', () => resolve(false))
    })
    req.on('timeout', () => req.destroy())
    req.on('error', () => resolve(false))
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
 *   inside      everything is kept in Docker's own storage
 *   byLine      Tomes was started by one pasted line, not by a launcher
 *   kept        how work was kept until now, while the owner has yet to say
 *               what to do about it (keptBefore); Tomes is not running then
 *   keep        what the owner's "leave it there" does
 */
export function createGateServer(opts) {
  const isValid = makeTokenCheck(opts.token)

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      // A request the gate cannot handle (a malformed target, a client that
      // left mid-body) ends that request only, never the gate, which is the
      // container's main process: an uncaught rejection would stop Tomes.
      if (!res.headersSent) {
        refuse(res, 400, 'Bad request', 'Bad request.', req)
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
      // Waiting for the owner's answer is as ready as it gets.
      const ok = opts.kept ? true : await appReady(opts.appHost, opts.appPort)
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      return res.end(JSON.stringify({ ok }))
    }

    if (!hostAllowed(req.headers.host, opts.publicPort)) {
      return refuse(res, 421, 'Wrong address', `This address is not one Tusk's Tomes answers on. Use http://localhost:${opts.publicPort}.`, req)
    }

    const cookieToken = parseCookies(req.headers.cookie).get(cookieName(opts.publicPort)) ?? null
    const queryToken = url.searchParams.get(TOKEN_PARAM)
    const method = (req.method ?? 'GET').toUpperCase()
    if (isFoundryDoor(method, req.url)) {
      // The website's own address goes through: Tomes decides by it.
      const { cookie: _cookie, ...headers } = req.headers
      return forward(req, res, { method, headers: { ...headers, host: `127.0.0.1:${opts.appPort}` } })
    }

    const decision = decideAccess({ cookieToken, queryToken, method }, isValid)

    if (decision === 'exchange') {
      if (!isValid(cookieToken)) console.log('[status] A browser signed in.')
      res.writeHead(302, {
        'set-cookie': `${cookieName(opts.publicPort)}=${opts.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
        location: afterSignIn(req.url ?? '/'),
        'cache-control': 'no-store',
      })
      return res.end()
    }
    if (decision !== 'allow' && method === 'GET' && req.url === FROM_FOUNDRY_PAGE) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(gatePage({ title: 'Opening', head: `<meta http-equiv="refresh" content="0;url=${FROM_FOUNDRY_AGAIN}">`, body: 'One moment.' }))
    }
    if (decision !== 'allow') {
      return refuse(res, 401, 'Sign in once', signInHint(opts.byLine), req, signInSteps(opts.byLine))
    }

    if (!SAFE_METHODS.has(method) && !originAllowed(req.headers.origin, opts.publicPort)) {
      return refuse(res, 403, 'Request refused', 'That request came from another website, so it was refused.', req)
    }

    if (opts.kept) {
      if (method === 'POST' && url.pathname === KEEP_PATH) {
        opts.keep()
        res.writeHead(303, { location: '/', 'cache-control': 'no-store' })
        return res.end()
      }
      let typed = new URLSearchParams()
      if (method === 'POST' && url.pathname === FOLDERS_PATH) {
        const read = await readBody(req, SETTINGS_BODY_LIMIT)
        if (read.body) typed = new URLSearchParams(read.body.toString('utf8'))
      }
      const { title, text, goOn } = keptElsewhere(opts.kept, opts.byLine)
      if (!wantsHtml(req)) return sendJson(res, { status: 503, body: { error: `${title}. ${text} ${goOn}` } })
      // Its button is pressed on this page only, never inside another one.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': KEPT_PAGE_POLICY })
      return res.end(keptElsewherePage(opts, typed, /windows/i.test(req.headers['user-agent'] ?? '')))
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

    forward(req, res, { method, headers: forwardHeaders(req.headers, opts.appPort), body })
  }

  /** Pass a request on to Tomes, and its answer back. */
  function forward(req, res, { method, headers, body = null }) {
    const upstream = http.request({
      host: opts.appHost,
      port: opts.appPort,
      method,
      path: stripToken(req.url ?? '/'),
      headers,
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
 * answers a first SIGTERM by putting its work away and exiting. If that takes
 * too long the gate asks again (which ends it at once, its handler being
 * one-shot), then kills as a last resort. Returns the timers.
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
 *  the computer. Everything else in the container is read-only, including the
 *  Input folder (/tomes/obsidian-vault), which compose mounts read-only. The
 *  folder for the second copy is there only when the owner named one. */
export function writableDirs(env) {
  const inside = env.GATE_KEPT_INSIDE === '1'
  return [
    '/tomes/Tusks-Tomes/Sessions',
    '/tomes/Tusks-Tomes/.diagnose',
    LORE_DIR,
    ...(inside ? [] : ['/tomes/tusks-vault']),
    ...(env.TUSKS_BACKUP_DIR ? [env.TUSKS_BACKUP_DIR] : []),
    '/tomes/home',
    '/models',
    '/tmp',
  ]
}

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
 *  uploaded recording into its temporary folder, and one stopped part way
 *  leaves the copy there; that folder is a volume here, so without this it
 *  would stay for good, unseen. Called before Tomes starts, when no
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

/** The line that starts and updates the published Tomes
 *  (kit/publish-package.sh writes the same one into its package). */
export const startLine = (tag = '') =>
  `docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start${tag} up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1`

/**
 * What the page needs to write that line for this install, its folders
 * included, or null where the line would not do. A launcher's install gets one
 * too: it is the same Tomes, so pasting it is all it takes to need no script.
 * Without the launchers' full addresses there is nothing to name; and on Linux
 * without Docker Desktop (compose.linux-engine.yaml) saved keys are sealed to
 * this computer's own network, which the line does not use.
 */
export function startFrom(env, { vaultDir = VAULT_DIR, hasCard = existsSync('/dev/nvidiactl') || existsSync('/dev/dxg') } = {}) {
  const text = (name) => (env[name] ?? '').trim()
  const byLine = text('TUSKS_START_LINE')
  if (!byLine && (!text('TUSKS_KIT_DIR_LABEL') || env.GATE_LISTEN === '127.0.0.1')) return null
  const inside = env.GATE_KEPT_INSIDE === '1'
  // Every launcher install names a place for notes, most with nothing in it.
  const notes = byLine || inside || !unreadableOrEmpty(vaultDir)
  return {
    startLine: byLine || startLine(hasCard ? ':gpu' : ''),
    byLine: Boolean(byLine),
    copyFolder: text('TUSKS_BACKUP_DIR_LABEL'),
    notesFolder: notes ? text('TUSKS_INPUT_DIR_LABEL') : '',
    outputFolder: inside ? '' : text('TUSKS_LORE_DIR_LABEL'),
    savedFolder: inside ? '' : text('TUSKS_SAVED_DIR_LABEL') || text('TUSKS_DIAGNOSE_DIR_LABEL').replace(/[^\\/]+$/, 'Sessions'),
  }
}
function unreadableOrEmpty(dir) {
  try {
    return readdirSync(dir).length === 0
  } catch {
    return true
  }
}

async function main() {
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

  const first = !existsSync(tokenFile)
  const inside = env.GATE_KEPT_INSIDE === '1'
  const byLine = Boolean(env.TUSKS_START_LINE)
  // Cancelling a sign-in link removes the token and leaves its folder: a new
  // token is made, but this is no first start and there may be work.
  const newInstall = !existsSync(path.dirname(tokenFile))
  const token = loadOrCreateToken(tokenFile)
  const kept = keptBefore(path.dirname(tokenFile), inside, newInstall) ?? (folderIsNew(LORE_DIR, { byLine, inside, newInstall }) ? 'other folder' : null)
  emptyFolder(path.join(os.tmpdir(), UPLOAD_FOLDER))

  let child = null
  let stopping = false
  const kitDir = env.TUSKS_KIT_DIR_LABEL ?? ''
  const block = (asking) => readyBlock(publicPort, { token: env.GATE_LOG_SIGNIN_LINK === '1' ? token : null, first, colour: !env.NO_COLOR, kitDir, byLine, asking })
  function startApp() {
    child = spawn(process.execPath, [appEntry], {
      cwd: appDir,
      stdio: ['inherit', 'pipe', 'pipe'],
      env: { ...env, NODE_ENV: 'production', PORT: String(appPort), TUSKS_HOST: appHost, TUSKS_STOP_HINT: byLine ? LINE_STOP_HINT : STOP_HINT },
    })
    const ready = block(null)
    relayLog(child.stdout, process.stdout, appPort, publicPort, ready)
    relayLog(child.stderr, process.stderr, appPort, publicPort, ready)
    // A launcher brings the subscription tools to the tested version after an
    // update. A pasted line has nobody else to do it; Tomes works meanwhile.
    if (byLine) spawn('tomes-fetch', ['refresh'], { stdio: 'inherit' }).on('error', () => {})
    child.on('exit', (code, signal) => {
      // A stop that was asked for is a clean exit. Anything else is reported
      // with a failing code, so Docker's restart policy brings Tomes back.
      if (stopping) process.exit(0)
      console.log(`[gate] Tusk's Tomes exited (${signal ?? code}); stopping the container`)
      process.exit(code ?? 1)
    })
  }

  for (const port of forwardPorts) startForward(port, forwardHost)

  const appVersion = readAppVersion(appDir)
  const identity = readBuildIdentity(env.BUILD_FILE ?? BUILD_FILE)
  // In the log, so a support file names the image even when nobody opened Settings.
  console.log(`[gate] Tusk's Tomes ${appVersion ?? '(version unknown)'}, build ${identity?.build ?? 'unknown'}, commit ${identity?.commit ?? 'unknown'}`)
  const opts = {
    token, publicPort, appHost, appPort, appVersion, inside, byLine, kept, kitDir,
    build: identity?.build ?? null,
    start: startFrom(env),
    lines: kept && byLine ? await import(pathToFileURL(path.join(appDir, 'dist-server/shared/lib/startLine.js')).href) : null,
    loreLabel: (env.TUSKS_LORE_DIR_LABEL ?? '').trim(),
    inputLabel: (env.TUSKS_INPUT_DIR_LABEL ?? '').trim(),
    keep() {
      keepFromNowOn(path.dirname(tokenFile), inside)
      opts.kept = null
      startApp()
    },
  }
  createGateServer(opts).listen(listenPort, env.GATE_LISTEN ?? '0.0.0.0')
  if (kept) console.log(block(keptElsewhere(kept, byLine)))
  else startApp()

  const stop = () => {
    if (stopping) return
    stopping = true
    if (child) requestStop(child)
    else process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // `--print-token` is how the launcher signs the browser in
  // (`docker compose exec tomes node /tomes/gate/gate.mjs --print-token`).
  // `--check-writable` prints each folder Tomes cannot save into, one per
  // line, and exits 1 when there is any.
  if (process.argv.includes('--print-token')) console.log(loadOrCreateToken(tokenFilePath(process.env)))
  else if (process.argv.includes('--check-writable')) {
    const refused = unwritableDirs(writableDirs(process.env))
    for (const dir of refused) console.log(dir)
    process.exit(refused.length ? 1 : 0)
  } else main()
}
