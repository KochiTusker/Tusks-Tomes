// What Phase 4 (Extras) is shown around each chunk, beyond the chunk itself.
//
// Two problems this addresses, both about funny moments:
//
//  1. Chunk boundaries cut conversations in half. Chunks are packed without
//     overlap, so an exchange whose setup sits at the end of one chunk and
//     whose payoff opens the next is seen whole by neither call. Each chunk
//     therefore also gets a read-only margin of the lines either side of it,
//     the same idea as Phase 3's Prior Chronicle Tail. The prompt tells the
//     model to use the margins to finish a moment, never to report one that
//     lies wholly inside them, and `appendNovelQuotes` lets a fuller copy of
//     a moment replace a cut-off one when both chunks report it.
//
//  2. Which moments get picked varies a lot between models. The transcript
//     already records where the table laughed: Whisper writes laughter out
//     ("hahaha", "ha ha"), and other sources mark it ("(laughs)"). Laughter
//     follows the joke, so each burst points at the line just before it.
//     Those points are listed for the model as hints, which gives every
//     model the same evidence of what the table found funny, instead of
//     leaving it to each model's own sense of humour.
//
// Both are deterministic and read only the text Phase 4 already receives, so
// they work the same for every transcript source and every provider. A
// session transcribed from per-player tracks also carries `[loud]` on lines a
// player said well above their own normal level (measured on the server from
// that player's audio); those count as reactions here too, and are strongest
// when several players spike together or a spike comes with laughter.

