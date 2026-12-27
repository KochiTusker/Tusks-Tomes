// OpenRouter's transcription answer, read into the shared contract.
//
// The sibling of whisperCppFormat.ts: each engine has one file that turns its
// own output into `Segment[]`, and nothing past it knows which engine ran.
// Times here are relative to the PIECE the engine was given; pieces.ts moves
// them back to the track.

import type { Segment, Word } from './invoke.js'

/** The model's own "nobody is speaking" score, above which a line is doubted. */
const DOUBTED_FROM = 0.6

/** The part of a `verbose_json` answer this engine reads. */
export type OpenRouterTranscript = {
  text?: string
  language?: string
  duration?: number
  segments?: Array<{
    start: number
    end: number
    text: string
    avg_logprob?: number
    no_speech_prob?: number
  }>
  words?: Array<{ word: string; start: number; end: number; confidence?: number; type?: string }>
  usage?: { cost?: number; seconds?: number }
}

const toMs = (s: number): number => Math.round(s * 1000)

/**
 * The same rule faster-whisper applies with `no_speech_threshold=0.6`: a
 * segment the model itself thinks is probably not speech, and that it is not
 * confident about, is dropped. Without it a piece holding only a cough can
 * come back as a stock phrase ("Thank you.").
 */
function isNoSpeech(s: { no_speech_prob?: number; avg_logprob?: number }): boolean {
  return (s.no_speech_prob ?? 0) > DOUBTED_FROM && (s.avg_logprob ?? 0) < -1
}

/** A line that may be no speech at all: everywhere in the piece the answer
 *  placed it, and how sure the speech finder has to be before it is left out. */
export type DoubtedLine = { segment: Segment; startMs: number; endMs: number; noVoiceBelow: number }
export type ReadAnswer = { segments: Segment[]; doubted: DoubtedLine[] }

/** What Whisper writes most for a breath, a click or a hum. */
const STOCK_PHRASE = /^(thank you|thanks)( so much| very much)?$|^(bye )?bye$|^you$|\bfor watching\b|\bsubscribe\b/

/**
 * How little of a voice there must be, 0 to 1, for a line to be left out; null
 * when the line isn't in doubt. A lost word matters more than a made-up one, so
 * the limits are low. Measured with large-v3 on 8,074 recordings of a single
 * short word (Speech Commands: as they are, ten times quieter, and over
 * breathing, typing and hum) and on noise alone (ESC-50):
 * - 0.3 for a line the model scored as no speech, and for a stock phrase, since
 *   the provider seen in use scores the lines it makes up as speech;
 * - 0.1 for any other line of up to four words.
 * Together they left out 44 of 71 made-up lines, and 6 of the 8,074 words, no
 * "yes" or "no" among them. With no score to go by it was 38 of 71, and 4.
 */
function noVoiceBelow(text: string, score: number | undefined): number | null {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').trim()
  if ((score ?? 0) > DOUBTED_FROM || STOCK_PHRASE.test(words)) return 0.3
  return words.split(/\s+/).length <= 4 ? 0.1 : null
}

/** Whether an answer has text Tomes would keep and no times for its words. */
export function lacksTimings(answer: OpenRouterTranscript): boolean {
  if (!(answer.text ?? '').trim() || answer.words?.length) return false
  return !answer.segments?.length || answer.segments.some((s) => s.text.trim() && !isNoSpeech(s))
}

/** Whether every line Tomes would keep has at least its own start and end. */
export function placesItsLines(answer: OpenRouterTranscript): boolean {
  const lines = (answer.segments ?? []).filter((s) => s.text.trim())
  return lines.length > 0 && lines.every((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
}

/**
 * Piece-relative segments from one answer. Every time is clamped to the
 * piece, so a word reported a few milliseconds past the end of the audio it
 * was given cannot spill into the next piece. Words go to the segment that
 * holds their midpoint (or the nearest one); a provider that returns words
 * but no segments gets one segment for the piece. Audio-event tags such as
 * "(laughter)" are not words and are left out, as local Whisper leaves them.
 */
export function parseOpenRouterTranscript(answer: OpenRouterTranscript, pieceMs: number): ReadAnswer {
  const clamp = (ms: number): number => Math.min(Math.max(ms, 0), pieceMs)
  const kept = (answer.segments ?? []).filter((s) => s.text.trim() && !isNoSpeech(s))
  const dropped = (answer.segments ?? []).filter((s) => isNoSpeech(s))
  const inDropped = (ms: number): boolean => dropped.some((d) => ms >= toMs(d.start) && ms <= toMs(d.end))

  const words: Word[] = (answer.words ?? [])
    .filter((w) => (w.type ?? 'word') === 'word' && w.word.trim())
    .map((w) => ({
      startMs: clamp(toMs(w.start)),
      endMs: clamp(toMs(w.end)),
      text: w.word.trim(),
      confidence: typeof w.confidence === 'number' ? w.confidence : null,
    }))
    .filter((w) => !inDropped((w.startMs + w.endMs) / 2))

  if (kept.length === 0) {
    if (words.length === 0 || (answer.segments?.length ?? 0) > 0) return { segments: [], doubted: [] }
    const segments: Segment[] = [
      {
        startMs: words[0].startMs,
        endMs: words[words.length - 1].endMs,
        text: (answer.text ?? '').trim() || words.map((w) => w.text).join(' '),
        words,
        confidence: null,
      },
    ]
    const [segment] = segments
    const limit = noVoiceBelow(segment.text, undefined)
    return { segments, doubted: limit === null ? [] : [{ segment, startMs: segment.startMs, endMs: segment.endMs, noVoiceBelow: limit }] }
  }

  const segments: Segment[] = kept.map((s) => ({
    startMs: clamp(toMs(s.start)),
    endMs: clamp(toMs(s.end)),
    text: s.text.trim(),
    words: [],
    confidence: typeof s.avg_logprob === 'number' ? s.avg_logprob : null,
  }))
  for (const w of words) {
    const mid = (w.startMs + w.endMs) / 2
    let best = segments[0]
    let bestDistance = Infinity
    for (const s of segments) {
      const d = mid < s.startMs ? s.startMs - mid : mid > s.endMs ? mid - s.endMs : 0
      if (d < bestDistance) {
        best = s
        bestDistance = d
      }
    }
    best.words.push(w)
  }
  const placed = segments.map((s) => ({ startMs: s.startMs, endMs: s.endMs }))
  // A segment's span follows its words when it has them: words are the finer
  // measurement, and liveQueue places and splits cues by them.
  for (const s of segments) {
    if (s.words.length > 0) {
      s.startMs = s.words[0].startMs
      s.endMs = s.words[s.words.length - 1].endMs
    }
  }
  const doubted = segments.flatMap((segment, i) => {
    const limit = noVoiceBelow(segment.text, kept[i].no_speech_prob)
    if (limit === null) return []
    return [{
      segment,
      startMs: Math.min(placed[i].startMs, segment.startMs),
      endMs: Math.max(placed[i].endMs, segment.endMs),
      noVoiceBelow: limit,
    }]
  })
  return { segments, doubted }
}
