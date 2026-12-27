// Runs before every test file. The app finds its settings, data and cache from
// the user's own folders, so a test that does not point somewhere else would
// read and overwrite a real install's. Here those folders are throwaway ones,
// and a test file that leaves anything in them fails.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, vi } from 'vitest'

const root = mkdtempSync(path.join(tmpdir(), 'tomes-test-home-'))
// Linux reads the XDG names, Windows the two AppData ones, macOS only HOME.
for (const name of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'APPDATA', 'LOCALAPPDATA']) {
  process.env[name] = path.join(root, name)
}
if (process.platform === 'darwin') process.env.HOME = root
// Folders a developer may have chosen for their own install.
for (const name of ['TUSKS_SESSIONS_DIR', 'TUSKS_BACKUP_DIR', 'TUSKS_INPUT_DIR', 'TUSKS_LORE_DIR', 'TUSKS_VAULT_DIR']) {
  delete process.env[name]
}

// With no record of a choice the app takes a Tusks-Lore folder beside the
// checkout as the user's lore, and a test would write into it. Tests look beside
// a checkout that isn't there. One that names its own, or sets TUSKS_LORE_DIR,
// is left alone.
vi.mock('../platform/loreRoot.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../platform/loreRoot.js')>()
  const nowhere = { repoRoot: path.join(tmpdir(), 'tomes-test-no-checkout', 'app') }
  return {
    ...real,
    resolveLoreRoot: (opts?: { repoRoot?: string }) =>
      real.resolveLoreRoot(opts ?? (process.env.TUSKS_LORE_DIR ? undefined : nowhere)),
  }
})

afterAll(() => {
  const written = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name))
    // The app's own folders only: a program a test starts may keep a cache of
    // its own beside them.
    .filter((file) => file.includes('tusks-tomes'))
    .map((file) => path.relative(root, file))
  rmSync(root, { recursive: true, force: true })
  if (written.length) {
    throw new Error(
      `This test file wrote into the app's own folders, which on a real computer are the user's: ${written.join(', ')}. ` +
        'Mock the folder in the test (see server/platform/appData.ts).',
    )
  }
})
