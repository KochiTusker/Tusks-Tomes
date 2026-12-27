// The one piece pathway every engine shares.
//
//   track → level analyser → speech spans → pieces → engine per piece
//         → words moved back to the track's clock → one TranscribeResult
//
// Whichever engine reads the pieces (faster-whisper, the whisper.cpp bridge
// or OpenRouter), the cutting, the placing and the merging are this code, so
// the engines cannot drift apart on timing. The result is the same
// `TranscribeResult` a whole-track run returns, so liveQueue, the speaker
// table and the SBV merge do not know pieces exist.
//
// Placement is the risk this file exists to get right. A piece's words come
// back relative to the piece; each is moved by exactly the piece's start, in
// whole milliseconds, and pieces never overlap (speech.ts keeps the cushion
// short of the middle of any gap), so no word can be counted twice or land
// in another piece's time.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SAMPLE_RATE, streamFrameLevels } from '../audio/levels.js'
import {
  DEFAULT_PIECE_PLAN,
  planPieces,
  SPEECH_FRAME_MS,
  speechFromLevels,
  speechThresholdDb,
  spanMs,
  type PiecePlanOptions,
  type Span,
} from '../audio/speech.js'
import { slicePieces, type PieceFile } from '../audio/slice.js'
import type { Segment, TranscribeOptions, TranscribeResult, TranscribeStage } from './invoke.js'
import type { DoubtedLine } from './openrouterFormat.js'
import { withoutUnspokenLines } from './unspokenLines.js'

/** A run's folder of audio pieces, named after the process that made it. */
const PIECES_DIR = /^tusks-pieces-(\d+)-/

export async function processRunning(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0)
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
  // Linux keeps a killed program listed until its parent collects it, and
  // still answers the check above for it. Elsewhere there is no such file.
  const status = await fs.readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  return !/^State:\s*Z/m.test(status)
}

/**
 * Remove the audio pieces a stopped Tomes left behind: a run deletes its own
 * folder when it ends, but not when the program is stopped under it. A folder
 * whose Tomes is still running is left alone. Call at startup, before any
 * transcription: a folder carrying this process's own number is from an
 * earlier run (Docker gives the app the same number after a restart).
 * Nothing is resumed from these; a track is cut again from the recording.
 */
export async function sweepStalePieces(root = os.tmpdir()): Promise<void> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const owner = Number(PIECES_DIR.exec(entry.name)?.[1])
    if (!entry.isDirectory() || !owner) continue
    if (owner !== process.pid && (await processRunning(owner))) continue
    await fs.rm(path.join(root, entry.name), { recursive: true, force: true }).catch(() => undefined)
  }
}

/** What a run of pieces did, kept beside the transcript for diagnosis. */
export type PieceReport = {
  trackMs: number
  thresholdDb: number
  pieces: number
  /** Audio actually handed to the engine: the speech plus its cushions. */
  sentMs: number
  /** Runs of talk longer than one piece, cut with no pause to cut at. */
  hardCuts: number
  costUsd: number
}

export type PieceTranscript = {
  segments: Segment[]
  /** Those of `segments` that may be no speech at all, to be checked. */
  doubted?: DoubtedLine[]
  costUsd?: number
  language?: string
}

/** Analyse a track and plan its pieces. Exported for the comparison bench. */
export async function planTrack(
  audio: string,
  opts: PiecePlanOptions = DEFAULT_PIECE_PLAN,
  signal?: AbortSignal,
): Promise<{ trackMs: number; thresholdDb: number; pieces: Span[]; hardCuts: number }> {
  const { levels, samples } = await streamFrameLevels(audio, SPEECH_FRAME_MS, signal)
  const trackMs = Math.round((samples * 1000) / SAMPLE_RATE)
  const thresholdDb = speechThresholdDb(levels)
  const speech = speechFromLevels(levels, SPEECH_FRAME_MS, thresholdDb, trackMs)
  const { pieces, hardCuts } = planPieces(speech, trackMs, opts)
  return { trackMs, thresholdDb, pieces, hardCuts }
}

/** Move piece-relative segments onto the track's clock. Pure. */
export function placeSegments(segments: Segment[], offsetMs: number): Segment[] {
  return segments.map((s) => ({
    ...s,
    startMs: s.startMs + offsetMs,
    endMs: s.endMs + offsetMs,
    words: s.words.map((w) => ({ ...w, startMs: w.startMs + offsetMs, endMs: w.endMs + offsetMs })),
  }))
}

/** Run `task` over `items` with at most `limit` in flight, results in order.
 *  The first failure stops new work, aborts the signal handed to the tasks
 *  still running (so a paid engine stops spending on a track that has
 *  already failed), and rejects with that first failure. */
