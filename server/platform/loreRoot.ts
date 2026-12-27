// Where the Tusk's Lore folder is, and where Tomes keeps its work inside it.
//
// The lore folder is the user's home for everything Tomes produces: the
// campaign lore it grounds against, the chronicles it writes, the cleaned
// transcripts and the saved-chronicle library. Tusk's Vault reads the same
// folder. The user picks it (any folder, a Google Drive one included) from
// the Tome of Lore tab; it has no fixed name. App settings stay in the
// platform config directory.
//
// Resolution order:
//   1. $TUSKS_LORE_DIR: the folder an install names for itself (the Docker
//      image's mount, a cloud drive mount). Tomes sets it up the first time
//      it sees it, because naming it is the choice.
//   2. The folder chosen in the app ({configDir}/lore-location.json).
//
// A chosen directory counts as a lore folder only while it holds a
// `tusks-lore.json` marker with a numeric version, so a stale choice never
// sends Tomes' writes into a folder the user did not set up.
//
// Installs from before the folder was picked found it by its name, next to
// the repository (../Tusks-Lore). While nothing has ever been chosen, such a
// folder is recorded once as the chosen one (adoptLegacySibling), so those
// installs keep their folder and can move it like any other choice.
//
// Lives in platform rather than in the lore feature because the chronicle
// library resolves its directory through it, and the lore feature already
// depends on the library (for the .docx renderer).

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { configDir } from './appData.js'
import { createDocumentStore } from './documentStore.js'
import { repoRoot } from './repoRoot.js'
import { NOT_LORE_MARKER_FILENAME } from '../../shared/contracts/browserFolder.js'

export const LORE_MARKER_FILENAME = 'tusks-lore.json'
export const LORE_MARKER_VERSION = 1
/** Where installs from before the folder was picked kept it, beside the
 *  repository. Read only by adoptLegacySibling. */
const LEGACY_SIBLING_NAMES = ['Tusks-Lore', 'tusks-lore', 'tusks_lore']

/** Finished chronicles (.docx), one folder per campaign. */
export const LORE_SESSIONS_SUBDIR = 'Sessions'
/** Cleaned transcripts (.md), one folder per campaign, kept apart from the
 *  chronicles so each kind of file is easy to find. */
export const LORE_TRANSCRIPTS_SUBDIR = 'Transcripts'
/** Every saved session as an Obsidian note (.md), one folder per campaign. */
export const LORE_NOTES_SUBDIR = 'Obsidian notes'
/** Tomes' own working data inside the lore folder (the saved-chronicle
 *  library). A dot-folder: Vault skips it when indexing, and it keeps the
 *  machine-readable records out of the way of the readable files. */
export const LORE_APP_SUBDIR = '.tomes'

export type LoreMarker = {
  version: number
  /** ISO timestamp when the marker was written. */
  createdAt: string
  /** Optional human-readable note for the user's own reference. */
  notes?: string
}

export type LoreRootSource = 'env' | 'chosen'

export type ResolvedLoreRoot = {
  /** The lore folder, or null when none was found. */
  root: string | null
  source: LoreRootSource | 'none'
  /** A folder is set and can't be used now: what was saved there is not gone. */
  away?: true
  /** Why a configured location was passed over, for the UI. */
  notes: string[]
}

export async function readLoreMarker(dir: string): Promise<LoreMarker | null> {
  try {
    const raw = await fs.readFile(path.join(dir, LORE_MARKER_FILENAME), 'utf8')
    const parsed = JSON.parse(raw) as Partial<LoreMarker>
    if (typeof parsed.version !== 'number') return null
    return {
      version: parsed.version,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      notes: typeof parsed.notes === 'string' ? parsed.notes : undefined,
    }
  } catch {
    return null
  }
}

export async function isLoreFolder(dir: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dir)
    if (!stat.isDirectory()) return false
  } catch {
    return false
  }
  return (await readLoreMarker(dir)) !== null
}

// ---------------------------------------------------------------------------
// The location chosen in the app.
// ---------------------------------------------------------------------------

export type LoreLocationDoc = {
  /** Absolute path of the lore folder the user chose. Absent = not chosen. */
  path?: string
}

export function loreLocationFile(): string {
  return path.join(configDir(), 'lore-location.json')
}

function sanitizeLocation(input: unknown): LoreLocationDoc {
  const raw = (input ?? {}) as { path?: unknown }
  if (typeof raw.path !== 'string') return {}
  const p = raw.path.trim()
  // Only an absolute path is meaningful here; anything else in a hand-edited
  // file is dropped rather than resolved against an arbitrary working dir.
  if (!p || !path.isAbsolute(p) || p.includes('\0')) return {}
  return { path: p }
}

const locationStore = createDocumentStore<LoreLocationDoc>({
  file: loreLocationFile,
  seed: () => ({}),
  sanitize: sanitizeLocation,
  // Reading an absent file must not create one: "nothing chosen" is the
  // default, and the file only appears when the user picks a folder.
  persistSeedOnRead: false,
})

export async function readChosenLorePath(): Promise<string | null> {
  return (await locationStore.load()).path ?? null
}

/** True once a choice has ever been recorded. Forgetting a folder leaves the
 *  file in place with no path, so a forgotten folder is never adopted again. */
async function choiceEverMade(): Promise<boolean> {
  try {
    await fs.access(loreLocationFile())
    return true
  } catch {
    return false
  }
}

/** Remember the chosen lore folder, or forget it with null. */
export async function writeChosenLorePath(p: string | null): Promise<void> {
  await locationStore.save(p ? sanitizeLocation({ path: p }) : {})
}

