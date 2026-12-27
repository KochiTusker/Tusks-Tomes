// Lore cards (pipeline goal G4): a code-only map of the lore, one short card
// per character, place or thing, and the relationships the lore states, so
// each chronicle chunk can be sent the cards of who and what is in it instead
// of the whole lore. Pure, no I/O: the server builds the map from the notes
// it reads (server/features/lore/services/loreCards.ts) and the chronicle
// picks each chunk's cards (shared/engine/pipeline/phases/phase3Chronicle.ts).
//
// Everything here is read, never guessed. A card holds what a note states in
// its frontmatter or in plain "Key: value" lines; a relationship exists only
// when the lore names both ends (a [[link]] in a property, or a value that is
// exactly another card's name), and it carries the note that states it. Prose
// relationships ("her brother, who…") need a model to read, which is the
// optional AI pass (goal O3), not this.

import { withoutRepeats, type AliasIndex, type EntityType } from './aliasIndex.js'

export const LORE_CARDS_SCHEMA = 1

export type LoreCard = {
  /** Canonical name: the note's title, or the alias index's entity name. */
  name: string
  aliases: string[]
  /** Other names to recognise it by, never to correct towards. */
  nicknames?: string[]
  /** What it is, as the lore says: "pc", "npc", "location", "deity", … */
  kind: string
  /** "she/her", from a `pronouns` field, or a `gender` one. */
  pronouns?: string
  /** "Cleric (Life Domain)", from `class` and `subclass` fields. */
  classLine?: string
  /** One sentence: a `summary`/`description` field, else the first line of prose. */
  line?: string
  /** The note it came from (lore-relative path). */
  source: string
}

export type LoreRelation = {
  from: string
  /** The property that states it, as written: "sibling", "allegiance", … */
  relation: string
  to: string
  /** The note that states it. */
  source: string
}

export type LoreCardMap = {
  schema: typeof LORE_CARDS_SCHEMA
  cards: LoreCard[]
  relations: LoreRelation[]
}

/** A lore file as read from disk, frontmatter included. */
export type LoreNote = { relPath: string; text: string }

/** Fields that describe the card itself, or say nothing about another card.
 *  A field not listed here whose value names another card is a relationship. */
const CARD_FIELDS = new Set([
  'aliases', 'alias', 'tags', 'tag', 'type', 'kind', 'cssclass', 'cssclasses', 'pronouns', 'gender',
  'class', 'subclass', 'summary', 'description', 'created', 'updated', 'modified', 'date', 'status',
  'publish', 'image', 'cover', 'banner', 'schema', 'doctype', 'entities', 'name', 'title',
])

const LINE_MAX = 200
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g

function stripQuotes(s: string): string {
  const t = s.trim()
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1)
  return t
}

/** `[a, "b, c"]` → ['a', 'b, c']; anything else → [the value]. */
function listValue(raw: string): string[] {
  const t = raw.trim()
  if (!t) return []
  if (!(t.startsWith('[') && t.endsWith(']')) || t.startsWith('[[')) return [stripQuotes(t)]
  const out: string[] = []
  let buf = ''
  let quoted = false
  for (const ch of t.slice(1, -1)) {
    if (ch === '"') quoted = !quoted
    if (ch === ',' && !quoted) {
      out.push(buf)
      buf = ''
    } else buf += ch
  }
  out.push(buf)
  return out.map(stripQuotes).filter(Boolean)
}

/** The flat top-level frontmatter of a note: key (lower case) → values.
 *  Nested blocks (a Tusks-Lore `entities:` list) are skipped, not misread. */
export function readFrontmatter(text: string): { fields: Map<string, string[]>; body: string } {
  const fields = new Map<string, string[]>()
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const m = text.match(FRONTMATTER_RE)
  if (!m) return { fields, body: text }
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z_][\w -]*?):\s*(.*)$/)
    if (!kv) continue
    const key = kv[1].trim().toLowerCase()
    // A YAML block scalar (`description: >`) holds its text on the lines
    // below; this reader takes flat values only, so it reads as empty.
    const raw = /^[>|][+-]?$/.test(kv[2].trim()) ? '' : kv[2]
    const values = listValue(raw)
    if (!raw.trim()) {
      for (let j = i + 1; j < lines.length; j++) {
        const item = lines[j].match(/^\s*-\s+(.*)$/)
        if (!item) break
        // A list of objects (`- name: X`) is a nested block, not values.
        if (/^[A-Za-z_][\w-]*:\s/.test(item[1])) break
        const v = stripQuotes(item[1])
        if (v) values.push(v)
      }
    }
    if (values.length) fields.set(key, values)
  }
  return { fields, body: text.slice(m[0].length) }
}

