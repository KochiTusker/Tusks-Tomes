// Read-only adapter: Obsidian vault → canonical AliasIndex.
//
// Maps an Obsidian vault's one-note-per-entity convention onto the same
// AliasIndex shape the pipeline already consumes (shared/contracts/aliasIndex.ts),
// so the downstream grounding code (shared/engine/lore/aliasMatch.ts) is unchanged.
//
// Primary path: read `_system/entity-index.json` — a curated, typed,
// alias-bearing entity list the vault maintains. Each entry already carries
// { name, aliases[], type, path }, so we get canonical name, aliases, type,
// and source file for free.
//
// Fallback path: when there's no entity-index.json, walk `.md` notes and read
// each note's top-level YAML frontmatter (`type:`, `aliases:`) — the Obsidian
// flat-per-note convention, distinct from the Tusks-Lore nested `entities:`
// block that aliasIndex.ts parses.
//
// STRICTLY READ-ONLY: this module never writes into the vault. Any derived
// index is persisted by the caller into the app's cacheDir, never vaultPath.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  assembleIndex,
  type AliasIndex,
  type EntityRecord,
  type EntityType,
} from '../../../../../shared/contracts/aliasIndex.js'
import { EVERY, isWithin } from '../../../../../shared/contracts/folderChoices.js'
import { excludedFolders, type VaultLayout } from '../../../../../shared/contracts/vaultLayout.js'
import { CAMPAIGN_FOLDER_FILENAME } from '../../../../../shared/contracts/campaignFolder.js'
import { isCampaignFolder } from '../../../../platform/campaignFolders.js'
import { parseInlineList } from '../inlineList.js'
import { frontmatterNicknames, nicknamesIn } from '../nicknames.js'
import { sectionUnder } from '../../../../../shared/contracts/loreCards.js'
import { NOT_LORE_MARKER_FILENAME } from '../../../../../shared/contracts/browserFolder.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'

export const ENTITY_INDEX_RELPATH = '_system/entity-index.json'

/** Folders never read as lore, whatever the vault layout file says: graphify
 *  writes its derived graph here when the user runs a build into the vault,
 *  which is tooling output, not lore. Dot folders (`.obsidian`, `.trash`) are
 *  always skipped by the walk itself. */
export const VAULT_ALWAYS_SKIP_DIRS: readonly string[] = ['graphify-out']

/** Folders that hold meta/scaffolding, not lore entities, in the vault this
 *  app was first built against. Excluded from the note walk until the lore
 *  folder's vault layout file (shared/contracts/vaultLayout.ts) names at
 *  least one excluded folder; from then on its `exclude` roles take their place.
 *  Vault-relative path prefixes (POSIX separators). */
export const VAULT_EXCLUDE_DIRS: readonly string[] = [
  '_system',
  'Templates',
  '.obsidian',
  '.trash',
  '_MOCs',
  '13 - Planning',
  '14 - Ideas',
  ...VAULT_ALWAYS_SKIP_DIRS,
]

/** The folders the note walk skips: the layout's excluded folders when the
 *  layout names at least one, the built-in list otherwise. A layout with no
 *  exclude folder (the model gave none, or every one was malformed) keeps the
 *  built-in list, so template and planning notes never start grounding by
 *  accident. Tusk's Vault applies the same rule. */
export function vaultExcludeDirs(layout: VaultLayout | null): readonly string[] {
  const excluded = layout ? excludedFolders(layout) : []
  return excluded.length ? [...excluded, ...VAULT_ALWAYS_SKIP_DIRS] : VAULT_EXCLUDE_DIRS
}

/** Dev / non-lore files that may sit in a vault root but must never be indexed
 *  as lore entities or concatenated into the KB. Compared case-insensitively on
 *  the basename (separator-agnostic — Windows-safe). Includes CLAUDE.md so the
 *  vault-navigation guide the add-on can generate (and any hand-written one)
 *  never grounds as an entity, plus the usual repo-root scaffolding. */
