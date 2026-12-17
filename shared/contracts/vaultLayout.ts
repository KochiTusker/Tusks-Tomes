// The vault layout file: which role each folder of an Obsidian vault plays.
//
// Tusk's Tomes writes it after a vault map pass (the AI gives each folder a
// role alongside its purpose), and both Tusk's Tomes and Tusk's Vault read it
// back, so neither app needs folder names like `13 - Planning` written into
// its code to read a vault laid out its own way. It sits at the root of the
// Tusk's Lore folder (never inside the vault, which both apps read strictly
// read-only), named with a leading dot so neither app's lore loader takes it
// for lore.
//
// The format is a contract between two repositories; Tusk's Vault records
// the same rules in its decision 0009. Version 1:
//
//   { version: 1, writtenBy: "tusks-tomes", builtAt: "<ISO time>",
//     roles: { "<vault-relative folder>": "canon" | "session-log" | "reference" | "exclude" },
//     coreNotes?: ["<vault-relative note path>"] }
//
// Tusk's Tomes honours the file only while its `builtAt` equals that of the
// vault map it keeps for the current vault, so another vault's layout, or
// one left behind by an older map, is ignored. Tusk's Vault cannot see that
// map and reads the file as it is.
//
// Keys use POSIX separators with no leading or trailing slash. The longest
// key that equals a note's folder, or is a whole-segment prefix of it, gives
// the note its role. A missing, unparseable or wrong-version file means the
// apps behave exactly as they did before the file existed.
//
// Isomorphic: the server reads and writes the file, the client applies the
// roles during lore retrieval.

/** Role a folder plays. */
export type FolderRole =
  /** In-world canon: NPCs, locations, factions, deities, plot threads. */
  | 'canon'
  /** Per-session write-ups. Only the most recent is kept for continuity. */
  | 'session-log'
  /** Craft advice, inspiration, third-party material. Not in-world. */
  | 'reference'
  /** Scaffolding, templates, planning, superseded material. Not read as lore. */
  | 'exclude'

export const FOLDER_ROLES: readonly FolderRole[] = ['canon', 'session-log', 'reference', 'exclude']

export function isFolderRole(value: unknown): value is FolderRole {
  return typeof value === 'string' && (FOLDER_ROLES as readonly string[]).includes(value)
}

/** The file's name, at the root of the Tusk's Lore folder. */
export const VAULT_LAYOUT_FILENAME = '.tusks-vault-layout.json'
export const VAULT_LAYOUT_VERSION = 1

/** The layout file as both apps read it. */
export type VaultLayout = {
  version: 1
  writtenBy: string
  builtAt: string
  /** Vault-relative folder → role. */
  roles: Record<string, FolderRole>
  /** Notes always given to the phases, whatever the transcript mentions. */
  coreNotes?: string[]
}

// The same bounds Tusk's Vault's reader applies, so a file one app accepts
// the other accepts too.
const MAX_ROLES = 200
const MAX_CORE_NOTES = 50
const MAX_PATH = 160

/** A vault-relative path in the form keys must take, or null when it can't
 *  be one: empty, absolute, over 160 characters, or with an empty, `.` or
 *  `..` segment. Backslashes become slashes. */
export function cleanVaultRelPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const slashed = value.trim().replace(/\\/g, '/')
  // An absolute path (`/x`, `C:/x`) is never vault-relative. A trailing
  // slash is only a spelling of the same folder.
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) return null
  const p = slashed.replace(/\/+$/, '')
  if (!p || p.length > MAX_PATH || p.includes('\0')) return null
  if (p.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return null
  return p
}

/** Coerce an untrusted value (the file on disk) into a layout. A bad entry
 *  is dropped on its own; anything that is not a version 1 layout object
 *  is null, which callers treat exactly as no file. */
export function sanitizeVaultLayout(raw: unknown): VaultLayout | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.version !== VAULT_LAYOUT_VERSION) return null
  if (!r.roles || typeof r.roles !== 'object' || Array.isArray(r.roles)) return null
  const roles: Record<string, FolderRole> = {}
  let count = 0
  for (const [key, role] of Object.entries(r.roles as Record<string, unknown>)) {
    if (count >= MAX_ROLES) break
    const folder = cleanVaultRelPath(key)
    if (!folder || !isFolderRole(role)) continue
    roles[folder] = role
    count++
  }
  const coreNotes = (Array.isArray(r.coreNotes) ? r.coreNotes : [])
    .map(cleanVaultRelPath)
    .filter((p): p is string => p !== null)
    .slice(0, MAX_CORE_NOTES)
  return {
    version: VAULT_LAYOUT_VERSION,
    writtenBy: typeof r.writtenBy === 'string' ? r.writtenBy.slice(0, MAX_PATH) : '',
    builtAt: typeof r.builtAt === 'string' ? r.builtAt.slice(0, MAX_PATH) : '',
    roles,
    ...(coreNotes.length ? { coreNotes } : {}),
  }
}

/** True when `key` names `folder` itself or a folder above it, segment by
 *  segment: `Lore` covers `Lore/NPCs`, never `Lore Archive`. */
function covers(key: string, folder: string): boolean {
  return folder === key || folder.startsWith(`${key}/`)
}

/** The role of a folder: the longest key that covers it, or undefined. */
export function roleForFolder(
  roles: Readonly<Record<string, FolderRole>> | undefined,
  folder: string,
): FolderRole | undefined {
  if (!roles) return undefined
  const f = folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  let best: string | undefined
  for (const key of Object.keys(roles)) {
    if (covers(key, f) && (best === undefined || key.length > best.length)) best = key
  }
  return best === undefined ? undefined : roles[best]
}

/** The role of a note, from the folder it sits in. Notes at the vault root
 *  have no role: the format has no root key. */
export function roleForNote(
  roles: Readonly<Record<string, FolderRole>> | undefined,
  notePath: string,
): FolderRole | undefined {
  const parts = notePath.replace(/\\/g, '/').split('/')
  if (parts.length < 2) return undefined
  return roleForFolder(roles, parts.slice(0, -1).join('/'))
}

/** The folders a layout keeps out of the lore entirely. */
export function excludedFolders(layout: VaultLayout): string[] {
  return Object.entries(layout.roles)
    .filter(([, role]) => role === 'exclude')
    .map(([folder]) => folder)
    .sort()
}
