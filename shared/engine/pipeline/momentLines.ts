// The spoken lines behind a jest or gore entry.
//
// Those two lists hold descriptions, and a description rarely carries what
// made the table laugh: the back-and-forth did. So the model also gives the
// lines, and they are kept in `ExtrasOutput.exchanges`, under the entry they
// belong to. An entry without any reads as it always has.
//
// Nothing the model says it heard is taken on trust: `lineChecker` keeps only
// lines that are in the text the model was reading, said by the person it
// names, in the order they were said.

import type { ExtrasOutput, QuoteTurn } from './types.js'
import { stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'
import { neverShown } from '../../lib/neverShown.js'
import { shownText, shownTurns, normalizeTurns } from './quotes.js'

type Exchanges = NonNullable<ExtrasOutput['exchanges']>

/** How far apart, in words, two neighbouring turns may sit in the source.
 *  Room for a side conversation, but not for a "yes" from another scene. */
export const MAX_GAP_WORDS = 400

/** Opens a word the captioner blanked out, followed by the letters it left:
 *  "f***" keeps the f and "[ __ ]" nothing. The model is asked to write the
 *  word in full. A character no transcript holds. */
const BLANKED = '\uE000'

const BLANKED_RE = /\[\s*_+\s*\]|(?<![*\p{L}\p{N}])(\p{L}{0,2})\*{2,}\p{L}*|\bbleep\b/giu
const BOLD_RE = /(?<![*\p{L}\p{N}])\*\*([^*\n]+)\*\*(?![*\p{L}\p{N}])/gu
/** Noted sounds, "(laughs)". */
export const SOUND_RE = /[[(*]\s*(?:(?:laugh|chuckl|giggl|cackl|sigh|gasp|cough)\w*|music|applause|inaudible|crosstalk)\s*[\])*]/gi
/** Those and time stamps, "[0:12]". */
const NOT_SPOKEN_RE = new RegExp(String.raw`\[?\b\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\b\]?|${SOUND_RE.source}`, 'gi')
/** Any other note in square brackets, "[unclear]" or "[clears throat]". */
const NOTE_RE = /\[\s*\p{Ll}[\p{L}' -]{0,30}\]/gu
const HESITATION_RE = /^(?:u+m+|u+h+|e+r+m*|h+m+)$/

/** The words of a line with case, punctuation, accents and hesitations taken
 *  out, since tidying those up does not change what was said. */
export function wordsOf(text: string): string[] {
  const words = stripTranscriptMarkers(text)
    .replace(BOLD_RE, '$1')
    .replace(NOT_SPOKEN_RE, ' ')
    .replace(NOTE_RE, ' ')
    .replace(BLANKED_RE, (_, start?: string) => ` ${BLANKED}${start ?? ''} `)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\p{M}'’‘]/gu, '')
    .match(/\uE000?[\p{L}\p{N}]+|\uE000/gu)
  return (words ?? []).filter((w) => !HESITATION_RE.test(w))
}

/** Everything one speaker says, each word with its place in the whole text. */
type Speech = { name: string; words: string[]; at: number[]; starts?: Map<string, number[]> }

/** A speaker at the start of a line: "[Zuri (Name)]", "(Zuri)" or "Zuri:". */
const TAG_RE = /^\s*(?:\[([^\]]{1,80})\]|\(([^)]{1,60})\)|(\p{Lu}[\p{L}\p{M}\p{N}'’ .()-]{0,60}):(?=\s))\s*(.*)$/u
/** The space before a bracketed tag further along the line. */
const TAG_INSIDE_RE = /[ \t](?=(\[[^\]\n]{1,80}\]|\([^)\n]{1,60}\))\s)/gu
const NAME_AND_PLAYER_RE = /^\[\p{L}[^()\]]*\([^()]+\)\]$/u

/** The bracketed tags that name a speaker rather than note something. */
function speakerTags(lines: string[]): Set<string> {
  const seen = new Map<string, number>()
  for (const line of lines) {
    const tag = /^\s*(\[[^\]]{1,80}\]|\([^)]{1,60}\))/.exec(line)?.[1]
    if (tag) seen.set(tag, (seen.get(tag) ?? 0) + 1)
  }
  // A transcript uses one kind of bracket for its speakers.
  const style = [...seen.keys()][0]?.[0]
  return new Set([...seen].filter(([tag, times]) => tag[0] === style && (times > 1 || /^.\p{Lu}/u.test(tag))).map(([tag]) => tag))
}