/** `[[A|B]]` → B, `[[A]]` → A, `**x**` → x. */
function plain(s: string): string {
  return s
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _t, alias) => alias.trim())
    .replace(/\[\[([^\]]+)\]\]/g, (_m, t) => String(t).split('/').pop()!.split('#')[0].trim())
    .replace(/\*\*|__/g, '')
    .trim()
}

/** `Key: value` (or Dataview's `Key:: value`), as a line or a sentence. */
const FIELD_RE = /^\s*(?:[-*]\s+)?\**([A-Za-z][A-Za-z ]{0,30}?)\**\s*::?\**\s+(.+?)\s*\.?$/

/** The "Key: value" statements in a block of prose: each line, and each
 *  sentence of a line ("Gatekeeper. Pronouns: they/them. Allegiance: X."). */
function proseFields(body: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue
    for (const piece of line.split(/(?<=\.)\s+(?=[A-Z*[])/)) {
      const m = piece.match(FIELD_RE)
      if (m) out.push([m[1].trim().toLowerCase(), m[2].trim()])
    }
  }
  return out
}

/** The first sentence of prose: no heading, field, table, callout marker or
 *  embed; wikilinks read as plain text; at most LINE_MAX characters. */
function firstLine(body: string): string | undefined {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/^>\s*(\[![^\]]*\][-+]?\s*)?/, '').replace(/^[-*]\s+/, '').trim()
    if (!line || line.startsWith('#') || line.startsWith('|') || line.startsWith('!') || line.startsWith('---')) continue
    if (FIELD_RE.test(line) && !/[.!?]\s/.test(line)) continue
    const text = plain(line)
    const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text
    return sentence.length > LINE_MAX ? `${sentence.slice(0, LINE_MAX - 1).trimEnd()}…` : sentence
  }
  return undefined
}

/** The text under the heading named `heading` (any level), up to the next
 *  heading of the same level or higher; null when there is none. */
export function sectionUnder(body: string, heading: string): string | null {
  const lines = body.split(/\r?\n/)
  const want = heading.trim().toLowerCase()
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (!h || plain(h[2]).toLowerCase() !== want) continue
    const out: string[] = []
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].match(/^(#{1,6})\s/)
      if (next && next[1].length <= h[1].length) break
      out.push(lines[j])
    }
    return out.join('\n')
  }
  return null
}

const GENDER_PRONOUNS: Record<string, string> = {
  male: 'he/him', man: 'he/him', female: 'she/her', woman: 'she/her',
  nonbinary: 'they/them', 'non-binary': 'they/them', agender: 'they/them',
}

function stem(relPath: string): string {
  return relPath.split(/[\\/]/).pop()!.replace(/\.(md|txt)$/i, '').trim()
}

/** A stated fact: key, value, and whether it came from prose ("Key: value"
 *  in the body) rather than frontmatter or the alias index. */
type Field = [key: string, value: string, prose?: boolean]
type Draft = LoreCard & { fields: Field[] }

/**
 * Build the card map.
 *
 * Cards come from two places, merged by name: every entity in the alias
 * index (whatever the lore source), and, when `cardPerNote` is set (an
 * Obsidian vault, one note per thing), every note, named by its title. A
 * note that holds several entities (a compendium with one heading per
 * character) gives each its own section's facts and first line.
 */
