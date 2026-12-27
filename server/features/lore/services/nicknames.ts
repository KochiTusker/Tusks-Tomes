// The other names a subject goes by, however its note writes them down: a
// frontmatter field, an "AKA:" line, or the name itself ("Name aka Other",
// "Name (also known as Other)"). Nobody is asked to change how they write.
//
// The same rules as Tusk's Vault, so one folder reads the same in both apps.
// Only what is plainly about the note's own subject is taken. These are names
// to recognise, never to rewrite (shared/contracts/aliasIndex.ts).

import { withoutRepeats } from '../../../../shared/contracts/aliasIndex.js'
import { parseInlineList, stripQuotes } from './inlineList.js'

/** Frontmatter fields holding other names, besides `aliases` and `alias`. */
export const NICKNAME_KEYS: ReadonlySet<string> = new Set(['aka', 'nickname', 'nicknames', 'also-known-as', 'also_known_as'])
/** A top-level `key: value` line. */
const KEY_LINE_RE = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/

const MAX_NAME_CHARS = 60
const MAX_NAME_WORDS = 6
/** A field left blank or filled with a placeholder. */
const NOT_A_NAME = /^(?:none|null|nil|unknown|tbd|tba|n\/a|na|not (?:yet )?known|no nicknames?)\b/i
/** An article and an everyday word for a person. */
const BARE_DESCRIPTION = /^(?:the|a|an) (?:man|woman|one|person|boy|girl|child|guy|lady|creature|thing)$/i
/** Comments, template slots and the next field: never part of a name. */
const NOT_NAME_TEXT = /^[#(<{%|[\]]|%%|<!--|\{\{|[:|]/

/** One name, free of the marks around it; empty when it is not a name. */
function cleanName(raw: string): string {
  if (raw.length > MAX_NAME_CHARS * 3) return ''
  const name = stripQuotes(raw.replace(/[*_`]+/g, ' ').replace(/\s+/g, ' ').trim())
    .replace(/^["'“‘]+|["'”’.]+$/g, '')
    .trim()
  if (name.length < 2 || name.length > MAX_NAME_CHARS || name.split(' ').length > MAX_NAME_WORDS) return ''
  if (!/\p{L}/u.test(name) || NOT_A_NAME.test(name) || NOT_NAME_TEXT.test(name)) return ''
  // "the man" left of "the man who ran away": a description, not a name.
  if (BARE_DESCRIPTION.test(name)) return ''
  return name
}

/** `Grey, "The Fox"; Old Tom` → three names. */
export function splitNames(value: string): string[] {
  // A comment, a template slot or "(none)" left in the field.
  if (/^\s*[#<{%(]/.test(value)) return []
  return value.split(/[,;]|\s\/\s|\s+or\s+(?=["'“‘]|[Tt]he\s)/).map(cleanName).filter(Boolean)
}

/** The value of a nickname field written on one line: a list or plain text. */
export function nicknameValue(value: string): string[] {
  const t = value.trim()
  return t.startsWith('[') ? parseInlineList(t).flatMap(splitNames) : splitNames(t)
}

/** The other names in a note's top-level fields: `aka:` and its like. */
export function frontmatterNicknames(frontmatter: string): string[] {
  const lines = frontmatter.split(/\r?\n/)
  return lines.flatMap((line, i) => {
    // `also known as:` has spaces, which no other key may.
    const m = line.replace(/^also known as:/i, 'also-known-as:').match(KEY_LINE_RE)
    if (!m || !NICKNAME_KEYS.has(m[1].toLowerCase())) return []
    if (m[2].trim()) return nicknameValue(m[2])
    const items: string[] = []
    for (let j = i + 1; j < lines.length; j++) {
      const item = lines[j].match(/^\s*-\s+(.*)$/)
      if (!item) break
      items.push(...splitNames(item[1]))
    }
    return items
  })
}

/** `AKA: x`, `**Nicknames:** x`, `- Also known as: x`, `aka:: x`, `| Aka | x |`.
 *  Never indented: that belongs to whatever it is listed under. */
const LABEL = "(a\\.?k\\.?a\\.?|also known as|nicknames?|alias(?:es)?)"
const LABELLED_LINE = new RegExp(`^(?:[-*+]\\s+)?[*_]{0,2}${LABEL}[*_]{0,2}\\s*(?:::?|：)[*_]{0,2}\\s*(\\S.*)$`, 'i')
const TABLE_ROW = new RegExp(`^\\|\\s*[*_]{0,2}${LABEL}:?[*_]{0,2}\\s*\\|([^|]+)\\|$`, 'i')
/** `|---|:--:|`: the row above it names columns, not values. */
const TABLE_RULE = /^\|[\s|:-]+$/
const HAS_LABEL = /a\.?k\.?a|also known as|nickname|alias/i
/** Sections still about the subject. Under any other, a labelled line may be
 *  about somebody the section lists. */
const ABOUT_SUBJECT = /^(?:basics?|details?|overview|info(?:rmation)?|description|appearance|background|general|summary|profile|identity|names?)$/i

function labelledNames(title: string, body: string): string[] {
  if (!HAS_LABEL.test(body)) return []
  const lines = body.split(/\r?\n/)
  const names: string[] = []
  const seen = new Set<string>()
  let inCode = false
  let aboutSubject = true
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()
    if (/^\s*(?:```|~~~)/.test(line)) inCode = !inCode
    if (inCode) continue
    const heading = line.match(/^(#{1,6})[ \t]+(\S.*)$/)
    if (heading) {
      const text = heading[2].replace(/[*_#:]+/g, '').trim()
      aboutSubject = heading[1].length === 1 || text.toLowerCase() === title.toLowerCase() || ABOUT_SUBJECT.test(text)
      continue
    }
    if (!aboutSubject) continue
    const m = line.match(LABELLED_LINE) ?? (TABLE_RULE.test(lines[i + 1] ?? '') ? null : line.match(TABLE_ROW))
    if (!m) continue
    const word = m[1].toLowerCase()
    const label = word.startsWith('nick') ? 'nickname' : word.startsWith('alias') ? 'alias' : 'aka'
    // The same field twice is a list of several subjects, and whose name is
    // whose cannot be told: none is taken.
    if (seen.has(label)) return []
    seen.add(label)
    names.push(...splitNames(m[2].trim()))
  }
  return names
}

const AKA = '(?:a\\.?k\\.?a\\.?|also known as|nicknamed)'
/** Checked before building a pattern for a title: thousands of notes mention none. */
const HAS_AKA = /a\.?k\.?a|also known as|nicknamed/i
/** `the widow of Name (aka X)` names the widow. */
const NOT_AFTER = "(?<!\\b(?:of|to|for|with|by|from|and)\\s{1,3}(?:the\\s{1,3})?[*_]{0,2})"
/** Where a name ends and the sentence goes on. */
const TRAILING_WORDS = /\s(?:by|because|after|since|for|in|on|at|who|and|is|was|to|from)\s.*$/
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `Name (aka Other)` or `Name, also known as Other,` anywhere in the text. */
function namesBesideTitle(title: string, body: string): string[] {
  if (!title || !HAS_AKA.test(body)) return []
  const own = `${NOT_AFTER}(?<![\\p{L}\\p{N}])${escape(title)}[*_]{0,2}`
  const bracketed = new RegExp(`${own}\\s*\\(\\s*${AKA}\\s+([^)\\n]+)\\)`, 'giu')
  const between = new RegExp(`${own}\\s*,\\s*${AKA}\\s+([^,.;:()\\n—]+)`, 'giu')
  return [...body.matchAll(bracketed), ...body.matchAll(between)]
    .flatMap(m => splitNames(m[1].replace(TRAILING_WORDS, '')))
}

/** `Brother Tam aka The Owl`, `Tam (aka Owl)`. The marker's case is kept to:
 *  "The Aka River" is a river. */
const IN_TITLE = /^(.+?)\s*[(,]?\s+\(?(?:aka|AKA|a\.k\.a\.?|A\.K\.A\.?|[Aa]lso [Kk]nown [Aa]s)\s+([^)]+)\)?$/u

function namesInTitle(title: string): string[] {
  const m = title.match(IN_TITLE)
  return m ? [cleanName(m[1]), ...splitNames(m[2])].filter(Boolean) : []
}

/** Every other name a note or section gives its subject in its title and text. */
export function nicknamesIn(title: string, body: string): string[] {
  const found = [...namesInTitle(title), ...labelledNames(title, body), ...namesBesideTitle(title, body)]
  return withoutRepeats(found, [title])
}