/** One line of the source as it stands there, without its speaker tag, which
 *  row of it that is, from 0, and where its first and last word are. */
export type SourceLine = { speech: Speech; text: string; row: number; from: number; to: number }

function speeches(source: string): { said: Speech[]; lines: SourceLine[] } {
  // Row by row, so that each keeps its place.
  const text = source
    .split('\n')
    .map((row) => stripTranscriptMarkers(row).replace(BOLD_RE, '$1').replace(NOT_SPOKEN_RE, ' '))
    .join('\n')
  const tags = speakerTags(text.split('\n'))
  const names = (tag: string) => tags.has(tag) || NAME_AND_PLAYER_RE.test(tag)
  const bySpeaker = new Map<string, Speech>()
  const spoken: SourceLine[] = []
  let speaker = ''
  let place = 0
  // A grounded transcript can hold many turns on one long line.
  const lines = text.split('\n').flatMap((line, row) =>
    line.replace(TAG_INSIDE_RE, (space, tag: string) => (names(tag) ? '\n' : space)).split('\n').map((raw) => ({ raw, row })),
  )
  for (const { raw, row } of lines) {
    const tag = TAG_RE.exec(raw)
    const bracketed = tag && (tag[1] ? `[${tag[1]}]` : tag[2] && `(${tag[2]})`)
    const tagged = tag && (!bracketed || names(bracketed))
    // A line with no name carries on from the one above it.
    if (tagged) speaker = tag[1] ?? tag[2] ?? tag[3]
    const speech = bySpeaker.get(speaker) ?? { name: speaker, words: [], at: [] }
    bySpeaker.set(speaker, speech)
    const line = tagged ? tag[4] : raw
    const from = place
    for (const word of wordsOf(line)) {
      speech.words.push(word)
      speech.at.push(place++)
    }
    if (place > from) spoken.push({ speech, text: line.replace(/\s+/g, ' ').trim(), row, from, to: place - 1 })
  }
  return { said: [...bySpeaker.values()], lines: spoken }
}

const DM_RE = /\b(?:dm|gm|dungeon master|game master)\b/i
const PLAIN_WORDS = new Set(['the', 'a', 'an', 'of', 'and'])

/** Whose lines a turn credited to `name` may be. A name the transcript uses,
 *  in full or in part, is that person. Any other is a character the DM was
 *  voicing, so the line has to be the DM's; where no one is tagged as the DM
 *  it may be anyone's. */