export const VAULT_EXCLUDE_FILES = new Set([
  'claude.md',
  'readme.md',
  'readme.txt',
  'license',
  'license.md',
  'contributing.md',
])

/** Obsidian's entity types are richer than the closed EntityType union the
 *  pipeline uses. Coerce into existing buckets — grounding only needs
 *  names/aliases, so losing mystery/plot-thread granularity is acceptable
 *  for v1. (Extending EntityType is a documented follow-up.) */
export function mapObsidianType(raw: string | undefined): EntityType {
  switch ((raw ?? '').toLowerCase()) {
    case 'npc':
    case 'pc':
    case 'creature':
      return 'character'
    case 'location':
    case 'era':
      return 'location'
    case 'faction':
      return 'faction'
    case 'deity':
      return 'deity'
    case 'patron':
      return 'patron'
    case 'country':
      return 'country'
    default:
      // concept, mystery, plot-thread, foreshadowing, encounter-reference, …
      return 'other'
  }
}

type EntityIndexEntry = {
  name?: unknown
  aliases?: unknown
  type?: unknown
  path?: unknown
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
}

/** Parse `_system/entity-index.json` into EntityRecords. Returns null when the
 *  file is missing or unparseable so the caller can fall back to a note walk.
 *  Entries whose note is in a folder of `excludeDirs` are left out with it. */
export async function readEntityIndex(
  vaultPath: string,
  excludeDirs: readonly string[] = [],
): Promise<{ records: EntityRecord[]; sourceFiles: string[] } | null> {
  const abs = path.join(vaultPath, ENTITY_INDEX_RELPATH)
  let raw: string
  try {
    raw = await fs.readFile(abs, 'utf8')
  } catch {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const entries: EntityIndexEntry[] = Array.isArray(parsed)
    ? (parsed as EntityIndexEntry[])
    : Array.isArray((parsed as { entities?: unknown }).entities)
      ? ((parsed as { entities: EntityIndexEntry[] }).entities)
      : []
  if (entries.length === 0) return null

  // An entry that doesn't say which note it is about is kept only when a note
  // that is read goes by its name or an alias of it: it may be about one that
  // isn't.
  const read = new Set<string>()
  const mustMatch = excludeDirs.some((dir) => !VAULT_EXCLUDE_DIRS.includes(dir)) && entries.some((entry) => !entry.path)
  if (mustMatch) {
    for await (const { relPath } of walkVaultNotes(vaultPath, excludeDirs)) read.add(path.posix.basename(relPath, path.posix.extname(relPath)).toLowerCase())
  }

  const records: EntityRecord[] = []
  const sourceFiles = new Set<string>()
  for (const entry of entries) {
    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
    if (!name) continue
    const aliases = asStringArray(entry.aliases)
    if (mustMatch && !entry.path && ![name, ...aliases].some((known) => read.has(known.toLowerCase()))) continue
    const file = typeof entry.path === 'string' ? entry.path : ''
    const inVault = path.posix.normalize(file.replace(/\\/g, '/'))
    if (excludeDirs.some((dir) => isWithin(inVault, dir))) continue
    records.push({
      name,
      type: mapObsidianType(typeof entry.type === 'string' ? entry.type : undefined),
      aliases,
      affiliations: [],
      section: name,
      file,
    })
    if (file) sourceFiles.add(file)
  }
  return { records, sourceFiles: [...sourceFiles] }
}

/** Resolve Obsidian wikilinks and callouts to readable plaintext.
 *  `[[A|B]]` → `B`, `[[A]]` → `A`, `> [!note] ...` callout marker stripped. */
export function resolveWikilinks(body: string): string {
  return body
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _target, alias) => alias.trim())
    .replace(/\[\[([^\]]+)\]\]/g, (_m, target) => String(target).split('/').pop()!.trim())
    .replace(/^>\s*\[![a-zA-Z]+\][-+]?\s*/gm, '> ')
}