export function buildLoreCards(args: {
  notes: readonly LoreNote[]
  index: AliasIndex | null
  cardPerNote: boolean
}): LoreCardMap {
  const byPath = new Map(args.notes.map((n) => [n.relPath.replace(/\\/g, '/'), n]))
  const entitiesPerFile = new Map<string, number>()
  for (const e of Object.values(args.index?.byEntity ?? {})) {
    const f = (e.file ?? '').replace(/\\/g, '/')
    entitiesPerFile.set(f, (entitiesPerFile.get(f) ?? 0) + 1)
  }

  const drafts = new Map<string, Draft>()
  const draftFor = (name: string, source: string, kind: string): Draft => {
    const key = name.toLowerCase()
    let d = drafts.get(key)
    if (!d) {
      d = { name, aliases: [], kind, source, fields: [] }
      drafts.set(key, d)
    }
    return d
  }
  /** Facts from a note's own frontmatter and body: only when the note is
   *  this card's alone. In a shared file, the card's section only. */
  const readInto = (d: Draft, note: LoreNote, own: boolean, heading: string): void => {
    const { fields, body } = readFrontmatter(note.text)
    const text = own ? body : sectionUnder(body, heading)
    if (own) {
      for (const [k, vs] of fields) for (const v of vs) d.fields.push([k, v])
      d.aliases.push(...(fields.get('aliases') ?? []), ...(fields.get('alias') ?? []))
      const t = fields.get('type')?.[0] ?? fields.get('kind')?.[0]
      if (t) d.kind = t.toLowerCase()
    }
    if (text === null) return
    d.fields.push(...proseFields(text).map(([k, v]): Field => [k, v, true]))
    d.line ??= firstLine(text)
  }

  for (const e of Object.values(args.index?.byEntity ?? {})) {
    const file = (e.file ?? '').replace(/\\/g, '/')
    const d = draftFor(e.name, file, e.type as EntityType)
    d.aliases.push(...(e.aliases ?? []))
    if (e.nicknames?.length) d.nicknames = [...(d.nicknames ?? []), ...e.nicknames]
    for (const a of e.affiliations ?? []) d.fields.push(['affiliation', a])
    const note = byPath.get(file)
    if (note) readInto(d, note, (entitiesPerFile.get(file) ?? 0) === 1 && args.cardPerNote, e.section || e.name)
  }
  if (args.cardPerNote) {
    for (const note of args.notes) {
      const name = stem(note.relPath)
      if (name.length < 3 || drafts.has(name.toLowerCase())) continue
      readInto(draftFor(name, note.relPath.replace(/\\/g, '/'), 'other'), note, true, name)
    }
  }

  // Every name a card answers to, so a relationship can be checked against it.
  const nameOf = new Map<string, string>()
  for (const d of drafts.values()) {
    d.aliases = [...new Set(d.aliases.map((a) => a.trim()).filter((a) => a && a.toLowerCase() !== d.name.toLowerCase()))]
    for (const n of [d.name, ...d.aliases]) if (!nameOf.has(n.toLowerCase())) nameOf.set(n.toLowerCase(), d.name)
  }

  const cards: LoreCard[] = []
  const relations: LoreRelation[] = []
  const seen = new Set<string>()
  for (const d of drafts.values()) {
    const field = (k: string) => d.fields.find(([key]) => key === k)?.[1]
    const pronouns = field('pronouns') ?? GENDER_PRONOUNS[(field('gender') ?? '').toLowerCase()]
    const cls = field('class')
    const sub = field('subclass')
    const summary = field('summary') ?? field('description')
    const nicknames = withoutRepeats(d.nicknames ?? [], [d.name, ...d.aliases])
    cards.push({
      name: d.name,
      aliases: d.aliases,
      ...(nicknames.length ? { nicknames } : {}),
      kind: d.kind,
      ...(pronouns ? { pronouns: plain(pronouns) } : {}),
      ...(cls ? { classLine: sub ? `${plain(cls)} (${plain(sub)})` : plain(cls) } : {}),
      ...((summary && firstLine(summary)) || d.line ? { line: (summary && firstLine(summary)) || d.line } : {}),
      source: d.source,
    })
    for (const [key, value, prose] of d.fields) {
      if (CARD_FIELDS.has(key)) continue
      const links = [...value.matchAll(LINK_RE)].map((m) => m[1].split('/').pop()!.trim())
      // In prose only a link states a relationship: "PC-Alpha: Hello" in a
      // session note is dialogue, not a fact about PC-Alpha.
      if (prose && links.length === 0) continue
      for (const target of links.length ? links : [plain(value)]) {
        const to = nameOf.get(target.toLowerCase())
        if (!to || to === d.name) continue
        const id = `${d.name}\u0000${key}\u0000${to}`
        if (seen.has(id)) continue
        seen.add(id)
        relations.push({ from: d.name, relation: key, to, source: d.source })
      }
    }
  }
  cards.sort((a, b) => a.name.localeCompare(b.name))
  relations.sort((a, b) => a.from.localeCompare(b.from) || a.relation.localeCompare(b.relation) || a.to.localeCompare(b.to))
  return { schema: LORE_CARDS_SCHEMA, cards, relations }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Where a card is first named in `text`, or -1. A name of four characters
 *  or more matches in any case; a three-letter one, or a one-word name of a
 *  card with no kind, only as written, so "Ash" the character does not fire
 *  on "ash" the residue. Shorter names never. */
function firstMention(text: string, lower: string, card: LoreCard): number {
  let first = -1
  const nicknames = new Set(card.nicknames)
  for (const term of [card.name, ...card.aliases, ...nicknames]) {
    if (term.length < 3) continue
    // A one-word note the lore gives no kind ("Magic", "Timeline", "Home")
    // is as often an ordinary word, so it matches only as written.
    // A nickname too ("Ash", "Grace"): only as written.
    const cased = nicknames.has(term) || term.length < 4 || (card.kind === 'other' && !/[\s-]/.test(term))
    const re = new RegExp(`(?:^|[^A-Za-z0-9])(${escapeRe(cased ? term : term.toLowerCase())})(?![A-Za-z0-9])`)
    const m = re.exec(cased ? text : lower)
    if (m) {
      const at = m.index + m[0].length - m[1].length
      if (first < 0 || at < first) first = at
    }
  }
  return first
}

/** The cards named in `text`, in the order they first appear. */
export function cardsNamedIn(text: string, map: LoreCardMap): LoreCard[] {
  const lower = text.toLowerCase()
  return map.cards
    .map((card) => ({ card, at: firstMention(text, lower, card) }))
    .filter((c) => c.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((c) => c.card)
}

/** The most cards one chunk is sent. Named cards come first, so the cap
 *  drops cards carried over from the chunk before first, and named ones
 *  (in order of first mention) only past MAX_CARDS_PER_CHUNK names. */
export const MAX_CARDS_PER_CHUNK = 40

/**
 * A chunk's cards: those named in it, then those named in the chunk before
 * (a character met there is often only "she" here), and the relationships
 * between two of them. A relationship with one end absent is left out.
 */
export function cardsForChunk(
  named: readonly LoreCard[],
  namedBefore: readonly LoreCard[],
  map: LoreCardMap,
): { cards: LoreCard[]; relations: LoreRelation[] } {
  const cards: LoreCard[] = []
  const names = new Set<string>()
  for (const c of [...named, ...namedBefore]) {
    if (names.has(c.name) || cards.length >= MAX_CARDS_PER_CHUNK) continue
    names.add(c.name)
    cards.push(c)
  }
  return { cards, relations: map.relations.filter((r) => names.has(r.from) && names.has(r.to)) }
}

/** "PC", "NPC", "location"; nothing for a thing the lore gives no kind. */
function kindLabel(kind: string): string | undefined {
  if (kind === 'other') return undefined
  return kind === 'pc' || kind === 'npc' ? kind.toUpperCase() : kind
}

/** The block a chronicle chunk is sent in place of the whole lore. */
export function renderChunkCards(sel: { cards: LoreCard[]; relations: LoreRelation[] }): string {
  const head =
    '# LORE CARDS FOR THIS PART (who and what appears in it, from the Knowledge Base)\n' +
    'Mention a class or subclass only where the scene shows it. Use a relationship only where it matters to the moment.'
  if (sel.cards.length === 0) return `${head}\n(no lore cards matched this part)`
  const lines = sel.cards.map((c) => {
    const facts = [kindLabel(c.kind), c.pronouns, c.classLine].filter(Boolean).join('; ')
    const others = [...c.aliases, ...(c.nicknames ?? [])]
    const aka = others.length ? ` Also called: ${others.join(', ')}.` : ''
    return `- ${c.name}${facts ? ` (${facts})` : ''}${c.line ? `: ${c.line}` : ''}${aka}`
  })
  const rel = sel.relations.length
    ? `\nStated relationships:\n${sel.relations.map((r) => `- ${r.from}, ${r.relation.replace(/[_-]+/g, ' ')}: ${r.to}`).join('\n')}`
    : ''
  return `${head}\n${lines.join('\n')}${rel}`
}

/** A map from the server, checked; null for anything unusable. */
export function sanitizeLoreCardMap(raw: unknown): LoreCardMap | null {
  const m = raw as Partial<LoreCardMap> | null
  if (!m || m.schema !== LORE_CARDS_SCHEMA || !Array.isArray(m.cards) || !Array.isArray(m.relations)) return null
  const cards = m.cards.filter(
    (c): c is LoreCard => !!c && typeof c.name === 'string' && Array.isArray(c.aliases) && typeof c.kind === 'string',
  )
  const relations = m.relations.filter(
    (r): r is LoreRelation => !!r && typeof r.from === 'string' && typeof r.to === 'string' && typeof r.relation === 'string',
  )
  return { schema: LORE_CARDS_SCHEMA, cards, relations }
}
