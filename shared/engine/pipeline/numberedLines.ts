// Moments picked by line number.
//
// An AI that has to copy a scene out saves itself work: it keeps the punchline
// and drops the lines that set it up or answer it. So each line of the
// transcript is sent with a number, the AI says on which line a moment starts and
// ends, and the lines themselves are taken from the transcript. A long scene
// costs it no more than a short one, and no word can be made up.
//
// The answer is turned into the shape a copied one has, so everything after it
// (the checks, the order, the last sort) is the same for both.

import { stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'
import { SOUND_RE, readSource, wordsOf } from './momentLines.js'
import { MAX_EXCHANGE_TURNS } from './quotes.js'

/** As many lines as this may lack a name of their own, or hold several turns,
 *  before the numbers would credit words to the wrong person. */
const MOST_UNCLEAR = 0.1
/** A "moment" with more spoken lines than this is a mistake in the numbers. */
const MOST_LINES = 120
/** Leaving out more lines than this between two is shown as "…". */
const LEFT_OUT_UNSEEN = 3
/** What may stand before a speaker's name, and after it. */
const BEFORE_NAME_RE = /^[\s\d:.,[\](*-]*$/
const AFTER_NAME_RE = /^\**(?:[\])]\**:?|:)\**(?=\s|$)/
const TIME_NOTE_RE = /\[\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\]/g

type Said = { speaker: string; text: string }
type Turn = { speaker: string; line: string; how?: 'narrated' | 'table'; gap?: true }
type Pick = { first: number; last: number; shown: Set<number>; entry: Record<string, unknown>; how: Map<number, Turn['how']>; voices: Map<number, string> }

export type NumberedLines = {
  /** The parts, each line with its number, to be cut and sent as the plain ones are. */
  parts: string[]
  /** A piece of part `index` with the numbers its lines have there; null when it
   *  isn't made of that part's lines. */
  piece: (text: string, index: number) => string | null
  /** An answer with its line numbers replaced by what was said there. Its quotes
   *  are those of every answer so far: a scene cut in two by the end of a part is
   *  picked in both, and only the numbers say that the two are one. */
  spokenIn: <T>(answer: T) => T
}

const rowsOf = (text: string) => text.split(/\r?\n/)
// Written the way a numbered list is, which is how a speaker's label is still
// known for one after it (see shared/engine/providers/speakerNames.ts).
const numbered = (row: string, n: number) => (row.trim() ? `${n}. ${row.trim()}` : row)
/** The words of a line as a reader is shown them. A time somebody says stays. */
const shownWords = (text: string) => stripTranscriptMarkers(text).replace(SOUND_RE, ' ').replace(TIME_NOTE_RE, ' ').replace(/\s+/g, ' ').trim()

/** What `row` has before its words when it opens with `name` as a label. */
function labelOf(row: string, name: string): string | null {
  const at = name ? row.indexOf(name) : -1
  if (at < 0 || !BEFORE_NAME_RE.test(row.slice(0, at))) return null
  const after = AFTER_NAME_RE.exec(row.slice(at + name.length))
  return after && row.slice(0, at + name.length + after[0].length)
}

/** Who says what on each of `rows`, by its number from 1, or null when too many
 *  don't say so themselves. */
function readRows(rows: string[]): Map<number, Said[]> | null {
  const said = new Map<number, Said[]>()
  const read = new Map<number, Said[]>()
  for (const { row, speech, text } of readSource(rows.join('\n')).lines()) read.set(row + 1, [...(read.get(row + 1) ?? []), { speaker: speech.name, text }])
  let unclear = 0
  for (const [n, turns] of read) {
    const row = stripTranscriptMarkers(rows[n - 1])
    const label = labelOf(row, turns[0].speaker)
    if (!label || turns.length > 1) unclear++
    said.set(n, turns.length > 1 ? turns : [{ speaker: turns[0].speaker, text: shownWords(row.slice(label?.length ?? 0)) }])
  }
  if (!read.size || unclear > read.size * MOST_UNCLEAR) return null
  // "Hmm." has no words to look up, and may be how somebody took the joke.
  const names = [...new Set([...said.values()].map((turns) => turns[0].speaker))]
  for (const [i, row] of rows.entries()) {
    if (said.has(i + 1) || !row.trim()) continue
    const speaker = names.find((name) => labelOf(row, name) !== null)
    const text = speaker === undefined ? '' : shownWords(row.slice(labelOf(row, speaker)!.length))
    if (speaker !== undefined && /[\p{L}\p{N}]/u.test(text.replace(/\[[^\]]*\]/g, ''))) said.set(i + 1, [{ speaker, text }])
  }
  return said
}