const OBSIDIAN_FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/

/** Parse the flat top-level frontmatter of a single Obsidian note. Reads
 *  `type:` and `aliases:` (inline `[a, b]` or block `- a` list forms). The
 *  note's canonical name is the filename stem (Obsidian's title convention).
 *  Returns null when there's no frontmatter fence. */
export function parseObsidianNote(
  raw: string,
  nameStem: string,
): { name: string; type: EntityType; aliases: string[] } | null {
  const match = raw.match(OBSIDIAN_FRONTMATTER_RE)
  if (!match) return null
  const body = match[1]
  const lines = body.split(/\r?\n/)
  let typeRaw: string | undefined
  const aliases: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const scalar = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (!scalar) continue
    const key = scalar[1].toLowerCase()
    const value = scalar[2].trim()
    if (key === 'type') {
      typeRaw = stripQuotes(value)
    } else if (key === 'aliases') {
      if (value.startsWith('[')) {
        aliases.push(...parseInlineList(value, { skipEmptyUnquoted: true }))
      } else if (value) {
        aliases.push(stripQuotes(value))
      } else {
        // Block list: consume following `  - item` lines.
        for (let j = i + 1; j < lines.length; j++) {
          const item = lines[j].match(/^\s*-\s+(.*)$/)
          if (!item) break
          const v = stripQuotes(item[1].trim())
          if (v) aliases.push(v)
        }
      }
    }
  }
  return { name: nameStem, type: mapObsidianType(typeRaw), aliases }
}

function stripQuotes(s: string): string {
  const t = s.trim()
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1)
  }
  return t
}

/** A note's nicknames: its `aka:` fields, then its title and text. */
function noteNicknames(raw: string, nameStem: string): string[] {
  const frontmatter = raw.match(OBSIDIAN_FRONTMATTER_RE)?.[1] ?? ''
  const body = resolveWikilinks(raw.replace(OBSIDIAN_FRONTMATTER_RE, ''))
  return [...frontmatterNicknames(frontmatter), ...nicknamesIn(nameStem, body)]
}

/** The entity index says where each entity's note is; its nicknames are only
 *  written there. A note several entities share gives each only what its own
 *  section says. Read-only, and never outside the vault. */
async function addNicknames(vaultPath: string, records: EntityRecord[]): Promise<void> {
  const inFile = new Map<string, number>()
  for (const { file } of records) inFile.set(path.resolve(vaultPath, file), (inFile.get(path.resolve(vaultPath, file)) ?? 0) + 1)
  for (const record of records) {
    const abs = path.resolve(vaultPath, record.file)
    const rel = path.relative(vaultPath, abs)
    if (!rel.toLowerCase().endsWith('.md') || rel.startsWith('..') || path.isAbsolute(rel)) continue
    try {
      const raw = await fs.readFile(abs, 'utf8')
      record.nicknames =
        inFile.get(abs) === 1
          ? noteNicknames(raw, record.name)
          : nicknamesIn(record.name, sectionUnder(resolveWikilinks(raw.replace(OBSIDIAN_FRONTMATTER_RE, '')), record.name) ?? '')
    } catch {
      // The index may name a note that has since moved.
    }
  }
}

/** Recursively yield every `.md` note's vault-relative POSIX path, skipping
 *  the folders in `excludeDirs` (and everything beneath them, whatever role a
 *  sub-folder has), any folder marked not-lore, and any dot-directory.
 *  Read-only. */
