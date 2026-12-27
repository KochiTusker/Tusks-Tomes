// Links from a session's text to the notes the user already has. Only words
// that are there become links, and only where they can mean one note: a missing
// link takes a moment to add, a wrong one has to be found first.

import type { AliasIndex, EntityType } from '../../contracts/aliasIndex.js'

/** A note in the user's vault, and what a text may call it. */
export type KnownNote = { note: string; type: EntityType; forms: string[] }

/** What Obsidian can't have inside a link. */
const UNLINKABLE_RE = /[[\]|#^\\/:]/

/** The notes an index of the user's vault names. Nicknames are left out: one is
 *  often an ordinary word. Two notes of one name can't be told apart in a link. */
export function knownNotes(index: AliasIndex): KnownNote[] {
  const fileOf = (file: string, name: string) => (/\.md$/i.test(file) ? file : `${name}.md`)
  const stem = (file: string) => file.split(/[\\/]/).pop()!.replace(/\.md$/i, '')
  const files = new Map<string, Set<string>>()
  const found = Object.values(index.byEntity)
    .filter((e) => !e.nicknameOnly)
    .map((e) => ({ ...e, file: fileOf(e.file, e.name) }))
  // The index keeps one entry for a name, so its lists of files are asked too.
  for (const file of [...found.map((e) => e.file), ...index.filesWithFrontmatter, ...index.filesWithoutFrontmatter]) {
    const key = stem(file).toLowerCase()
    files.set(key, (files.get(key) ?? new Set()).add(file))
  }
  return found
    .filter(({ file }) => files.get(stem(file).toLowerCase())!.size === 1 && !UNLINKABLE_RE.test(stem(file)))
    .map(({ name, type, aliases, file }) => ({ note: stem(file), type, forms: [name, ...aliases] }))
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Text that stays as it is: code, table rows, headings, links, and what was said out loud. */
const LEFT_ALONE = '```[\\s\\S]*?```|^[ \\t]*\\|.*$|https?://\\S+|^#{1,6} .*$|`[^`\\n]*`|\\[\\[[^\\]]*\\]\\]|\\[[^\\]\\n]*\\]\\([^)\\n]*\\)|"[^"\\n]*"|“[^”\\n]*”'

const linkTo = (note: string, words: string): string => (note === words ? `[[${note}]]` : `[[${note}|${words}]]`)

/** `texts` with the first mention of each note made a link, and the notes that
 *  were mentioned, in order. */
export function linkNotes(texts: readonly string[], notes: readonly KnownNote[]): { texts: string[]; mentioned: KnownNote[] } {
  const all = texts.join('\n')
  const byForm = new Map<string, KnownNote | null>()
  for (const known of notes) {
    for (const form of new Set(known.forms.map((f) => f.trim()))) {
      if (form.length < 3 || !/^\p{Lu}/u.test(form) || !all.includes(form)) continue
      // One plain word is a name only while the text never uses it as a word.
      const oneWord = !/\s/.test(form)
      if (oneWord && (known.type === 'other' || new RegExp(`(?<![\\p{L}\\p{N}])${literal(form.toLowerCase())}(?![\\p{L}\\p{N}])`, 'u').test(all))) continue
      const taken = byForm.get(form)
      byForm.set(form, taken !== undefined && taken?.note !== known.note ? null : known)
    }
  }
  if (!byForm.size) return { texts: [...texts], mentioned: [] }
  // The longest first, so a full name is never linked by its first word. A form
  // that could be two notes stays in, to be passed over whole.
  const names = [...byForm.keys()].sort((a, b) => b.length - a.length).map(literal)
  const re = new RegExp(`${LEFT_ALONE}|(?<![\\p{L}\\p{N}])(${names.join('|')})(?![\\p{L}\\p{N}])`, 'gmu')
  const mentioned = new Map<string, KnownNote>()
  const linked = texts.map((text) =>
    text.replace(re, (whole, name: string | undefined, at: number) => {
      const known = name === undefined ? null : byForm.get(name)
      // One word of a longer name can be somebody else's.
      if (name && !/\s/.test(name) && /^ \p{Lu}/u.test(text.slice(at + whole.length))) return whole
      if (!known || mentioned.has(known.note)) return whole
      mentioned.set(known.note, known)
      return linkTo(known.note, whole)
    }),
  )
  return { texts: linked, mentioned: [...mentioned.values()] }
}
