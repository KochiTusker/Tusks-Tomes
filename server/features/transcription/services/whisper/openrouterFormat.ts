// OpenRouter's transcription answer, read into the shared contract.
//
// The sibling of whisperCppFormat.ts: each engine has one file that turns its
// own output into `Segment[]`, and nothing past it knows which engine ran.
// Times here are relative to the PIECE the engine was given; pieces.ts moves
// them back to the track.

import type { Segment, Word } from './invoke.js'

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
  return (s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -1
}

/**
 * Piece-relative segments from one answer. Every time is clamped to the
 * piece, so a word reported a few milliseconds past the end of the audio it
 * was given cannot spill into the next piece. Words go to the segment that
 * holds their midpoint (or the nearest one); a provider that returns words
 * but no segments gets one segment for the piece. Audio-event tags such as
 * "(laughter)" are not words and are left out, as local Whisper leaves them.
 */
export function parseOpenRouterTranscript(answer: OpenRouterTranscript, pieceMs: number): Segment[] {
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
    if (words.length === 0 || (answer.segments?.length ?? 0) > 0) return []
    return [
      {
        startMs: words[0].startMs,
        endMs: words[words.length - 1].endMs,
        text: (answer.text ?? '').trim() || words.map((w) => w.text).join(' '),
        words,
        confidence: null,
      },
    ]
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
  // A segment's span follows its words when it has them: words are the finer
  // measurement, and liveQueue places and splits cues by them.
  for (const s of segments) {
    if (s.words.length > 0) {
      s.startMs = s.words[0].startMs
      s.endMs = s.words[s.words.length - 1].endMs
    }
  }
  return segments
}
