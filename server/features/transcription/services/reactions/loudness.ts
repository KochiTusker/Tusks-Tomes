// Per-player loudness spikes, measured from a session's own audio.
//
// The extras step picks funny moments far more consistently when it is told
// where the table reacted. Written-out laughter in the transcript is one
// signal; this is the other, taken from the audio Whisper already read: a
// line a player said much louder than they normally talk.
//
// "Louder than normal" is per player and per session. A naturally loud
// player, a hot microphone or a rowdy night would otherwise trip a fixed
// threshold on every line, so each player is measured against their own
// typical level across the session's cues. Only the parts where that player
// is speaking count: a Craig track holds one player's voice per utterance
// file, and only the frames inside a transcribed cue are measured.
//
// CPU only, deterministic, and run once per session (cached beside the
// manifest), so it behaves the same on every machine. Decoding is ffmpeg,
// which the upload pipeline already requires.
//
// The result is a hint, never a pick: the SBV handed to the chronicle gets a
// short `[loud]` tag on those cues, and the extras step weighs it alongside
// the laughter it finds in the text.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readJson, writeJson } from '../../../../platform/appData.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'
import { LOUD_MARKER } from '../../../../../shared/contracts/transcriptMarkers.js'
import type { Segment } from '../whisper/invoke.js'
import { linesOf } from '../whisper/lines.js'
import { fmtSbvTime } from '../whisper/liveQueue.js'
import { audioDir, readManifest, sessionDir } from '../sessions/sessionManifest.js'
import { decodePcm, frameLevelsDb, SILENCE_FLOOR_DB } from '../audio/levels.js'
import { forLog } from '../logged.js'


const FRAME_MS = 50
/** A cue's level: this percentile of its voiced frames. High enough to
 *  catch a shout, low enough that one click or pop cannot set it. */
const CUE_PERCENTILE = 0.9
/** A cue is loud when it beats the player's median cue level by at least
 *  this many decibels... */
const MIN_RISE_DB = 6
/** ...and by at least this many robust standard deviations of that
 *  player's own spread, so a player whose level swings widely needs a
 *  bigger rise than one who talks evenly... */
const SPREAD_FACTOR = 3
/** ...but never by more than this. In a long session some players swing so
 *  widely that three spreads above their median is louder than a recording
 *  can hold, and no shout of theirs would ever count. */
const MAX_RISE_DB = 9
/** Below this many measured cues a player's baseline means nothing. */
const MIN_CUES_FOR_BASELINE = 12
/** Cues shorter than this are too brief to measure. */
const MIN_CUE_MS = 300

const CACHE_FILE = 'loudness.json'
const CACHE_VERSION = 2

export type CueLevel = { userId: string; absStartMs: number; absEndMs: number; levelDb: number }

export type PlayerBaseline = { userId: string; medianDb: number; thresholdDb: number; cues: number }

export type LoudnessReport = {
  version: number
  /** The manifest's transcribedAt the report was measured against. */
  transcribedAt: string | null
  players: PlayerBaseline[]
  loud: Array<{ userId: string; absStartMs: number; absEndMs: number; riseDb: number }>
}

// ----- pure measurement -----

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[idx]
}

/** Level of the span [startMs, endMs) of an utterance, from its frames.
 *  NaN when the span has no voiced frames. */
export function spanLevelDb(levels: number[], startMs: number, endMs: number, frameMs = FRAME_MS): number {
  const from = Math.max(0, Math.floor(startMs / frameMs))
  const to = Math.min(levels.length, Math.ceil(endMs / frameMs))
  const voiced = levels.slice(from, to).filter((db) => db > SILENCE_FLOOR_DB)
  if (voiced.length === 0) return NaN
  return percentile(voiced.sort((a, b) => a - b), CUE_PERCENTILE)
}

/** Each player's baseline, and the cues that rose well above it. */
export function findLoudCues(cues: CueLevel[]): Pick<LoudnessReport, 'players' | 'loud'> {
  const byUser = new Map<string, CueLevel[]>()
  for (const c of cues) {
    if (!Number.isFinite(c.levelDb)) continue
    const list = byUser.get(c.userId) ?? []
    list.push(c)
    byUser.set(c.userId, list)
  }
  const players: PlayerBaseline[] = []
  const loud: LoudnessReport['loud'] = []
  for (const [userId, list] of byUser) {
    if (list.length < MIN_CUES_FOR_BASELINE) continue
    const sorted = list.map((c) => c.levelDb).sort((a, b) => a - b)
    const medianDb = percentile(sorted, 0.5)
    const mad = percentile(
      sorted.map((db) => Math.abs(db - medianDb)).sort((a, b) => a - b),
      0.5,
    )
    // 1.4826 × MAD estimates a standard deviation without letting the loud
    // cues being looked for inflate it.
    const thresholdDb = medianDb + Math.min(MAX_RISE_DB, Math.max(MIN_RISE_DB, SPREAD_FACTOR * 1.4826 * mad))
    players.push({ userId, medianDb, thresholdDb, cues: list.length })
    for (const c of list) {
      if (c.levelDb >= thresholdDb) {
        loud.push({ userId, absStartMs: c.absStartMs, absEndMs: c.absEndMs, riseDb: c.levelDb - medianDb })
      }
    }
  }
  loud.sort((a, b) => a.absStartMs - b.absStartMs)
  return { players, loud }
}

