// Start Tusk's Tomes the way the launchers do: from a production build.
//
// Start_Tusks_Tomes.bat and start.sh run this instead of `npm run dev`. The
// dev server compiles every file on request and sends the browser about 300
// separate modules plus React's slower debug build; the built app is one
// bundle the browser opens about three times sooner, and the server is ready
// in a fraction of a second. Nothing in the app depends on which mode it
// runs in.
//
// The build is made only when it is missing or older than anything it is
// made from (the code, the lockfile, the build config and any .env file,
// whose PAID_ and VITE_ values the build bakes in). So the first start after
// setup or an update builds once; every start after that goes straight to
// the app. It is also made again when the app's version is not the one that
// was built: files unpacked from a ZIP carry the date the release was made,
// which can be older than the build already here. If the build fails, the app starts on the dev server instead, so
// a build problem never stops someone opening it.
//
// TUSKS_DEV_SERVER=1 keeps the dev server (hot reload) for development.

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/** What the build is made from. Folders are walked; files are optional. */
export const BUILD_INPUT_DIRS = ['src', 'server', 'shared', 'public']
export const BUILD_INPUT_FILES = [
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.server.json',
  'tsconfig.server.build.json',
  'components.json',
  '.env',
  '.env.local',
  '.env.production',
  '.env.production.local',
]
/** Written after a successful build: the version it was made from. Its mtime
 *  is when the build finished. */
export const BUILD_STAMP = path.join('dist', '.tusks-build')
/** The two things `npm start` needs. */
export const BUILD_OUTPUTS = [path.join('dist', 'index.html'), path.join('dist-server', 'server', 'index.js')]

async function mtimeOrNull(file) {
  try {
    return (await fs.stat(file)).mtimeMs
  } catch {
    return null
  }
}

/** Newest mtime of any file under `dir`, or 0 when it does not exist. */
async function newestUnder(dir) {
  let newest = 0
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      newest = Math.max(newest, await newestUnder(full))
    } else if (entry.isFile()) {
      newest = Math.max(newest, (await mtimeOrNull(full)) ?? 0)
    }
  }
  return newest
}

/** The version in package.json, or null when it can't be read. */
async function appVersion(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version ?? null
  } catch {
    return null
  }
}

/** Why the build has to be made, or null when the one on disk is current. */
export async function buildNeeded(root) {
  for (const out of BUILD_OUTPUTS) {
    if ((await mtimeOrNull(path.join(root, out))) === null) return `${out} is missing`
  }
  const stamp = await mtimeOrNull(path.join(root, BUILD_STAMP))
  if (stamp === null) return 'no record of a finished build'
  const version = await appVersion(root)
  if (version && (await fs.readFile(path.join(root, BUILD_STAMP), 'utf8')).trim() !== version) {
    return 'the build here is from another version'
  }
  let newest = 0
  for (const dir of BUILD_INPUT_DIRS) newest = Math.max(newest, await newestUnder(path.join(root, dir)))
  for (const file of BUILD_INPUT_FILES) newest = Math.max(newest, (await mtimeOrNull(path.join(root, file))) ?? 0)
  return newest > stamp ? 'the app has changed since it was last built' : null
}

const startedAt = Date.now()
const elapsed = () => `+${((Date.now() - startedAt) / 1000).toFixed(1)}s`

/** One launcher line, in the same shape as the server's numbered steps, so
 *  the window always shows what is happening and how long it has taken. */
function say(text) {
  console.log(`  [start] ${elapsed()} ${text}`)
}

/** Run an npm script with this console, resolving with its exit code. The
 *  script names are the fixed strings below, never input. With `heartbeat`,
 *  a line every few seconds says the step is still going, for steps (the
 *  type check in the build) that are otherwise silent for a while. */
function npm(script, { env = process.env, heartbeat = null } = {}) {
  return new Promise((resolve) => {
    const opts = { cwd: ROOT, env, stdio: 'inherit' }
    // Windows runs npm through its npm.cmd shim, which needs a shell; one
    // command string avoids Node's warning about shell arguments.
    // AUDIT: `script` is only ever 'dev', 'build' or 'start' (literals in main()), never input.
    const child =
      process.platform === 'win32'
        ? spawn(`npm run ${script}`, { ...opts, shell: true })
        : spawn('npm', ['run', script], opts)
    const timer = heartbeat ? setInterval(() => say(`still ${heartbeat}…`), 5000) : null
    const done = (code) => {
      if (timer) clearInterval(timer)
      resolve(code)
    }
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)))
    child.on('error', () => done(1))
  })
}

async function main() {
  if (process.env.TUSKS_DEV_SERVER === '1') {
    say('TUSKS_DEV_SERVER=1: starting the development server (hot reload)')
    process.exit(await npm('dev'))
  }
  say('checking whether the app needs preparing')
  const reason = await buildNeeded(ROOT)
  if (reason) {
    say(`preparing the app: ${reason}`)
    console.log('          This happens once after setup or an update and can take up to a')
    console.log('          minute. Later starts skip it.\n')
    const code = await npm('build', { heartbeat: 'preparing the app' })
    if (code !== 0) {
      console.warn(
        '\n  ! The build did not finish, so the app is starting on the development server instead.\n' +
          '    It works the same way, just opens more slowly. The lines above say what went wrong.\n',
      )
      process.exit(await npm('dev'))
    }
    await fs.writeFile(path.join(ROOT, BUILD_STAMP), `${await appVersion(ROOT)}\n`, 'utf8')
    say('the app is prepared')
  } else {
    say('the app is already prepared')
  }
  say('starting the server')
  process.exit(await npm('start'))
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntry) {
  main().catch((err) => {
    console.error('[start] could not start the app:', err)
    process.exit(1)
  })
}
