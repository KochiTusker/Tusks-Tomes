// The unknown-name guard (pipeline goal G4): after grounding and the audit,
// code looks for names in the transcript that the lore does not know but that
// sound like a name it does ("Morvin Vane" for Morvan Vayne). Each becomes a
// question for the DM, so a misheard name is settled before the chronicle is
// written instead of turning into a character who never existed.
//
// No model call: the lore cards' names and aliases, and the same sound-alike
// rule the inline grounding hints use (aliasMatch.ts). Plain TypeScript with
// no browser dependency, so it moves to the server with the run.

import type { LoreCardMap } from '../../contracts/loreCards.js'
import { closestLoreName } from './aliasMatch.js'

/** The most questions the guard adds to one run: the closest-sounding first.
 *  The DM answers every one, so noise costs their time. */
export const MAX_NAME_GUARD_QUESTIONS = 5

export type NameGuardQuestion = { id: string; question: string; context: string }

/** Runs of one to three capitalised words: "Morvin", "Morvin Vane". */
const NAME_RE = /\b[A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+){0,2}\b/g

/**
 * Questions about names the lore does not know that sound like one it does.
 * A phrase is left alone when it is itself a known name or alias, when it
 * also appears in lower case (an ordinary word at the start of a sentence),
 * or when `alreadyAsked` already mentions it.
 */
export function nameGuardQuestions(
  text: string,
  map: LoreCardMap,
  alreadyAsked: readonly string[] = [],
): NameGuardQuestion[] {
  const forms = map.cards.flatMap((c) => [c.name, ...c.aliases].map((form) => ({ form, canonical: c.name })))
  if (forms.length === 0) return []
  // A nickname is a name the lore knows, but not one to suggest correcting to.
  const nicknames = new Set(map.cards.flatMap((c) => c.nicknames ?? []).map((n) => n.toLowerCase()))
  const known = new Set([...forms.map((f) => f.form.toLowerCase()), ...nicknames])
  // Every run of words inside a known name ("morvan", "morvan vayne", "gamma").
  const knownParts = new Set<string>()
  for (const k of known) {
    const words = k.replace(/-/g, ' ').split(/\s+/).filter(Boolean)
    for (let a = 0; a < words.length; a++) for (let b = a + 1; b <= words.length; b++) knownParts.add(words.slice(a, b).join(' '))
  }
  const asked = alreadyAsked.join('\n').toLowerCase()
  const askedAbout = (lower: string) => new RegExp(`(?:^|[^a-z0-9])${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(asked)
  // Each phrase is judged once, however often the session says it.
  const checked = new Set<string>()
  const words = new Set(text.match(/\b[a-z][a-z'’-]*\b/g) ?? [])

  const found = new Map<string, { phrase: string; canonical: string; similarity: number; at: number }>()
  for (const m of text.matchAll(NAME_RE)) {
    // The longest phrase that sounds like a name wins; its parts are not asked about again.
    const parts = m[0].split(/\s+/)
    let matched = false
    for (let n = parts.length; n >= 1 && !matched; n--) {
      for (let i = 0; i + n <= parts.length; i++) {
        const phrase = parts.slice(i, i + n).join(' ')
        const lower = phrase.toLowerCase()
        if (checked.has(lower)) continue
        checked.add(lower)
        // "Morvin's" is Morvin: a known name's possessive is that name.
        if (known.has(lower) || nicknames.has(lower.replace(/['’]s?$/, '')) || askedAbout(lower)) continue
        if (n === 1 && words.has(lower)) continue
        // Part of a known name ("Morvan" of Morvan Vayne, "Gamma" of NPC-Gamma) is that name.
        if (knownParts.has(lower.replace(/-/g, ' '))) continue
        const match = closestLoreName(phrase, forms)
        if (!match) continue
        found.set(lower, { phrase, canonical: match.canonical, similarity: match.similarity, at: m.index ?? 0 })
        matched = true
      }
    }
  }

  return [...found.values()]
    .sort((a, b) => b.similarity - a.similarity || a.at - b.at)
    .slice(0, MAX_NAME_GUARD_QUESTIONS)
    .map((f, i) => {
      return {
        id: `name-guard-${i + 1}`,
        question: `The transcript names "${f.phrase}", which is not in your lore. Did they mean ${f.canonical}? If so, answer with the right name; if "${f.phrase}" is someone new, say who they are.`,
        context: around(text, f.at, f.phrase.length),
      }
    })
}

/** Words that open a sentence, a bullet or a line of speech are capitalised
 *  whether or not they are names. */
const OPENS_SENTENCE = /(?:^|[.!?:…]["'”’)]*|["“‘(]|[-*•])\s*$/

/**
 * Names in `text` that `source` never uses, for a text written from `source`
 * alone. A capitalised word counts when it stands inside a sentence, or when
 * it opens one and sounds like a name `source` does use ("Silverbrok" for
 * Silverbrook); any other word that opens a sentence is taken as an ordinary one.
 */
export function namesNotIn(source: string, text: string): string[] {
  const WORD = /\p{L}[\p{L}\p{M}'’-]*/gu
  const plain = (word: string) => word.replace(/['’]s?$/, '')
  const isName = (word: string) => /^\p{Lu}/u.test(word) && word.length > 1
  const used = new Set((source.match(WORD) ?? []).flatMap((w) => [w, plain(w), ...plain(w).split('-')]).map((w) => w.toLowerCase()))
  const names = [...new Set((source.match(WORD) ?? []).map(plain).filter(isName))].map((form) => ({ form, canonical: form }))

  const unknown = new Set<string>()
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(WORD)) {
      const word = plain(m[0])
      if (!isName(word) || used.has(word.toLowerCase())) continue
      if (OPENS_SENTENCE.test(line.slice(0, m.index)) && !closestLoreName(word, names)) continue
      unknown.add(word)
    }
  }
  return [...unknown]
}

/** The words around a mention, within its line: up to CONTEXT_CHARS either
 *  side, so a long line (or a transcript with no line breaks) still shows
 *  the mention itself. */
const CONTEXT_CHARS = 90
function around(text: string, at: number, length: number): string {
  const lineStart = text.lastIndexOf('\n', at) + 1
  const lineEnd = text.indexOf('\n', at + length)
  const from = Math.max(lineStart, at - CONTEXT_CHARS)
  const to = Math.min(lineEnd < 0 ? text.length : lineEnd, at + length + CONTEXT_CHARS)
  return `${from > lineStart ? '…' : ''}${text.slice(from, to).trim()}${to < (lineEnd < 0 ? text.length : lineEnd) ? '…' : ''}`
}
