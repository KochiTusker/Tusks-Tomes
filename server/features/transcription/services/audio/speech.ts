// Where a player is speaking, and how that speech is cut into pieces.
//
// A Craig track is one player's microphone for the whole session. Discord's
// noise gate means the track is true digital silence whenever that player is
// not talking, so most of a track is nothing at all. Cutting a track into
// pieces at those silences lets a cloud engine take it (OpenRouter's
// providers stop after about a minute per request), lets pieces run side by
// side, and means the silence is never sent or paid for.
//
// The one hard rule is that ONLY silence is cut. Every rule below leans
// towards keeping audio: the level line is low, a quiet stretch has to last
// two seconds before it splits pieces, and each piece keeps a cushion either
// side. Every number is in whole milliseconds of the original track, and the
// tests pin each step.

import { DIGITAL_SILENCE_DB, SILENCE_FLOOR_DB } from './levels.js'

/** A stretch of the track, in milliseconds from its start. */
export type Span = { startMs: number; endMs: number }

/** Frame size the speech finder measures in. Fine enough that a cushion of
 *  a few hundred milliseconds is many frames wide. */
export const SPEECH_FRAME_MS = 10

/** The highest the speech line may sit. Quiet talk is still louder than
 *  this; anything above it would start to drop real words. */
export const SPEECH_THRESHOLD_CAP_DB = -40

/**
 * The level above which a frame counts as speech, for one track.
 *
 * The track's noise floor is its quietest tenth of frames, never its median:
 * a track that is mostly talk has a median that IS talk, and a line above it
 * would throw the talk away. On a gated Discord track the floor is digital
 * silence and the line is the shared floor (SILENCE_FLOOR_DB, the same line
 * the `[loud]` tags use). A track whose microphone was never gated has a
 * floor of its own; there the line sits 10 dB above it, so steady hiss is not
 * mistaken for talk, but never above SPEECH_THRESHOLD_CAP_DB.
 */
export function speechThresholdDb(levels: number[]): number {
  if (levels.length === 0) return SILENCE_FLOOR_DB
  const sorted = [...levels].sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length / 10)]
  if (floor <= DIGITAL_SILENCE_DB + 1) return SILENCE_FLOOR_DB
  return Math.min(SPEECH_THRESHOLD_CAP_DB, Math.max(SILENCE_FLOOR_DB, floor + 10))
}

/** Runs of frames above the threshold, as spans of the track. */
export function speechFromLevels(levels: number[], frameMs: number, thresholdDb: number, durationMs: number): Span[] {
  const out: Span[] = []
  let start = -1
  for (let i = 0; i <= levels.length; i++) {
    const loud = i < levels.length && levels[i] > thresholdDb
    if (loud && start < 0) start = i
    if (!loud && start >= 0) {
      out.push({ startMs: start * frameMs, endMs: Math.min(durationMs, i * frameMs) })
      start = -1
    }
  }
  return out
}

export type PiecePlanOptions = {
  /** Longest piece sent in one request, padding included. */
  maxPieceMs: number
  /** A quiet stretch at least this long ends a piece; shorter pauses stay
   *  inside it, because cutting at every breath gives the model no context. */
  splitGapMs: number
  /** Audio kept either side of the speech, so a soft first or last word is
   *  never clipped. Never reaches past the middle of the gap to a neighbour. */
  padMs: number
  /** Speech shorter than this, with nothing else near it, is a click or a
   *  pop and not a word. A real "yes" is longer. */
  minSpeechMs: number
}

export const DEFAULT_PIECE_PLAN: PiecePlanOptions = {
  maxPieceMs: 45_000,
  splitGapMs: 2_000,
  padMs: 500,
  minSpeechMs: 80,
}

/**
 * Group speech into the pieces that are transcribed.
 *
 * A piece never grows past `maxPieceMs`. A single run of speech longer than
 * that, with no pause in it at all, is cut at the limit; the cut is reported
 * so a run that needed one can say so.
 */
export function planPieces(
  speech: Span[],
  durationMs: number,
  opts: PiecePlanOptions = DEFAULT_PIECE_PLAN,
): { pieces: Span[]; hardCuts: number } {
  const groups: Span[] = []
  let hardCuts = 0
  // Merge first, then drop what is still a lone blip: a short sound right
  // next to speech is part of a word (a consonant), not a click.
  const merged: Span[] = []
  for (const s of speech) {
    const last = merged[merged.length - 1]
    if (last && s.startMs - last.endMs < opts.splitGapMs) last.endMs = s.endMs
    else merged.push({ ...s })
  }
  for (const region of merged.filter((r) => r.endMs - r.startMs >= opts.minSpeechMs)) {
    // Within one merged region, a piece that would outgrow the limit breaks
    // at the widest pause in its second half (so a piece is never left tiny),
    // or at the widest pause anywhere when the second half has none; only a
    // run with no pause at all is cut at the limit. The limit leaves room
    // for the padding added below.
    const limit = Math.max(1, opts.maxPieceMs - 2 * opts.padMs)
    let run: Span[] = []
    const flush = () => {
      if (run.length) groups.push({ startMs: run[0].startMs, endMs: run[run.length - 1].endMs })
      run = []
    }
    for (const s of speech.filter((x) => x.endMs > region.startMs && x.startMs < region.endMs)) {
      let next: Span = { ...s }
      while (run.length && next.endMs - run[0].startMs > limit) {
        let best = -1
        let bestGap = -1
        const half = run[0].startMs + limit / 2
        // Candidates: every pause inside the run, and the pause before the
        // span that does not fit (index run.length), which may be the widest.
        for (const preferSecondHalf of [true, false]) {
          for (let i = 1; i <= run.length; i++) {
            const after = i < run.length ? run[i].startMs : next.startMs
            const gap = after - run[i - 1].endMs
            if (preferSecondHalf && run[i - 1].endMs < half) continue
            if (gap > bestGap) {
              bestGap = gap
              best = i
            }
          }
          if (best > 0) break
        }
        if (best <= 0) {
          flush()
          break
        }
        const tail = run.slice(best)
        run = run.slice(0, best)
        flush()
        run = tail
      }
      while (next.endMs - next.startMs > limit && run.length === 0) {
        groups.push({ startMs: next.startMs, endMs: next.startMs + limit })
        hardCuts += 1
        next = { startMs: next.startMs + limit, endMs: next.endMs }
      }
      run.push(next)
    }
    flush()
  }
  const pieces = groups.map((g, i) => {
    const floor = i > 0 ? Math.ceil((groups[i - 1].endMs + g.startMs) / 2) : 0
    const ceiling = i < groups.length - 1 ? Math.floor((g.endMs + groups[i + 1].startMs) / 2) : durationMs
    return {
      startMs: Math.max(floor, g.startMs - opts.padMs),
      endMs: Math.min(ceiling, g.endMs + opts.padMs),
    }
  })
  return { pieces, hardCuts }
}

/** Total length of a set of spans. */
export function spanMs(spans: Span[]): number {
  return spans.reduce((sum, s) => sum + (s.endMs - s.startMs), 0)
}