function speechesOf(name: string, said: Speech[]): Speech[] {
  const dm = said.filter((s) => DM_RE.test(s.name))
  if (DM_RE.test(name) && dm.length) return dm
  const words = wordsOf(name)
  const same = said.filter((s) => {
    const forms = [s.name, s.name.replace(/\(.*$/, ''), /\((.*)\)/.exec(s.name)?.[1] ?? '']
    return forms.some((form) => wordsOf(form).join(' ') === words.join(' '))
  })
  if (same.length) return same
  const partly = said.filter((s) => wordsOf(s.name).some((w) => words.includes(w) && !PLAIN_WORDS.has(w)))
  if (partly.length) return partly
  return dm.length ? dm : said
}

/** Whether `name` is the one the transcript tags these lines with, and not a
 *  character the DM was voicing in them. */
export function isTaggedAs(name: string, speech: Speech): boolean {
  const words = wordsOf(name)
  if (words.join(' ') === wordsOf(speech.name).join(' ')) return true
  // "Goblin King (DM)" is the king, not the DM.
  if (DM_RE.test(name) || DM_RE.test(speech.name)) return DM_RE.test(name.replace(/\(.*$/, '')) && DM_RE.test(speech.name)
  return wordsOf(speech.name).some((w) => words.includes(w) && !PLAIN_WORDS.has(w))
}

/** Where a line was said: its speaker and its first and last word, counted
 *  over the whole source. */
export type Place = { speech: Speech; from: number; to: number }

const saidAs = (said: string, word: string) =>
  said === word || (said.startsWith(BLANKED) && word.startsWith(said.slice(BLANKED.length)))

/** Where in `speech` a line that opens with `word` may start. */
function startsOf(speech: Speech, word: string): number[] {
  if (!speech.starts) {
    speech.starts = new Map()
    for (const [i, w] of speech.words.entries()) {
      const key = w.startsWith(BLANKED) ? BLANKED : w
      const all = speech.starts.get(key)
      if (all) all.push(i)
      else speech.starts.set(key, [i])
    }
  }
  const [same, blanked] = [speech.starts.get(word) ?? [], speech.starts.get(BLANKED) ?? []]
  return blanked.length ? [...new Set([...same, ...blanked])].sort((a, b) => a - b) : same
}

/** Every place where `words` were said in one go. A wholly blanked word fits
 *  anything, so at least one other has to match. */
function placesIn(speech: Speech, words: string[]): Place[] {
  const places: Place[] = []
  for (const i of startsOf(speech, words[0])) {
    if (i + words.length > speech.words.length) continue
    if (!words.every((w, j) => saidAs(speech.words[i + j], w))) continue
    if (words.every((_, j) => speech.words[i + j] === BLANKED)) continue
    const [from, to] = [speech.at[i], speech.at[i + words.length - 1]]
    if (to - from <= words.length + MAX_GAP_WORDS) places.push({ speech, from, to })
  }
  return places
}

/** Whether `next` can answer `previous`: later, close by, other words. */
export const follows = (next: Place, previous: Place) =>
  next.from > previous.from &&
  next.from - previous.to <= MAX_GAP_WORDS &&
  (next.speech !== previous.speech || next.from > previous.to)

/** The last word before and the first after something a quote leaves out. */
export type Gap = { from: number; to: number }
/** Whether what is between the words `from` and `to` is left out by one of `gaps`. */
export const leavesOut = (gaps: readonly Gap[], from: number, to: number) => to > from + 1 && gaps.some((g) => g.from <= from && to <= g.to)

/** Finds every place in `source` a turn may have been said, and gives its lines. */
export function readSource(source: string): { placesOf: (turn: QuoteTurn) => Place[]; isMurmur: (turn: QuoteTurn) => boolean; lines: () => SourceLine[] } {
  let read: ReturnType<typeof speeches> | undefined
  const once = () => (read ??= speeches(source))
  return {
    placesOf: (turn) => {
      const words = wordsOf(turn.line)
      return words.length ? speechesOf(turn.speaker, once().said).flatMap((speech) => placesIn(speech, words)) : []
    },
    // "Hmm." has no words to look up, so all that can be said is that they said it.
    isMurmur: ({ speaker, line }) => {
      if (!/[\p{L}\p{N}]/u.test(line.replace(SOUND_RE, ' ')) || wordsOf(line).length) return false
      const theirs = speechesOf(speaker, once().said)
      return source.split('\n').some((row) => row.includes(line.trim()) && theirs.some((s) => row.includes(s.name)))
    },
    lines: () => once().lines,
  }
}

/** How many of the words that count `text` has. */
export const countWords = (text: string): number => wordsOf(text).length

/** A check of model-supplied turns against `source`. It returns the longest
 *  unbroken stretch that really was said, or null when no back-and-forth is
 *  left. A line that fails ends the stretch: skipping over it would show one
 *  person answering something they never heard. In a source with no speaker
 *  tags, such as a chronicle, the words and order are checked but not who. A
 *  "Hmm." in between is kept when the source has one. */
export function lineChecker(source: string): (turns: QuoteTurn[]) => QuoteTurn[] | null {
  const { placesOf, isMurmur } = readSource(source)
  return (turns) => {
    let best: QuoteTurn[] = []
    let stretch: QuoteTurn[] = []
    let previous: Place[] = []
    for (const turn of turns) {
      if (stretch.length && isMurmur(turn)) {
        stretch = [...stretch, turn]
        continue
      }
      const places = placesOf(turn)
      const following = places.filter((next) => previous.some((p) => follows(next, p)))
      if (following.length) {
        stretch = [...stretch, turn]
        previous = following
      } else {
        stretch = places.length ? [turn] : []
        previous = places
      }
      if (stretch.length > best.length) best = stretch
    }
    return new Set(best.map((t) => t.speaker)).size >= 2 ? best : null
  }
}

/** One jest or gore entry as the model gives it: text alone, or the
 *  description with its lines. */
function readMoment(raw: unknown): { text: string; turns: QuoteTurn[] } | null {
  const rec = (raw && typeof raw === 'object' ? raw : { moment: raw }) as Record<string, unknown>
  const text = typeof rec.moment === 'string' ? stripTranscriptMarkers(rec.moment) : ''
  return text ? { text, turns: normalizeTurns(rec.exchange) } : null
}

/** The jest and gore lists of one model answer, with the lines that check out
 *  against the text it was reading. */
export function readMoments(
  parsed: { jests?: unknown; gore?: unknown },
  check: ReturnType<typeof lineChecker>,
): Pick<ExtrasOutput, 'jests' | 'gore' | 'exchanges'> {
  const exchanges: Exchanges = {}
  const read = (list: unknown): string[] =>
    (Array.isArray(list) ? list : []).flatMap((raw) => {
      const moment = readMoment(raw)
      if (!moment) return []
      const lines = check(moment.turns)
      if (neverShown([moment.text, ...(lines ?? []).map((l) => l.line)].join('\n'))) return []
      if (lines) exchanges[moment.text] = lines
      return [moment.text]
    })
  return { jests: read(parsed.jests), gore: read(parsed.gore), ...withExchanges(exchanges) }
}

/** `extras` with `exchanges` read from anything saved or joined together,
 *  holding only what belongs to an entry still in the lists. */
export function keepExchanges(extras: ExtrasOutput, ...from: unknown[]): ExtrasOutput {
  const saved = from.filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
  const kept: Exchanges = {}
  for (const text of [...extras.jests, ...extras.gore]) {
    const turns = saved.map((s) => (Object.hasOwn(s, text) ? normalizeTurns(s[text]) : [])).find((t) => t.length > 0)
    if (turns) kept[text] = turns
  }
  const { exchanges: _, ...lists } = extras
  return { ...lists, ...withExchanges(kept) }
}

/** The field, or nothing at all when it would be empty. */
function withExchanges(exchanges: Exchanges): Pick<ExtrasOutput, 'exchanges'> {
  return Object.keys(exchanges).length ? { exchanges } : {}
}

/** The lines behind a jest or gore entry, if it has any. */
export function linesBehind(extras: Pick<ExtrasOutput, 'exchanges'> | null | undefined, entry: string): QuoteTurn[] {
  const { exchanges } = extras ?? {}
  return exchanges && Object.hasOwn(exchanges, entry) ? normalizeTurns(exchanges[entry]) : []
}

/** Flat text form of an entry, for the clipboard and the Reforge before/after. */
export function entryToPlainText(extras: Pick<ExtrasOutput, 'exchanges'> | null | undefined, entry: string): string {
  const turns = linesBehind(extras, entry)
  return turns.length ? `${entry} ${shownText(shownTurns(turns))}` : entry
}