/** Numbers the lines of `chunks`, or null for a text whose lines don't say who speaks. */
export function numberLines(chunks: readonly string[]): NumberedLines | null {
  const rows = chunks.map(rowsOf)
  const starts: number[] = []
  let count = 1
  for (const part of rows) {
    starts.push(count)
    count += part.length
  }
  const read = readRows(rows.flat())
  if (!read) return null
  const said = read
  const people = [...new Set([...said.values()].flatMap((turns) => turns.map((t) => t.speaker)))].map(wordsOf)
  /** Whether that is one of the speakers, and not somebody the DM voices. */
  const isAtTable = (who: string) => {
    const words = wordsOf(who)
    return people.some((all) => words.every((w) => all.includes(w)))
  }
  const picked: unknown[] = []

  const lineNumber = (raw: unknown): number | null => {
    const n = typeof raw === 'string' ? Number(raw.trim()) : raw
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n < count ? n : null
  }
  const numbersIn = (raw: unknown): number[] => (Array.isArray(raw) ? raw : []).map(lineNumber).filter((n): n is number => n !== null)

  /** Many transcripts have an empty row between any two. */
  const spokenLines = (first: number, last: number): number => {
    let lines = 0
    for (let n = first; n <= last; n++) if (said.has(n)) lines++
    return lines
  }

  function readPick(raw: unknown): Pick | null {
    if (!raw || typeof raw !== 'object') return null
    const { from, to, leave_out, narrated, table, voices, ...entry } = raw as Record<string, unknown>
    const [first, last] = [lineNumber(from), lineNumber(to ?? from)]
    if (first === null || last === null || last < first || spokenLines(first, last) > MOST_LINES) return null
    const out = new Set(numbersIn(leave_out))
    const shown = new Set(Array.from({ length: last - first + 1 }, (_, i) => first + i).filter((n) => !out.has(n)))
    const how: Pick['how'] = new Map([...numbersIn(narrated).map((n) => [n, 'narrated'] as const), ...numbersIn(table).map((n) => [n, 'table'] as const)])
    const named = voices && typeof voices === 'object' ? Object.entries(voices) : []
    return {
      first,
      last,
      shown,
      entry,
      how,
      voices: new Map(named.flatMap(([n, who]) => (lineNumber(n) !== null && typeof who === 'string' && who.trim() ? [[Number(n), who.trim()] as const] : []))),
    }
  }

  /** Two picks that share lines are one moment, told by the longer of the two.
   *  Where that would be too long, the second goes without what the first has. */
  function together(picks: Pick[]): Pick[] {
    let apart: Pick[] = []
    for (const next of [...picks].sort((a, b) => a.first - b.first)) {
      let pick = next
      for (const before of apart.filter((p) => p.last >= next.first)) {
        const own = [...pick.shown].filter((n) => !before.shown.has(n))
        if (own.length === pick.shown.size) continue
        const [main, other] = pick.shown.size > before.shown.size ? [pick, before] : [before, pick]
        const both = {
          first: Math.min(before.first, pick.first),
          last: Math.max(before.last, pick.last),
          shown: new Set([...before.shown, ...pick.shown]),
          entry: main.entry,
          how: new Map([...other.how, ...main.how]),
          voices: new Map([...other.voices, ...main.voices]),
        }
        if (spokenLines(both.first, both.last) <= MOST_LINES && turnsOf(both).length <= MAX_EXCHANGE_TURNS) {
          apart = apart.filter((p) => p !== before)
          pick = both
        } else pick = { ...pick, shown: new Set(own) }
      }
      if (pick.shown.size) apart.push(pick)
    }
    return apart.sort((a, b) => a.first - b.first)
  }

  function turnsOf({ first, last, shown, how, voices }: Pick): Turn[] {
    const turns: Turn[] = []
    let left = 0
    for (let n = first; n <= last; n++) {
      if (!shown.has(n)) {
        left++
        continue
      }
      const here = said.get(n) ?? []
      for (const { speaker: name, text } of here) {
        // On a line of several turns, nothing says whose the note is.
        const voice = voices.get(n)
        const speaker = here.length === 1 && voice && !isAtTable(voice) ? voice : name
        const manner = here.length === 1 ? how.get(n) : undefined
        const before = turns[turns.length - 1]
        const gap = before !== undefined && left > LEFT_OUT_UNSEEN
        left = 0
        if (before && !gap && before.speaker === speaker && before.how === manner) before.line += ` ${text}`
        else turns.push({ speaker, line: text, ...(manner && { how: manner }), ...(gap && { gap }) })
      }
    }
    return turns
  }

  const spoken = (list: unknown, join: boolean): unknown => {
    if (!Array.isArray(list)) return list
    // An entry copied out after all is read as one.
    const byNumber = list.map((raw) => ({ raw, pick: readPick(raw) }))
    // Where even the most turns are too few, the end has the joke.
    const picks = byNumber.flatMap(({ pick }) => (pick ? [pick] : []))
    return [...(join ? together(picks) : picks).map((pick) => ({ ...pick.entry, exchange: turnsOf(pick).slice(-MAX_EXCHANGE_TURNS) })), ...byNumber.filter(({ pick }) => !pick).map(({ raw }) => raw)]
  }

  return {
    parts: rows.map((part, i) => part.map((row, k) => numbered(row, starts[i] + k)).join('\n')),
    piece: (text, index) => {
      const [piece, whole] = [rowsOf(text.trim()).map((r) => r.trim()), rows[index].map((r) => r.trim())]
      // The first and last line of a piece may be cut inside.
      const fits = (at: number) => piece.every((row, k) => whole[at + k] === row || ((k === 0 || k === piece.length - 1) && row !== '' && whole[at + k]?.includes(row)))
      for (let at = 0; at + piece.length <= whole.length; at++) if (fits(at)) return piece.map((row, k) => numbered(row, starts[index] + at + k)).join('\n')
      return null
    },
    spokenIn: (answer) => {
      if (!answer || typeof answer !== 'object') return answer
      const { quotes, jests, gore } = answer as Record<string, unknown>
      if (Array.isArray(quotes)) picked.push(...quotes)
      return { ...answer, quotes: spoken(picked, true), jests: spoken(jests, false), gore: spoken(gore, false) }
    },
  }
}