export async function* walkVaultNotes(
  vaultPath: string,
  excludeDirs: readonly string[] = VAULT_EXCLUDE_DIRS,
  rel = '',
): AsyncGenerator<{ absPath: string; relPath: string }> {
  if (excludeDirs.includes(EVERY)) return
  const dirAbs = path.join(vaultPath, rel)
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true })
  } catch {
    return
  }
  // A folder that says it is not lore (Tomes' own Transcripts/, when the Output
  // folder is in or is the vault) is skipped; the chosen folder is always read.
  if (rel && entries.some((e) => e.name === NOT_LORE_MARKER_FILENAME)) return
  // Neither is a campaign's own folder: what is in it is only that one's.
  if (rel && entries.some((e) => e.name === CAMPAIGN_FOLDER_FILENAME) && (await isCampaignFolder(dirAbs))) return
  for (const entry of entries) {
    const relChild = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.')) continue
      if (excludeDirs.some((d) => isWithin(relChild, d))) continue
      yield* walkVaultNotes(vaultPath, excludeDirs, relChild)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      // Skip dotfiles (symmetry with the dot-directory skip above) and the
      // dev/non-lore files in VAULT_EXCLUDE_FILES so a generated CLAUDE.md,
      // README, etc. is never walked into the index or KB.
      if (entry.name.startsWith('.')) continue
      if (VAULT_EXCLUDE_FILES.has(entry.name.toLowerCase())) continue
      yield { absPath: path.join(dirAbs, entry.name), relPath: relChild }
    }
  }
}

export type VaultIndexResult = {
  index: AliasIndex
  /** How the entities were sourced. */
  source: 'entity-index' | 'note-walk'
  /** Total notes scanned in the fallback walk (0 on the primary path). */
  notesScanned: number
}

/** Build a canonical AliasIndex from an Obsidian vault. Prefers the curated
 *  `_system/entity-index.json`; falls back to walking note frontmatter.
 *  Pure read — never writes into the vault. */
async function buildObsidianAliasIndexUncached(
  vaultPath: string,
  excludeDirs: readonly string[] = VAULT_EXCLUDE_DIRS,
): Promise<VaultIndexResult> {
  const fromIndex = await readEntityIndex(vaultPath, excludeDirs)
  if (fromIndex) {
    await addNicknames(vaultPath, fromIndex.records)
    return {
      index: assembleIndex(fromIndex.records, {
        withFrontmatter: fromIndex.sourceFiles,
        withoutFrontmatter: [],
      }),
      source: 'entity-index',
      notesScanned: 0,
    }
  }

  // Fallback: walk every note, read its frontmatter.
  const records: EntityRecord[] = []
  const withFrontmatter: string[] = []
  const withoutFrontmatter: string[] = []
  let notesScanned = 0
  for await (const { absPath, relPath } of walkVaultNotes(vaultPath, excludeDirs)) {
    notesScanned++
    let content: string
    try {
      content = await fs.readFile(absPath, 'utf8')
    } catch {
      continue
    }
    const stem = path.basename(relPath, '.md')
    const parsed = parseObsidianNote(content, stem)
    const nicknames = noteNicknames(content, stem)
    const declared = !!parsed && (parsed.type !== 'other' || parsed.aliases.length > 0 || /^type:/m.test(content))
    if (declared) withFrontmatter.push(relPath)
    else withoutFrontmatter.push(relPath)
    if (!declared && nicknames.length === 0) continue
    records.push({
      name: stem,
      type: parsed?.type ?? 'other',
      aliases: parsed?.aliases ?? [],
      nicknames,
      ...(declared ? {} : { nicknameOnly: true }),
      affiliations: [],
      section: stem,
      file: relPath,
    })
  }
  return {
    index: assembleIndex(records, { withFrontmatter, withoutFrontmatter }),
    source: 'note-walk',
    notesScanned,
  }
}

/** buildObsidianAliasIndex, with one run per folder at a time: a second ask while it
 *  reads the folder (another tab, a Refresh) shares that run. */
const indexing = sharedJobs<VaultIndexResult>()
export function buildObsidianAliasIndex(
  vaultPath: string,
  excludeDirs: readonly string[] = VAULT_EXCLUDE_DIRS,
): Promise<VaultIndexResult> {
  return indexing(JSON.stringify([vaultPath, excludeDirs]), () => buildObsidianAliasIndexUncached(vaultPath, excludeDirs))
}