export async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number, signal: AbortSignal) => Promise<R>,
  outer?: AbortSignal,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  const stop = new AbortController()
  const signal = outer ? AbortSignal.any([outer, stop.signal]) : stop.signal
  let next = 0
  let failed: unknown = null
  const worker = async () => {
    while (failed === null && next < items.length) {
      const i = next++
      try {
        results[i] = await task(items[i], i, signal)
      } catch (err) {
        if (failed === null) {
          failed = err
          stop.abort()
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  if (failed !== null) throw failed
  return results
}

/** An engine that takes every piece of a track at once (a GPU job on
 *  another machine) rather than one call per piece. It calls `onDone(i)` as
 *  piece i finishes, for progress, and answers in the pieces' order. */
export type PieceBatchRunner = {
  all: (
    pieces: PieceFile[],
    signal: AbortSignal | undefined,
    onDone: (index: number) => void,
    /** Called on every sign of life while the engine waits or works, so a
     *  long wait reads as "starting" or "transcribing", not as stalled. */
    onStage: (stage: TranscribeStage) => void,
  ) => Promise<PieceTranscript[]>
}

/**
 * Transcribe a track piece by piece.
 *
 * `run` is the engine: a function called once per piece, or a batch runner
 * handed them all. `concurrency` is how many pieces a per-piece engine may
 * work on at once: one for a local model, which has one GPU to share,
 * several for a cloud engine.
 */
export async function transcribeInPieces(
  opts: TranscribeOptions,
  engine: { model: string; device: string; concurrency: number },
  run: ((piece: PieceFile, signal?: AbortSignal) => Promise<PieceTranscript>) | PieceBatchRunner,
): Promise<TranscribeResult & { pieces: PieceReport }> {
  const startedAt = Date.now()
  const plan = await planTrack(opts.audio, DEFAULT_PIECE_PLAN, opts.signal)
  const report = (pieces: number, sentMs: number, costUsd: number): PieceReport => ({
    trackMs: plan.trackMs,
    thresholdDb: plan.thresholdDb,
    pieces,
    sentMs,
    hardCuts: plan.hardCuts,
    costUsd,
  })
  if (plan.pieces.length === 0) {
    // A track with no speech: nothing to slice, nothing to send.
    opts.onProgress?.({ processedMs: plan.trackMs, durationMs: plan.trackMs })
    return {
      speakerId: opts.speakerId ?? 'speaker',
      speakerDisplay: opts.speakerDisplay ?? opts.speakerId ?? 'Speaker',
      durationMs: plan.trackMs,
      elapsedMs: Date.now() - startedAt,
      model: engine.model,
      device: engine.device,
      language: opts.language ?? 'auto',
      segments: [],
      pieces: report(0, 0, 0),
    }
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `tusks-pieces-${process.pid}-`))
  try {
    const files = await slicePieces(opts.audio, plan.pieces, tmpDir, opts.signal)
    try {
      opts.onStatus?.('transcribing')
    } catch {
      /* a listener's failure is not the transcription's */
    }
    const sentMs = spanMs(plan.pieces)
    let doneMs = 0
    let lastTick = 0
    // Progress as the share of the track's speech done, on the track's own
    // scale, at most once a second like the sidecar's.
    const pieceDone = (piece: PieceFile) => {
      doneMs += piece.endMs - piece.startMs
      const now = Date.now()
      if (opts.onProgress && (now - lastTick >= 1000 || doneMs === sentMs)) {
        lastTick = now
        try {
          opts.onProgress({ processedMs: sentMs > 0 ? Math.round((doneMs / sentMs) * plan.trackMs) : plan.trackMs, durationMs: plan.trackMs })
        } catch {
          /* advisory */
        }
      }
    }
    const written =
      typeof run === 'function'
        ? await mapLimited(files, engine.concurrency, async (piece, _i, signal) => {
            const answer = await run(piece, signal)
            pieceDone(piece)
            return answer
          }, opts.signal)
        : await run.all(files, opts.signal, (i) => pieceDone(files[i]), (stage) => {
            try {
              opts.onStatus?.(stage)
            } catch {
              /* a listener's failure is not the transcription's */
            }
          })
    if (written.length !== files.length) throw new Error(`The engine answered ${written.length} of ${files.length} pieces.`)
    const answers = await withoutUnspokenLines(files, written, opts.signal)
    const segments = answers.flatMap((a, i) => placeSegments(a.segments, files[i].startMs))
    segments.sort((a, b) => a.startMs - b.startMs)
    const costUsd = answers.reduce((sum, a) => sum + (a.costUsd ?? 0), 0)
    return {
      speakerId: opts.speakerId ?? 'speaker',
      speakerDisplay: opts.speakerDisplay ?? opts.speakerId ?? 'Speaker',
      durationMs: plan.trackMs,
      elapsedMs: Date.now() - startedAt,
      model: engine.model,
      device: engine.device,
      language: answers.find((a) => a.language)?.language ?? opts.language ?? 'auto',
      segments,
      pieces: report(files.length, sentMs, costUsd),
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
