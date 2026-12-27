// How much of an uploaded session is speech, measured once and kept.
//
// Runs the same planner the piece pathway runs (whisper/pieces.ts planTrack)
// over every track of a session, on this computer, before anything is
// transcribed. Nothing is sent anywhere. The answer prices the session for
// every OpenRouter speech model before the user chooses one, and it is
// cached beside the manifest, keyed by each track's size and time, so asking
// twice does not decode a session twice. Tracks are measured a few at a time,
// and what is known so far can be read while the rest is still being decoded.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJson, writeJson } from '../../../../platform/appData.js'
import type { SpeechEstimate, SpeechMeasure } from '../../../../../shared/contracts/transcriptionEngine.js'
import { mapLimited, planTrack } from '../whisper/pieces.js'
import { audioDir, readManifest, sessionDir, type SessionManifest } from './sessionManifest.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'

const CACHE_FILE = 'speech-measure.json'
const CACHE_VERSION = 2

/** Minimums the measure is ready for. Add a provider's here and in
 *  providers/services/openrouterSpeech.ts MIN_BILLED_SECONDS together. */
const MINIMUMS_S = [10]

/** Fold one track's pieces into a running measure. Pure. */
export function addTrack(m: SpeechMeasure, trackMs: number, pieces: Array<{ startMs: number; endMs: number }>): SpeechMeasure {
  const billed = { ...m.billedMsAtMinimum }
  for (const min of MINIMUMS_S) {
    billed[String(min)] = (billed[String(min)] ?? 0) + pieces.reduce((s, p) => s + Math.max(p.endMs - p.startMs, min * 1000), 0)
  }
  return {
    tracks: m.tracks + 1,
    trackMs: m.trackMs + trackMs,
    sentMs: m.sentMs + pieces.reduce((s, p) => s + p.endMs - p.startMs, 0),
    pieces: m.pieces + pieces.length,
    billedMsAtMinimum: billed,
  }
}

export const EMPTY_MEASURE: SpeechMeasure = { tracks: 0, trackMs: 0, sentMs: 0, pieces: 0, billedMsAtMinimum: {} }

/** Decoding is what takes the time, about one processor core per track. */
const TRACKS_AT_ONCE = Math.max(1, Math.min(4, os.availableParallelism()))

/** How long a "what is known so far" ask waits, so that a short or already
 *  measured session is answered whole the first time. */
const FIRST_ANSWER_MS = 1500

// One measurement per session and set of tracks at a time: a second ask while
// the first is decoding (another tab, a reload) waits for it instead of
// decoding again.
const measuring = sharedJobs<SpeechMeasure>()
/** What a running measurement knows so far, by job. */
const soFar = new Map<string, SpeechMeasure>()
/** A measurement that failed after its asker had been answered. */
const failed = new Map<string, Error>()
type Running = { stop: AbortController; ended: Promise<unknown> }
/** The measurements running for a session. */
const running = new Map<string, Set<Running>>()
/** Sessions whose audio is being deleted: nothing new is measured there. */
const deleting = new Set<string>()

/**
 * Delete some of a session's audio with its measuring stopped. A decoder still
 * reading a file keeps Windows from removing it, and a measurement finishing
 * late would put the deleted session's folder back.
 */
export async function withMeasuringStopped<T>(sessionId: string, remove: () => Promise<T>): Promise<T> {
  deleting.add(sessionId)
  try {
    const jobs = [...(running.get(sessionId) ?? [])]
    for (const j of jobs) j.stop.abort()
    await Promise.allSettled(jobs.map((j) => j.ended))
    return await remove()
  } finally {
    deleting.delete(sessionId)
  }
}

type Tracks = { manifest: SessionManifest; files: string[]; key: string }

