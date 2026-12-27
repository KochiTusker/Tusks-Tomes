// Finding saved sessions by the words in them: who, where, or what was said.

import { transcriptToRead } from '../../../../shared/contracts/transcriptMarkers.js'

interface Searched {
  campaign: string
  sessionNumber: number
  chronicle: string
  condensed?: unknown
  extras?: unknown
  groundedTranscript?: string
}

export interface Search {
  /** Every one of them has to be there. */
  words: string[]
  /** From "session 7": that session, not any that says 7. */
  sessionNumber?: number
}

/** Letters shown on each side of the first word found. */
const AROUND = 70

/** Letters already looked at: a transcript holds few different ones, many
 *  thousand times. */
const known = new Map<string, string>()
function plainLetter(letter: string): string {
  let bare = known.get(letter)
  if (bare === undefined) {
    if ('‘’ʼ'.includes(letter)) bare = "'"
    else bare = (/\p{Script=Latin}/u.test(letter) ? letter.normalize('NFD')[0] : letter).toLowerCase()
    if (bare.length !== 1) bare = letter
    known.set(letter, bare)
  }
  return bare
}

/** Lower case, accents off, one kind of apostrophe, so "Elise's" finds
 *  "Élise’s". One letter stays one letter, so a place found in it is the same
 *  place in the text, which has to be NFC. */
const plain = (nfc: string): string => nfc.replace(/[^\x00-\x7f]/g, plainLetter).toLowerCase()

/** What was asked for; null when that is nothing. */
export function readSearch(asked: unknown): Search | null {
  if (typeof asked !== 'string') return null
  let sessionNumber: number | undefined
  const words = plain(asked.slice(0, 200).normalize('NFC'))
    .replace(/(?<!\p{L})session\s+(\d+)(?!\p{L}|\d)/u, (_, n) => {
      sessionNumber = Number(n)
      return ' '
    })
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean)
  return words.length || sessionNumber !== undefined ? { words, sessionNumber } : null
}

/** Where a word is in a text, or -1. A number is only found whole: 7 is not
 *  in 17. */
function placeOf(word: string, text: string): number {
  return /^\d+$/.test(word) ? text.search(new RegExp(`(?<!\\d)${word}(?!\\d)`)) : text.indexOf(word)
}

const LABELS = new Set(['kind', 'how', 'removed', 'choice', 'was', 'said'])

/** Every line of text inside a value whose shape only the page knows. */
function textIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  // A quote's kind (funny, dark), how it was said and what the user decided are
  // labels, not something anybody said; what was removed, or changed in a quote,
  // is out of the session. An exchange's own line is its turns again, with their labels.
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, v]) => (LABELS.has(key) || (key === 'line' && 'exchange' in value) ? [] : textIn(v)))
  return []
}

/** The text around the first of the words, '' when they are only in the
 *  session's name, or null when the session doesn't hold them all. */
export function foundAround(c: Searched, search: Search): string | null {
  if (search.sessionNumber !== undefined && search.sessionNumber !== c.sessionNumber) return null
  const name = plain(`${c.campaign} session ${c.sessionNumber}`.normalize('NFC'))
  const left = new Set(search.words.filter((w) => placeOf(w, name) < 0))
  let found: string | null = null
  // The transcript is by far the longest, so it is read last and only while
  // a word is still missing.
  for (const text of [() => c.chronicle ?? '', () => textIn(c.condensed).join('\n'), () => textIn(c.extras).join('\n'), () => transcriptToRead(c.groundedTranscript ?? '')]) {
    if (left.size === 0) break
    const nfc = text().normalize('NFC')
    const lower = plain(nfc)
    const here = [...left].map((w) => [w, placeOf(w, lower)] as const).filter(([, at]) => at >= 0)
    if (here.length === 0) continue
    for (const [w] of here) left.delete(w)
    const [word, at] = here.reduce((a, b) => (b[1] < a[1] ? b : a))
    found ??= around(nfc, at, word.length)
  }
  return left.size ? null : (found ?? '')
}

/** The words on each side, without the marks of a heading, none cut in two where there are spaces to cut at. */
function around(text: string, at: number, length: number): string {
  const start = Math.max(0, at - AROUND)
  const end = Math.min(text.length, at + length + AROUND)
  const from = start === 0 ? 0 : start + (/\s+/.exec(text.slice(start, at))?.index ?? 0)
  const to = end === text.length ? end : at + length + (/^.*(?=\s)/s.exec(text.slice(at + length, end))?.[0].length ?? end - at - length)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/^#+ /gm, '').replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}
