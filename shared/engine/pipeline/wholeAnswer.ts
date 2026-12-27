// Whether an answer covers the whole of the part it was asked about. A model
// that stops half-way leaves a stretch of the session out, and only some
// connections say so, so the text itself is looked at too. chunkedGenerate
// asks again in smaller pieces, cut and joined here.

import { splitWhereWeAre } from '../../contracts/sessionLedger.js'
import { tryParseJson } from './jsonExtract.js'
import { parseRefusalMarkers, REFUSAL_TAG_RE } from './refusalDetection.js'

/** What a phase answers with:
 *  - `copy`: the part itself, a word changed here and there (grounding);
 *  - `rewrite`: the part in other words, about as long (polish);
 *  - `prose`: the part told as a story (the chronicle);
 *  - `list`: JSON (the audit, extras);
 *  - `condensed`: JSON that its phase reads and asks for again by itself. */
export type AnswerKind = 'copy' | 'rewrite' | 'prose' | 'list' | 'condensed'

/** `cut`: it stops part-way, or leaves a stretch out. `thin`: next to nothing
 *  for so long a part. `unfinished`: its last sentence breaks off. The last two
 *  can be how a model writes, so they are asked about again but not held
 *  against it. */
export type Shortfall = 'cut' | 'thin' | 'unfinished'

/** Whether an answer from an AI asked to fill a gap leaves one itself. */
export const leavesOut = (short: Shortfall | null): boolean => short === 'cut' || short === 'thin'

/** Words in one stretch that is looked for in a copy. */
const WINDOW = 25

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const threes = (words: string[]): string[] => words.slice(2).map((w, i) => `${words[i]} ${words[i + 1]} ${w}`)

/** Whether a run of words in `source` has no trace in `reply`. A respelled name
 *  or a restored word breaks a few threes of a stretch, never most of them. */
function leavesStretchOut(reply: string, source: string): boolean {
  const said = new Set(threes(wordsOf(reply)))
  const words = wordsOf(source)
  const total = Math.floor(words.length / WINDOW)
  let run = 0
  for (let w = 0; w < total; w++) {
    const asked = threes(words.slice(w * WINDOW, (w + 1) * WINDOW))
    const found = asked.filter((t) => said.has(t)).length
    run = found < asked.length / 4 ? run + 1 : 0
    if (run >= 3 || (run === 2 && run / total >= 0.2)) {
      // Reworded throughout is not left out: what is left out makes it shorter.
      const missing = (run * source.length) / total
      if (source.length - reply.length >= missing / 2) return true
    }
  }
  return false
}

/** An ending that needs no full stop: "The End", or a signature. */
const CLOSING_RE = /^\W*\S+(?:\s+\S+){0,2}\W*$|^\s*[—–~-]\s*\S+(?:\s+\S+){0,7}$/

/** Whether the last line breaks off, in a text whose lines do end somewhere: a
 *  persona may write verse. */