/** The session's tracks, or null when it has no audio left to measure. */
async function tracksOf(sessionId: string): Promise<Tracks | null> {
  const manifest = await readManifest(sessionId)
  if (!manifest) return null
  const files: string[] = []
  for (const p of manifest.participants) {
    for (const u of p.utterances) files.push(path.join(audioDir(sessionId, p.discordUserId), u.filename))
  }
  const stamps: string[] = []
  for (const f of files) {
    try {
      const st = await fs.stat(f)
      stamps.push(`${path.basename(f)}:${st.size}:${Math.round(st.mtimeMs)}`)
    } catch {
      return null
    }
  }
  if (files.length === 0) return null
  return { manifest, files, key: stamps.join('|') }
}

async function cachedMeasure(sessionId: string, key: string): Promise<SpeechMeasure | null> {
  const cached = await readJson<{ version: number; key: string; measure: SpeechMeasure } | null>(
    path.join(sessionDir(sessionId), CACHE_FILE),
    null,
  )
  return cached?.version === CACHE_VERSION && cached.key === key ? cached.measure : null
}

function measure(sessionId: string, { files, key }: Tracks, job: string): Promise<SpeechMeasure> {
  const stop = new AbortController()
  const run = async () => {
    soFar.set(job, EMPTY_MEASURE)
    try {
      await mapLimited(
        files,
        TRACKS_AT_ONCE,
        async (file, _i, signal) => {
          if (signal.aborted) throw new Error('Aborted')
          const plan = await planTrack(file, undefined, signal)
          soFar.set(job, addTrack(soFar.get(job)!, plan.trackMs, plan.pieces))
        },
        stop.signal,
      )
      const done = soFar.get(job)!
      // A stop leaves the list part-way through, and a part is not the answer.
      if (stop.signal.aborted) throw new Error('Aborted')
      await writeJson(path.join(sessionDir(sessionId), CACHE_FILE), { version: CACHE_VERSION, key, measure: done })
      return done
    } finally {
      soFar.delete(job)
    }
  }
  const mine = running.get(sessionId) ?? new Set<Running>()
  running.set(sessionId, mine)
  const entry: Running = { stop, ended: Promise.resolve() }
  mine.add(entry)
  const ended = run().finally(() => {
    mine.delete(entry)
    if (mine.size === 0) running.delete(sessionId)
  })
  entry.ended = ended
  return ended
}

/** The recording's and the tracks' lengths, as the upload measured them. Pure. */
export function sessionLengths(manifest: SessionManifest): { recordingMs: number; allTrackMs: number; players: number } {
  const all = manifest.participants.flatMap((p) => p.utterances)
  return {
    recordingMs: all.reduce((end, u) => Math.max(end, u.startedAtMs + u.durationMs), 0),
    allTrackMs: all.reduce((sum, u) => sum + u.durationMs, 0),
    players: manifest.participants.filter((p) => p.utterances.length > 0).length,
  }
}

/**
 * The session's measure, or null when it has no audio left to measure. With
 * `wait` false the answer may cover only the tracks measured so far
 * (`tracks` below `totalTracks`), and the measuring carries on.
 */
export async function estimateSessionSpeech(
  sessionId: string,
  wait: boolean,
): Promise<Omit<SpeechEstimate, 'pace'> | null> {
  const tracks = await tracksOf(sessionId)
  if (!tracks) return null
  const answer = (m: SpeechMeasure) => ({ ...m, totalTracks: tracks.files.length, ...sessionLengths(tracks.manifest) })
  const cached = await cachedMeasure(sessionId, tracks.key)
  if (cached) return answer(cached)
  const job = `${sessionId}|${tracks.key}`
  const fault = failed.get(job)
  if (fault) {
    failed.delete(job)
    throw fault
  }
  if (deleting.has(sessionId)) return null
  const whole = measuring(job, () => measure(sessionId, tracks, job))
  if (wait) return answer(await whole)
  let timer: NodeJS.Timeout | undefined
  const first = await Promise.race([
    whole,
    new Promise<null>((resolve) => (timer = setTimeout(resolve, FIRST_ANSWER_MS, null))),
  ]).finally(() => clearTimeout(timer))
  if (first) return answer(first)
  // Nobody is left waiting on this run: keep its fault for the next ask.
  whole.catch((err: Error) => failed.set(job, err))
  return answer(soFar.get(job) ?? EMPTY_MEASURE)
}
