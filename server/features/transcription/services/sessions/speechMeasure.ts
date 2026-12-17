// How much of an uploaded session is speech, measured once and kept.
//
// Runs the same planner the piece pathway runs (whisper/pieces.ts planTrack)
// over every track of a session, on this computer, before anything is
// transcribed. Nothing is sent anywhere. The answer prices the session for
// every OpenRouter speech model before the user chooses one, and it is
// cached beside the manifest, keyed by each track's size and time, so asking
// twice does not decode a session twice.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readJson, writeJson } from '../../../../platform/appData.js'
import type { SpeechMeasure } from '../../../../../shared/contracts/transcriptionEngine.js'
import { planTrack } from '../whisper/pieces.js'
import { audioDir, readManifest, sessionDir } from './sessionManifest.js'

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

/** The session's measure, or null when it has no audio left to measure. */
// One measurement per session at a time: a second ask while the first is
// decoding (another tab, a reload) waits for it instead of decoding again.
const inFlight = new Map<string, Promise<SpeechMeasure | null>>()

export function measureSessionSpeech(sessionId: string): Promise<SpeechMeasure | null> {
  const running = inFlight.get(sessionId)
  if (running) return running
  const job = measureUncached(sessionId).finally(() => inFlight.delete(sessionId))
  inFlight.set(sessionId, job)
  return job
}

async function measureUncached(sessionId: string): Promise<SpeechMeasure | null> {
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
  const key = stamps.join('|')
  const cachePath = path.join(sessionDir(sessionId), CACHE_FILE)
  const cached = await readJson<{ version: number; key: string; measure: SpeechMeasure } | null>(cachePath, null)
  if (cached?.version === CACHE_VERSION && cached.key === key) return cached.measure

  let measure = EMPTY_MEASURE
  for (const f of files) {
    const plan = await planTrack(f)
    measure = addTrack(measure, plan.trackMs, plan.pieces)
  }
  await writeJson(cachePath, { version: CACHE_VERSION, key, measure })
  return measure
}