// ---------------------------------------------------------------------------
// Resolution.
// ---------------------------------------------------------------------------

/** Installs from before the folder was picked: while no choice has ever been
 *  recorded, a lore folder beside the repository becomes the chosen one, once.
 *  Only a folder holding the marker is adopted, as before. */
async function adoptLegacySibling(root: string): Promise<string | null> {
  if (await choiceEverMade()) return null
  const parent = path.dirname(root)
  for (const name of LEGACY_SIBLING_NAMES) {
    if (!(await isLoreFolder(path.join(parent, name)))) continue
    const candidate = path.join(parent, await onDiskName(parent, name))
    await writeChosenLorePath(candidate)
    return candidate
  }
  return null
}

/** The entry's name as the disk spells it. On a case-blind disk (Windows,
 *  macOS) the probe `Tusks-Lore` also finds a `tusks-lore` folder; the choice
 *  records the real spelling, as a case-sensitive disk (Docker) already does. */
async function onDiskName(parent: string, name: string): Promise<string> {
  const entries = await fs.readdir(parent).catch(() => [] as string[])
  if (entries.includes(name)) return name
  return entries.find((e) => e.toLowerCase() === name.toLowerCase()) ?? name
}

/** Find the lore folder. The optional `repoRoot` anchors the one-time
 *  adoption of an older install's folder (tests use an isolated tree);
 *  production callers omit it. */
export async function resolveLoreRoot(opts?: { repoRoot?: string }): Promise<ResolvedLoreRoot> {
  const root = opts?.repoRoot ?? repoRoot()
  const notes: string[] = []

  // What stands in for a folder that is set and missing holds none of its work.
  let away: { away?: true } = {}
  const envDir = process.env.TUSKS_LORE_DIR?.trim()
  if (envDir) {
    const abs = path.isAbsolute(envDir) ? envDir : path.resolve(root, envDir)
    if (await isLoreFolder(abs)) return { root: abs, source: 'env', notes }
    if (await isDirectory(abs)) {
      try {
        await initialiseLoreFolder(abs)
        return { root: abs, source: 'env', notes }
      } catch (err) {
        // A mount Tomes cannot write (read-only, another owner) is reported,
        // and Tomes carries on as if no lore folder were set.
        notes.push(
          `TUSKS_LORE_DIR points at "${abs}", but Tomes can't write there (${(err as Error).message}). ` +
            `Check the folder's permissions.`,
        )
      }
    } else {
      notes.push(
        `TUSKS_LORE_DIR points at "${abs}", which doesn't exist or isn't a folder. ` +
          `Fix the path, or choose a folder here.`,
      )
    }
  }

  if (envDir) away = { away: true }

  const chosen = await readChosenLorePath().catch(() => {
    away = { away: true }
    return null
  })
  if (chosen) {
    if (await isLoreFolder(chosen)) return { root: chosen, source: 'chosen', ...away, notes }
    notes.push(
      `The lore folder you chose, "${chosen}", can't be reached or has no ${LORE_MARKER_FILENAME} marker. ` +
        `If it lives in a synced drive, check the drive is connected, or choose the folder again.`,
    )
    return { root: null, source: 'none', away: true, notes }
  }

  // An install that names its own folder (TUSKS_LORE_DIR) never has a
  // neighbouring folder adopted behind it, even while that folder is missing.
  const adopted = envDir ? null : await adoptLegacySibling(root).catch(() => null)
  if (adopted) return { root: adopted, source: 'chosen', ...away, notes }

  notes.push(
    `No lore folder chosen yet. Choose the folder Tusk's Tomes saves into and Tusk's Vault reads, ` +
      `for example one in Google Drive.`,
  )
  return { root: null, source: 'none', ...away, notes }
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory()
  } catch {
    return false
  }
}

/** Write the marker and the Sessions subfolder into `target`, creating it.
 *  Never overwrites an existing marker, so a second call is a no-op. */
export async function initialiseLoreFolder(target: string): Promise<void> {
  await fs.mkdir(path.join(target, LORE_SESSIONS_SUBDIR), { recursive: true })
  const markerPath = path.join(target, LORE_MARKER_FILENAME)
  try {
    await fs.access(markerPath)
  } catch {
    const marker: LoreMarker = {
      version: LORE_MARKER_VERSION,
      createdAt: new Date().toISOString(),
      notes:
        "Shared lore folder for Tusk's Tomes (chronicles, cleaned transcripts, saved runs) and Tusk's Vault (lore/chronicle indexing).",
    }
    await fs.writeFile(markerPath, JSON.stringify(marker, null, 2), 'utf8')
  }
}

// ---------------------------------------------------------------------------
// Tomes' layout inside the lore folder.
// ---------------------------------------------------------------------------

export function loreLibraryDir(loreRoot: string): string {
  return path.join(loreRoot, LORE_APP_SUBDIR, 'chronicle-library')
}

export function loreTranscriptsDir(loreRoot: string): string {
  return path.join(loreRoot, LORE_TRANSCRIPTS_SUBDIR)
}

/** Drop the not-lore marker into `dir` (created if missing) unless one is
 *  already there. Lore indexers skip the directory holding it and
 *  everything below it. Never overwrites, so a user's edit survives. */
export async function ensureNotLoreMarker(dir: string, note: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  await fs
    .writeFile(path.join(dir, NOT_LORE_MARKER_FILENAME), note, { flag: 'wx' })
    .catch(() => undefined)
}