// ----- the SBV -----

/**
 * Append LOUD_MARKER to the text of each loud cue. A cue is identified by
 * its exact timestamp line, which the transcription queue writes from the
 * same absolute times measured here, so nothing is matched by guesswork:
 * a cue that does not line up is simply left untagged.
 */
export function tagLoudCues(sbv: string, loud: LoudnessReport['loud']): string {
  if (loud.length === 0) return sbv
  const stamps = new Set(loud.map((l) => `${fmtSbvTime(l.absStartMs)},${fmtSbvTime(l.absEndMs)}`))
  const lines = sbv.split('\n')
  for (let i = 0; i < lines.length - 1; i++) {
    if (!stamps.has(lines[i].trim())) continue
    const text = lines[i + 1]
    if (text.trim() && !text.includes(LOUD_MARKER)) lines[i + 1] = `${text.replace(/\s+$/, '')} ${LOUD_MARKER}`
  }
  return lines.join('\n')
}

// ----- decoding and the session -----

/**
 * The session's loudness report, measured on first request and cached in
 * the session folder until the transcript is redone. Returns null when the
 * session has no transcribed audio to measure (deleted audio included).
 */
export function sessionLoudness(sessionId: string): Promise<LoudnessReport | null> {
  // Decoding every track of a long session takes a minute or more. Callers
  // that ask while it runs (a second click, the warm-up after a run) share
  // the one pass rather than each decoding the audio again.
  return measuring(sessionId, () => measureSession(sessionId))
}

/** Measure a session that has just been transcribed, in the background, so
 *  the hand-off to the Chronicle tab finds the report already made. Never
 *  throws; a failure here is measured again on the first request. */
export function warmSessionLoudness(sessionId: string): void {
  sessionLoudness(sessionId).catch((err: unknown) => {
    console.warn(`[sessions] loudness warm-up failed for ${sessionId}:`, forLog((err as Error).message))
  })
}

const measuring = sharedJobs<LoudnessReport | null>()

async function measureSession(sessionId: string): Promise<LoudnessReport | null> {
  const manifest = await readManifest(sessionId)
  if (!manifest?.processing.sbvPath) return null
  const cachePath = path.join(sessionDir(sessionId), CACHE_FILE)
  const cached = await readJson<LoudnessReport | null>(cachePath, null)
  if (cached && cached.version === CACHE_VERSION && cached.transcribedAt === manifest.processing.transcribedAt) {
    return cached
  }

  const cues: CueLevel[] = []
  let measuredAny = false
  for (const participant of manifest.participants) {
    const userId = participant.discordUserId
    for (const utterance of participant.utterances) {
      const transcript = await readJson<{ segments?: Segment[] } | null>(
        path.join(sessionDir(sessionId), 'transcripts', userId, `${utterance.utteranceId}.json`),
        null,
      )
      if (!transcript?.segments?.length) continue
      const audioPath = path.join(audioDir(sessionId, userId), utterance.filename)
      try {
        await fs.access(audioPath)
      } catch {
        continue
      }
      const pcm = await decodePcm(audioPath)
      if (!pcm) continue
      measuredAny = true
      const levels = frameLevelsDb(pcm, undefined, FRAME_MS)
      // The lines the transcription queue writes to the SBV, so each measured
      // span is exactly one SBV cue.
      for (const line of linesOf(transcript.segments)) {
        if (!line.text.trim() || line.endMs - line.startMs < MIN_CUE_MS) continue
        cues.push({
          userId,
          absStartMs: utterance.startedAtMs + line.startMs,
          absEndMs: utterance.startedAtMs + line.endMs,
          levelDb: spanLevelDb(levels, line.startMs, line.endMs),
        })
      }
    }
  }
  if (!measuredAny) return null

  const report: LoudnessReport = {
    version: CACHE_VERSION,
    transcribedAt: manifest.processing.transcribedAt,
    ...findLoudCues(cues),
  }
  // The session may have been deleted or transcribed again meanwhile, and
  // saving would then bring its folder back or keep a stale answer.
  const now = await readManifest(sessionId)
  if (now?.processing.transcribedAt === report.transcribedAt) await writeJson(cachePath, report)
  return report
}