function breaksOff(prose: string): boolean {
  const open = (line: string) => /[\p{L}\p{N},]$/u.test(line.replace(/[\s*_~`"'”’)\]]+$/u, ''))
  const lines = prose.split('\n').filter((l) => l.trim())
  const last = lines.at(-1) ?? ''
  return open(last) && !CLOSING_RE.test(last) && lines.slice(0, -1).filter(open).length <= lines.length / 4
}

/** What is wrong with `reply` as an answer about `source`, or null. */
export function shortfall(
  reply: string,
  source: string,
  kind: AnswerKind,
  { cutShort, expectJson }: { cutShort?: boolean; expectJson?: '[' | '{' } = {},
): Shortfall | null {
  if (cutShort) return 'cut'
  if (kind === 'condensed') return null
  if (kind === 'list') return expectJson && tryParseJson(reply, expectJson) === null ? 'cut' : null
  const long = source.length >= 600
  if (kind === 'copy' || kind === 'rewrite') {
    if (!reply.trim() && source.trim()) return 'cut'
    if (long && reply.trim().length < source.length / 2) return 'cut'
    return kind === 'copy' && leavesStretchOut(reply, source) ? 'cut' : null
  }
  if (source.length >= 1500 && reply.trim().length < Math.max(150, source.length / 50)) return 'thin'
  return long && breaksOff(splitWhereWeAre(reply).prose) ? 'unfinished' : null
}

/** Opens a passage an AI stopped part-way through; the mark for Repair closes
 *  it. Repair finds the passage by the two, however it was edited since. */
const KEPT_TAG_RE = /<!--\s*TUSKS-KEPT:([\w-]+)\s*-->\n?/g

/** Prose an AI stopped part-way through, with a mark after it that the reader
 *  sees and Repair finds. Repair writes the whole of it again. */
export const withCutMark = (prose: string, chunkIndex: number, total: number, id: string): string =>
  [
    `<!--TUSKS-KEPT:${id}-->`,
    prose,
    '',
    `> ⚠️ **Cut short here (part ${chunkIndex + 1} of ${total}).** The AI stopped part-way through this passage. Use **Repair what is missing** to have it written again from the transcript.`,
    `<!--TUSKS-REFUSAL:${id}-->`,
  ].join('\n')

/** A chronicle without the hidden tags Repair looks for, for a person to read. */
export const withoutTags = (chronicle: string): string => chronicle.replace(KEPT_TAG_RE, '').replace(REFUSAL_TAG_RE, '')

/** The part of a chronicle that `marker` stands for, as it is there now. */
export function markedPart(chronicle: string, marker: string): string | null {
  const as = marker.trim()
  if (as && chronicle.includes(as)) return as
  const [id] = parseRefusalMarkers(marker)
  const opens = [...chronicle.matchAll(KEPT_TAG_RE)].find((m) => m[1] === id)?.index
  if (opens === undefined) return null
  const closes = [...chronicle.matchAll(REFUSAL_TAG_RE)].find((m) => m[1] === id && m.index > opens)
  return closes ? chronicle.slice(opens, closes.index + closes[0].length) : null
}

/** For each piece of a chronicle, whether it holds any of a part that Repair
 *  looks for: its mark, or the kept words before it. */
export function holdsMarkedPart(pieces: string[]): boolean[] {
  let open = false
  return pieces.map((piece) => {
    const tags = [...piece.matchAll(/<!--\s*TUSKS-(KEPT|REFUSAL):/g)]
    const holds = open || tags.length > 0
    if (tags.length > 0) open = tags.at(-1)![1] === 'KEPT'
    return holds
  })
}

/** A chronicle without the marks where a part is missing, for an AI to read. */
export const withoutMarks = (chronicle: string): string =>
  !chronicle.includes('TUSKS-REFUSAL') ? chronicle : chronicle.replace(KEPT_TAG_RE, '').replace(/(?:^> ⚠️ .*\n)?<!--\s*TUSKS-REFUSAL:[\w-]+\s*-->/gm, '').replace(/\n{3,}/g, '\n\n')

/** The stretch of `text` between two fractions of it, cut at line starts, or
 *  between words where a line is too long for that. The stretches of
 *  neighbouring fractions meet without a gap. */
export function stretchOf(text: string, from: number, to: number): string {
  const cutAt = (at: number): number => {
    if (at <= 0) return 0
    if (at >= 1) return text.length
    const near = Math.round(at * text.length)
    const reach = text.length / 8
    const line = text.lastIndexOf('\n', near)
    if (line >= 0 && near - line <= reach) return line + 1
    const next = text.indexOf('\n', near)
    if (next >= 0 && next - near <= reach) return next + 1
    const space = text.lastIndexOf(' ', near)
    return space > 0 ? space + 1 : near
  }
  return text.slice(cutAt(from), cutAt(to))
}

/** The answers about neighbouring pieces, as one answer about them all. */
export function joinAnswers(replies: string[], expectJson?: '[' | '{'): string {
  if (!expectJson) {
    // Only the last piece's "where we are" note is about where the part ends.
    const proses = replies.map((r, i) => (i < replies.length - 1 ? splitWhereWeAre(r).prose : r).trim())
    return proses.filter(Boolean).join('\n\n')
  }
  const read = replies.map((r) => tryParseJson<unknown>(r, expectJson))
  if (expectJson === '[') return JSON.stringify(read.flatMap((r) => (Array.isArray(r) ? r : [])))
  const joined: Record<string, unknown> = {}
  for (const one of read) {
    for (const [key, value] of Object.entries((one ?? {}) as Record<string, unknown>)) {
      const before = joined[key]
      if (Array.isArray(before) && Array.isArray(value)) joined[key] = [...before, ...(value as unknown[])]
      else if (typeof before === 'string' && typeof value === 'string') joined[key] = `${before}\n\n${value}`
      else joined[key] ??= value
    }
  }
  return JSON.stringify(joined)
}
