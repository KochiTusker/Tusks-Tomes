// The vault map: an AI-written guide to how an Obsidian vault is organised.
//
// After a re-index the server reads the vault's STRUCTURE only (folder names,
// note titles, frontmatter keys, a few section headings; never note bodies)
// and the client hands that to the active AI provider, which writes a map:
// what each folder is for, how sessions are numbered, which heading
// summarises a session, and when each kind of note is worth consulting.
// The audit and chronicle phases put the map ahead of the lore in every chunk
// prompt, so the model knows where in the vault to look before it reads it.
//
// The map is regenerated only when the vault's shape changes, so the
// fingerprint covers the folder set and the note-type set, not counts or
// titles: writing up a new session note does not cost an AI call.
//
// The map also gives each folder a role (canon, session log, reference,
// exclude). Those roles leave Tomes as the vault layout file
// (shared/contracts/vaultLayout.ts), which both Tomes and Tusk's Vault read
// to decide which folders are lore and how to weigh them.
//
// Isomorphic: the server stores and sanitises maps, the client builds the
// request from a structure and renders the map into prompts.

import { isWithin } from './folderChoices.js'
import {
  cleanVaultRelPath,
  isFolderRole,
  VAULT_LAYOUT_VERSION,
  type FolderRole,
  type VaultLayout,
} from './vaultLayout.js'

/** One folder of the vault, as the map pass sees it. */
export type VaultFolderShape = {
  /** Vault-relative folder path (POSIX separators, at most two segments).
   *  `(root)` for notes at the vault root. */
  path: string
  noteCount: number
  /** A handful of note titles (filenames without `.md`). */
  sampleTitles: string[]
  /** The most common section headings across a few of the folder's notes. */
  headings: string[]
  /** How many smaller folders in it are described with it. */
  joined?: number
}

/** Everything the map pass is allowed to see. Built read-only on the server;
 *  never contains note body text. */
export type VaultStructure = {
  noteCount: number
  /** Notes that declare an `aliases:` field. */
  aliasNoteCount: number
  /** Sorted by path. */
  folders: VaultFolderShape[]
  /** Every one of them, also those described with the folder they are in. */
  folderPaths: string[]
  /** Values of the `type:` frontmatter field, most common first. */
  noteTypes: Array<{ type: string; count: number }>
  /** Frontmatter keys observed across notes, most common first. */
  frontmatterKeys: Array<{ key: string; count: number }>
}

/** The AI-written map. Every field is bounded by sanitizeVaultMap. */
export type VaultMap = {
  /** `role` is absent on maps written before roles existed, and wherever the
   *  model gave none or an unknown one. */
  folders: Array<{ path: string; purpose: string; consultWhen: string; role?: FolderRole }>
  /** How session notes are numbered and named, in a sentence. Empty when the
   *  vault has no session notes. */
  sessionNumbering: string
  /** The section heading that summarises a session note, verbatim, or ''. */
  sessionSummaryHeading: string
  /** One row per kind of note (usually a `type:` value). */
  noteKinds: Array<{ kind: string; consultWhen: string }>
}

/** A map as stored on disk, with the structure fingerprint it was written for. */
export type StoredVaultMap = {
  fingerprint: string
  builtAt: string
  map: VaultMap
  /** The folders the user left out as it was written: it says nothing of them. */
  leftOut?: string[]
  /** Of those, the ones left out before the user said so. */
  excluded?: string[]
}

/** Answer of GET /api/input-folder/vault-map. */
export type VaultMapStatus = {
  structure: VaultStructure
  fingerprint: string
  map: StoredVaultMap | null
  /** True when there is no map, or it was written for a different shape. */
  stale: boolean
}

/** Id of the synthetic lore document that carries the map. /api/lore/documents
 *  puts it first; the phases lift it out and place it ahead of the lore. */
export const VAULT_MAP_DOC_ID = '__vault-map__'

const MAX_FOLDERS = 60
const MAX_KINDS = 30
const MAX_PATH = 160
const MAX_SENTENCE = 300

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

/** Coerce an untrusted value (a model's JSON, a request body, a file on disk)
 *  into a bounded VaultMap. Returns null when nothing usable is left. */
