// Alias-index types and assembly: the entity records the lore sources produce
// and the client matches names against. Pure, no I/O.
//
// Alternative lore sources (the Obsidian vault adapter) build a canonical
// AliasIndex through assembleIndex without pulling in the PDF/DOCX parsers that
// the Tusks-Lore index builder depends on.

export const ALIAS_INDEX_SCHEMA = 1

export type EntityType =
  | 'character'
  | 'country'
  | 'deity'
  | 'faction'
  | 'patron'
  | 'location'
  | 'other'

export type EntityRecord = {
  /** Canonical name (the one the AI should always output). */
  name: string
  type: EntityType
  aliases: string[]
  /** Other names the lore gives it (`aka:`, an "AKA:" line, "Name (aka X)").
   *  Recognised wherever lore is matched to a session, and never a reason to
   *  rewrite what was said: a nickname is often an ordinary word, or said on
   *  purpose. Absent when there are none. */
  nicknames?: string[]
  /** In the index only because it has a nickname: its own name is not a
   *  sound-alike hint either. */
  nicknameOnly?: boolean
  affiliations: string[]
  /** Heading anchor inside the source file (typically the H1/H2 text). */
  section: string
  /** Source file's relative path from the lore root, e.g. "Characters.md". */
  file: string
}

export type AliasIndex = {
  schema: typeof ALIAS_INDEX_SCHEMA
  builtAt: string
  /** Canonical name → entity. */
  byEntity: Record<string, EntityRecord>
  /** Lowercased alias (or canonical name) → canonical name. Many-to-one. */
  aliases: Record<string, string>
  /** Type bucket → array of canonical names. */
  byType: Record<EntityType, string[]>
  /** Files that contributed at least one entity via frontmatter. */
  filesWithFrontmatter: string[]
  /** Files scanned but lacking parseable frontmatter — pipeline still
   *  works on these via the compactKb fallback. Reported to the UI so
   *  the user knows which docs would benefit from migration. */
  filesWithoutFrontmatter: string[]
}

export const KNOWN_ENTITY_TYPES = new Set<EntityType>([
  'character',
  'country',
  'deity',
  'faction',
  'patron',
  'location',
  'other',
])

/** Coerce an arbitrary type string into a known EntityType bucket. Unknown
 *  values land in 'other' so a typo in the frontmatter doesn't crash the
 *  build. */
export function coerceEntityType(value: string | undefined): EntityType {
  if (!value) return 'other'
  const lower = value.toLowerCase()
  return KNOWN_ENTITY_TYPES.has(lower as EntityType) ? (lower as EntityType) : 'other'
}

/** Each name once, whatever its case, and none that is in `taken`. */
export function withoutRepeats(names: readonly string[], taken: readonly string[]): string[] {
  const seen = new Set(taken.map((n) => n.toLowerCase()))
  return names.filter((n) => !seen.has(n.toLowerCase()) && !!seen.add(n.toLowerCase()))
}

/** A nickname this many entities answer to names none of them. */
const MAX_ENTITIES_PER_NICKNAME = 3

/** Records with nicknames tidied: none that is already the name or an alias,
 *  and none that too many share. */
function tidyNicknames(records: EntityRecord[]): EntityRecord[] {
  const own = records.map((r) => withoutRepeats(r.nicknames ?? [], [r.name, ...r.aliases]))
  const shared = new Map<string, number>()
  for (const name of own.flat()) shared.set(name.toLowerCase(), (shared.get(name.toLowerCase()) ?? 0) + 1)
  return records.map((r, i) => {
    const { nicknames: _all, ...rest } = r
    const kept = own[i].filter((n) => shared.get(n.toLowerCase())! <= MAX_ENTITIES_PER_NICKNAME)
    return kept.length ? { ...rest, nicknames: kept } : rest
  })
}

/** Two notes can share a name. One that only lists nicknames adds them to the
 *  other rather than taking its place. */
function foldNicknameNotes(records: EntityRecord[]): EntityRecord[] {
  const described = new Set(records.filter((r) => !r.nicknameOnly).map((r) => r.name))
  const folded = records.filter((r) => r.nicknameOnly && described.has(r.name))
  if (folded.length === 0) return records
  return records
    .filter((r) => !folded.includes(r))
    .map((r) => {
      const more = folded.filter((f) => f.name === r.name).flatMap((f) => f.nicknames ?? [])
      return more.length ? { ...r, nicknames: [...(r.nicknames ?? []), ...more] } : r
    })
}

/** Assemble a finished AliasIndex from already-built EntityRecords. Pure —
 *  builds the byEntity / aliases / byType maps and sorts them. Shared by the
 *  Tusks-Lore frontmatter parser (buildAliasIndex) and the Obsidian vault
 *  adapter (server/features/lore/services/obsidian/vaultAdapter.ts), so the alias-map shape
 *  and ordering live in exactly one place. The caller supplies the source
 *  file lists for the UI's "which docs lack frontmatter" diagnostics. */
export function assembleIndex(
  records: EntityRecord[],
  files: { withFrontmatter: string[]; withoutFrontmatter: string[] },
): AliasIndex {
  const byEntity: Record<string, EntityRecord> = {}
  const aliases: Record<string, string> = {}
  const byType: Record<EntityType, string[]> = {
    character: [],
    country: [],
    deity: [],
    faction: [],
    patron: [],
    location: [],
    other: [],
  }
  for (const record of tidyNicknames(foldNicknameNotes(records))) {
    if (!record.name) continue
    byEntity[record.name] = record
    byType[record.type].push(record.name)
    // Canonical name maps to itself; every alias maps to canonical.
    aliases[record.name.toLowerCase()] = record.name
    for (const alias of record.aliases) {
      if (!alias.trim()) continue
      aliases[alias.toLowerCase()] = record.name
    }
  }
  for (const type of Object.keys(byType) as EntityType[]) {
    byType[type].sort((a, b) => a.localeCompare(b))
  }
  return {
    schema: ALIAS_INDEX_SCHEMA,
    builtAt: new Date().toISOString(),
    byEntity,
    aliases,
    byType,
    filesWithFrontmatter: [...files.withFrontmatter].sort(),
    filesWithoutFrontmatter: [...files.withoutFrontmatter].sort(),
  }
}