import { EXTRAS_EARLIER_MAX_CHARS } from '../providers/chunking.js'
import { besideLabel } from './chunker.js'
import { LOUD_MARKER, stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'

/** Upper bound on each margin. About forty transcript lines: enough for the
 *  setup of a bit that started before the chunk, without re-sending a large
 *  share of the neighbouring chunk. */
export const EXTRAS_MARGIN_MAX_CHARS = 2_500

/** Margins never exceed this share of the chunk itself, so small (local
 *  model) chunks get proportionally small margins. */
const MARGIN_SHARE_OF_CHUNK = 0.1

/** At most this many reaction hints per chunk; the strongest are kept. */
export const MAX_REACTION_HINTS = 12

const ANCHOR_MAX_CHARS = 140

export type ExtrasMargins = { before: string; after: string }

function marginSize(chunk: string): number {
  return Math.min(EXTRAS_MARGIN_MAX_CHARS, Math.round(chunk.length * MARGIN_SHARE_OF_CHUNK))
}

/** Last `max` characters of `text`, starting on a whole line where possible. */
function tailOnLine(text: string, max: number): string {
  if (max <= 0 || !text) return ''
  if (text.length <= max) return text.trim()
  const slice = text.slice(besideLabel(text, text.length - max))
  const nl = slice.indexOf('\n')
  return (nl >= 0 && nl < slice.length - 1 ? slice.slice(nl + 1) : slice).trim()
}

/** First `max` characters of `text`, ending on a whole line where possible. */
function headOnLine(text: string, max: number): string {
  if (max <= 0 || !text) return ''
  if (text.length <= max) return text.trim()
  const slice = text.slice(0, besideLabel(text, max))
  const nl = slice.lastIndexOf('\n')
  return (nl > 0 ? slice.slice(0, nl) : slice).trim()
}

/** The read-only lines either side of part `index`. */
export function extrasMargins(chunks: string[], index: number): ExtrasMargins {
  const size = marginSize(chunks[index] ?? '')
  return {
    before: index > 0 ? tailOnLine(chunks[index - 1], size) : '',
    after: index < chunks.length - 1 ? headOnLine(chunks[index + 1], size) : '',
  }
}

/** What was said before the margin that opens part `index`, for background. */
export function extrasEarlier(chunks: string[], index: number): string {
  if (index === 0) return ''
  const previous = chunks[index - 1]
  const { before } = extrasMargins(chunks, index)
  const end = previous.trimEnd().length - before.length
  return tailOnLine(previous.slice(0, Math.max(0, end)).trimEnd(), EXTRAS_EARLIER_MAX_CHARS)
}

// ----- table reactions -----

// Written-out laughter, as speech-to-text and captioners render it. A single
// "ha" is left out on purpose: it is as often a word ("ha, got you") as a
// laugh. Matching is per line.
const LAUGH_RE = new RegExp(
  [
    String.raw`\b[ab]?ha(?:ha)+h?\b`, // haha, hahaha, ahaha, bahaha
    String.raw`\bha(?:[\s,.!-]+ha)+\b`, // ha ha, ha, ha, ha-ha
    String.raw`\bhe(?:he)+\b`, // hehe
    String.raw`\bhe(?:[\s,.!-]+he)+\b`, // he he
    String.raw`\blo+l\b`,
    String.raw`\blmf?ao+\b`,
    String.raw`\brofl\b`,
    String.raw`[([*]\s*(?:laugh|laughs|laughing|laughter|chuckles?|chuckling|giggles?|giggling|cackles?|cackling)\s*[)\]*]`,
  ].join('|'),
  'i',
)

const BRACKET_SPEAKER_RE = /^\s*\[((?:[^\][]|\[[^\][]{0,40}\]){1,170})\]\s*(.*)$/
const COLON_SPEAKER_RE = /^\s*([A-Z][A-Za-z' .()-]{0,60}):\s+(.*)$/

type Line = { speaker: string; text: string; loud: boolean }

function parseLine(raw: string): Line {
  const loud = raw.includes(LOUD_MARKER)
  const clean = loud ? stripTranscriptMarkers(raw) : raw
  const b = BRACKET_SPEAKER_RE.exec(clean)
  if (b) return { speaker: b[1].trim(), text: b[2].trim(), loud }
  const c = COLON_SPEAKER_RE.exec(clean)
  if (c) return { speaker: c[1].trim(), text: c[2].trim(), loud }
  return { speaker: '', text: clean.trim(), loud }
}

export function isLaughter(text: string): boolean {
  return LAUGH_RE.test(text)
}

/** Seven lines that each change speaker, in few words: people talking over
 *  each other, which is about ten seconds of play. */
const QUICK_LINES = 7
const QUICK_MAX_WORDS = 45

export function isQuickBackAndForth(rawLines: string[]): boolean {
  const lines = rawLines.map(parseLine)
  return lines.some((_, i) => {
    const run = lines.slice(i, i + QUICK_LINES)
    return (
      run.length === QUICK_LINES &&
      run.every((l, k) => l.speaker && (k === 0 || l.speaker !== run[k - 1].speaker)) &&
      run.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0) <= QUICK_MAX_WORDS
    )
  })
}

const FILLER_WORDS_RE = /\b(?:oh|ah|aw|god|omg|my|no|man|dude|wow|okay|ok|yeah|yes)\b/gi

/** True when the line is nothing BUT laughter (plus "oh my god" and the
 *  like) — a reaction, not a line that also says something. */
function isOnlyLaughter(text: string): boolean {
  if (!isLaughter(text)) return false
  const rest = text
    .replace(new RegExp(LAUGH_RE.source, 'gi'), ' ')
    .replace(FILLER_WORDS_RE, ' ')
    .replace(/[\s.,!?'"…-]+/g, '')
  return rest.length === 0
}

/** True when a line OPENS with laughter ("Hahaha, you can't do that"): the
 *  speaker is reacting to what came before, not to their own words. */
function opensWithLaughter(text: string): boolean {
  const m = LAUGH_RE.exec(text)
  return m !== null && text.slice(0, m.index).replace(/[\s"'(*[]+/g, '').length === 0
}

/** A loud line this short ("WHAT?!", "No way!") is a reaction to the line
 *  before it, not a moment of its own. */
const SHORT_REACTION_WORDS = 4

function isShortLoud(l: Line): boolean {
  return l.loud && l.text.split(/\s+/).filter(Boolean).length <= SHORT_REACTION_WORDS
}

/** A line that belongs to a burst of reaction once one has started. */
function isReaction(l: Line): boolean {
  return isOnlyLaughter(l.text) || isShortLoud(l)
}

export type ReactionHint = {
  /** The line the reaction followed — most likely the payoff. When the
   *  speaker themselves laughed or got loud on a line with real words,
   *  it is that line. */
  anchor: { speaker: string; text: string }
  /** Distinct people laughing, in order. Unnamed speakers are counted once. */
  laughers: string[]
  /** Distinct people whose line was marked loud, in order. */
  loud: string[]
}

/**
 * Points in `chunk` where the table reacted — written-out laughter, or a
 * line marked `[loud]` by the session's loudness pass — each tied to the
 * line the reaction followed. `before` is the read-only margin: it can
 * supply the anchor for a reaction that opens the chunk, but a reaction
 * inside it belongs to the previous chunk and is not reported here.
 */
export function findReactionHints(chunk: string, before = ''): ReactionHint[] {
  const marginLines = before.split(/\r?\n/).filter((l) => l.trim())
  const chunkLines = chunk.split(/\r?\n/).filter((l) => l.trim())
  const lines = [...marginLines, ...chunkLines].map(parseLine)
  const firstOwn = marginLines.length

  const hints: ReactionHint[] = []
  let i = firstOwn
  while (i < lines.length) {
    const first = lines[i]
    if (!isLaughter(first.text) && !first.loud) {
      i++
      continue
    }
    // One burst: this line plus the reactions right after it, allowing one
    // other line in between (someone talking over it).
    const laughers: string[] = []
    const loud: string[] = []
    const add = (l: Line) => {
      const who = l.speaker || '(unnamed)'
      if (isLaughter(l.text) && !laughers.includes(who)) laughers.push(who)
      if (l.loud && !loud.includes(who)) loud.push(who)
    }
    add(first)
    let end = i
    for (let j = i + 1; j < lines.length && j <= end + 2; j++) {
      if (isReaction(lines[j])) {
        add(lines[j])
        end = j
      }
    }
    // The anchor: the line itself when it carries real words the reaction
    // belongs to (the speaker cracked up at their own line, or said it
    // loudly), otherwise the nearest earlier line that is not a reaction.
    const reactsToPrevious = isOnlyLaughter(first.text) || opensWithLaughter(first.text) || isShortLoud(first)
    let anchor: Line | null = reactsToPrevious ? null : first
    for (let k = i - 1; !anchor && k >= 0 && k >= i - 3; k--) {
      if (!isReaction(lines[k])) anchor = lines[k]
    }
    if (anchor) hints.push({ anchor: { speaker: anchor.speaker, text: anchor.text }, laughers, loud })
    i = end + 1
  }

  if (hints.length <= MAX_REACTION_HINTS) return hints
  // Keep the strongest reactions, then restore source order. A raised voice is
  // as often drama as a joke, so it only decides between equal laughs.
  const stronger = (a: ReactionHint, b: ReactionHint) =>
    b.laughers.length - a.laughers.length || b.loud.length - a.loud.length
  const ranked = hints
    .map((h, idx) => ({ h, idx }))
    .sort((a, b) => stronger(a.h, b.h) || a.idx - b.idx)
    .slice(0, MAX_REACTION_HINTS)
    .sort((a, b) => a.idx - b.idx)
  return ranked.map((r) => r.h)
}

function clip(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > ANCHOR_MAX_CHARS ? `${t.slice(0, besideLabel(t, ANCHOR_MAX_CHARS - 1)).trimEnd()}…` : t
}

/** One bullet per hint, for the prompt. Empty when there are none. */
export function formatReactionHints(hints: ReactionHint[]): string {
  const people = (names: string[], verb: string) =>
    names.length === 1 ? `[${names[0]}] ${verb}` : `${names.length} people ${verb} (${names.map((n) => `[${n}]`).join(', ')})`
  return hints
    .map((h) => {
      const who = h.anchor.speaker ? `[${h.anchor.speaker}] ` : ''
      const parts: string[] = []
      if (h.laughers.length) parts.push(people(h.laughers, 'laughed'))
      if (h.loud.length) parts.push(people(h.loud, 'got loud'))
      return `- after ${who}"${clip(h.anchor.text)}" — ${parts.join('; ')}`
    })
    .join('\n')
}