export function sanitizeVaultMap(raw: unknown): VaultMap | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const folders = (Array.isArray(r.folders) ? r.folders : [])
    .map((f) => {
      const o = (f ?? {}) as Record<string, unknown>
      const role = typeof o.role === 'string' ? o.role.trim().toLowerCase() : undefined
      return {
        path: clean(o.path, MAX_PATH),
        purpose: clean(o.purpose, MAX_SENTENCE),
        consultWhen: clean(o.consultWhen, MAX_SENTENCE),
        ...(isFolderRole(role) ? { role } : {}),
      }
    })
    .filter((f) => f.path && (f.purpose || f.consultWhen))
    .slice(0, MAX_FOLDERS)
  const noteKinds = (Array.isArray(r.noteKinds) ? r.noteKinds : [])
    .map((k) => {
      const o = (k ?? {}) as Record<string, unknown>
      return { kind: clean(o.kind, MAX_PATH), consultWhen: clean(o.consultWhen, MAX_SENTENCE) }
    })
    .filter((k) => k.kind && k.consultWhen)
    .slice(0, MAX_KINDS)
  const sessionNumbering = clean(r.sessionNumbering, MAX_SENTENCE)
  const sessionSummaryHeading = clean(r.sessionSummaryHeading, MAX_PATH).replace(/^#+\s*/, '')
  if (folders.length === 0 && noteKinds.length === 0 && !sessionNumbering) return null
  return { folders, sessionNumbering, sessionSummaryHeading, noteKinds }
}

/** Render a map as the plain-text block the phases put ahead of the lore.
 *  `excludeDirs` are the folders the note walk skipped: their notes never
 *  reach the phases, so the map does not describe them either. */
export function renderVaultMap(map: VaultMap, excludeDirs: readonly string[] = []): string {
  const lines: string[] = [
    'How this campaign vault is organised. Use it to decide which notes below are worth reading for this part of the session.',
  ]
  const folders = map.folders.filter((f) => !excludeDirs.some((d) => isWithin(f.path, d)))
  if (folders.length > 0) {
    lines.push('', 'Folders:')
    for (const f of folders) {
      const parts = [f.purpose, f.consultWhen ? `Consult when ${lowerFirst(f.consultWhen)}` : '']
      lines.push(`- ${f.path}: ${parts.filter(Boolean).join(' ')}`)
    }
  }
  if (map.sessionNumbering || map.sessionSummaryHeading) {
    lines.push('', 'Sessions:')
    if (map.sessionNumbering) lines.push(`- Numbering: ${map.sessionNumbering}`)
    if (map.sessionSummaryHeading) {
      lines.push(`- The "${map.sessionSummaryHeading}" heading in a session note summarises that session.`)
    }
  }
  if (map.noteKinds.length > 0) {
    lines.push('', 'Kinds of note:')
    for (const k of map.noteKinds) lines.push(`- ${k.kind}: consult when ${lowerFirst(k.consultWhen)}`)
  }
  return lines.join('\n')
}

/** The layout file a map implies, for the folders the scan actually saw.
 *
 * - A role is kept only for a folder in `scannedFolders`, spelled exactly as
 *   the scan saw it, so a mis-cased or invented path (or one deeper than the
 *   scan reports) never becomes a key.
 * - A scanned folder the model gave no role, but that `defaultExcludes` (the
 *   built-in list) covers, is written as `exclude`: a model that skips a row,
 *   or a vault with more folders than the map holds, must not turn template
 *   and planning folders into lore.
 * - A folder is not excluded over one in it that the model gave another role, nor
 *   over one that was only described with it (`joined`): that would take out
 *   notes the model never said it of.
 * - The `(root)` row has no key in the format and is left out.
 *
 * Null when the model gave no role at all (a map written before roles
 * existed), so no file is written and both apps keep their built-in lists. */
export function layoutFromMap(
  map: VaultMap,
  builtAt: string,
  scannedFolders: readonly string[],
  defaultExcludes: readonly string[],
  joined: readonly string[] = [],
): VaultLayout | null {
  const scanned = new Set(scannedFolders.filter((f) => f !== '(root)' && cleanVaultRelPath(f) === f))
  const roles: Record<string, FolderRole> = {}
  for (const f of map.folders) {
    if (f.role && scanned.has(f.path)) roles[f.path] = f.role
  }
  if (Object.keys(roles).length === 0) return null
  for (const [folder, role] of Object.entries(roles)) {
    const inside = (f: string) => f !== folder && isWithin(f, folder)
    const mixed = joined.some(inside) || Object.entries(roles).some(([f, other]) => inside(f) && other !== 'exclude')
    if (role === 'exclude' && mixed) delete roles[folder]
  }
  for (const folder of scanned) {
    if (roles[folder]) continue
    if (defaultExcludes.some((d) => isWithin(folder, d))) roles[folder] = 'exclude'
  }
  return { version: VAULT_LAYOUT_VERSION, writtenBy: 'tusks-tomes', builtAt, roles }
}

function lowerFirst(s: string): string {
  return s.replace(/^Consult when\s+/i, '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())
}
