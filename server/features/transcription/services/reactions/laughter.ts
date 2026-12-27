// Finds laughs in a session's own audio, when "Listen for laughter" is on.
//
// Whisper writes almost no laughter down, and a loud line is as often drama
// as comedy, so a small sound model listens to each person's track after the
// transcript is made (scripts/whisper/laughter.py, in the Python transcription
// already uses). It reads local files and sends nothing anywhere. The one
// download is the model itself, when the switch is turned on.
//
// Like the loudness pass this is a hint, never a pick, and never something the
// hand-off depends on: any failure leaves the transcript as it was.

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJson, writeJson } from '../../../../platform/appData.js'
import { repoRoot } from '../../../../platform/repoRoot.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'
import { startJob } from '../../../../platform/statusLines.js'
import {
  findTableLaughs,
  type Laugh,
  type LaughterAnswer,
  type LaughterReport,
  type TableLaugh,
} from '../../../../../shared/contracts/laughter.js'
import { TABLE_LAUGHED_MARKER } from '../../../../../shared/contracts/transcriptMarkers.js'
import { audioDir, readManifest, sessionDir } from '../sessions/sessionManifest.js'
import { pythonBin, whisperInstalled } from '../whisper/bootstrap.js'
import { readEngineConfig } from '../whisper/engineConfig.js'
import { ensureLaughterModel } from './laughterModel.js'
import { forLog } from '../logged.js'

const REPORT_FILE = 'laughter.json'

// ----- listening -----

/** No track takes this long; a sidecar this quiet is stuck. */
const STALL_MS = 30 * 60_000
/** Asked to end, it does so at once unless it is still starting. */
const STOP_MS = 5_000

type Track = { person: string; path: string; startMs: number; durationMs?: number }
type Envelope =
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'result'; heard: string[]; laughs: Array<{ person: string; startMs: number; endMs: number; score: number }> }
  | { kind: 'error'; error: string }

/** How to end the listening going on in a session now, by session id. */
const listening = new Map<string, () => Promise<void>>()
/** The listening going on in a session until what it heard is saved. */
const unsaved = new Map<string, Promise<unknown>>()

/** End the listening in a session, so that its files can be deleted: Windows
 *  will not delete a recording that is being read. */
export async function stopListening(sessionId: string): Promise<void> {
  await listening.get(sessionId)?.()
  await unsaved.get(sessionId)
}

/** End all of it, when the switch is turned off. */
export async function stopAllListening(): Promise<void> {
  await Promise.all([...listening.values()].map((stop) => stop()))
}

function listen(
  sessionId: string,
  model: string,
  tracks: Track[],
  onProgress: (done: number, total: number) => void,
): Promise<Extract<Envelope, { kind: 'result' }>> {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin(), [path.join(repoRoot(), 'scripts', 'whisper', 'laughter.py')], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    let answer: Envelope | undefined
    let pending = ''
    const stop = () => child.kill()
    const closed = new Promise<void>((done) => {
      child.on('close', () => done())
      child.on('error', () => done())
    })
    listening.set(sessionId, async () => {
      // Closing stdin lets it close the recording it is reading first.
      child.stdin.end()
      const force = setTimeout(stop, STOP_MS)
      await closed
      clearTimeout(force)
    })
    void closed.then(() => listening.delete(sessionId))
    let stall = setTimeout(stop, STALL_MS)
    child.on('error', (err) => {
      clearTimeout(stall)
      reject(err)
    })
    child.stdin.on('error', () => undefined)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (text: string) => {
      clearTimeout(stall)
      stall = setTimeout(stop, STALL_MS)
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        let envelope: Envelope
        try {
          envelope = JSON.parse(line) as Envelope
        } catch {
          continue
        }
        if (envelope.kind === 'progress') onProgress(envelope.done, envelope.total)
        else answer = envelope
      }
    })
    child.on('close', (code) => {
      clearTimeout(stall)
      if (answer?.kind === 'result') resolve(answer)
      else reject(new Error(answer?.kind === 'error' ? answer.error : `the listener stopped (code ${code})`))
    })
    try {
      // Someone may be playing, or transcribing the next session.
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // Not allowed here: it runs at the usual priority.
    }
    // stdin stays open: the sidecar ends when this process does.
    child.stdin.write(`${JSON.stringify({ model, ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg', tracks })}\n`)
  })
}

async function sessionTracks(sessionId: string): Promise<{ tracks: Track[]; people: number; transcribedAt: string | null } | null> {
  const manifest = await readManifest(sessionId)
  if (!manifest?.processing.sbvPath) return null
  const tracks: Track[] = []
  for (const participant of manifest.participants) {
    const person = participant.discordUserId
    for (const utterance of participant.utterances) {
      const file = path.join(audioDir(sessionId, person), utterance.filename)
      const there = await fs.access(file).then(() => true, () => false)
      if (there) tracks.push({ person, path: file, startMs: utterance.startedAtMs, durationMs: utterance.durationMs })
    }
  }
  return {
    tracks,
    people: manifest.participants.filter((p) => p.utterances.length > 0).length,
    transcribedAt: manifest.processing.transcribedAt,
  }
}

const finding = sharedJobs<LaughterReport | null>()
/** By session and transcript: one being redone can have two under way. */
const looking = new Set<string>()
/** One session at a time: each one already uses half the processor. */
let turn: Promise<unknown> = Promise.resolve()

/**
 * The session's laughs, found on first request and kept in the session folder
 * until the transcript is redone. Null when there is no audio to listen to.
 */
export async function sessionLaughter(sessionId: string): Promise<LaughterReport | null> {
  const transcribedAt = (await readManifest(sessionId))?.processing.transcribedAt
  // A new transcript is new work, even while the old one is being listened to.
  const work = `${sessionId} ${transcribedAt}`
  return finding(work, async () => {
    const saved = await savedLaughter(sessionId)
    if (saved) return saved
    looking.add(work)
    const mine = turn.then(() => findLaughter(sessionId))
    turn = mine.catch(() => undefined)
    return mine.finally(() => looking.delete(work))
  })
}

async function findLaughter(sessionId: string): Promise<LaughterReport | null> {
  // It may have been turned off while this session waited its turn.
  if (!(await laughterOn())) return null
  const session = await sessionTracks(sessionId)
  if (!session || session.tracks.length === 0) return null
  const model = await ensureLaughterModel()
  const work = listenAndSave(sessionId, model, session)
  unsaved.set(sessionId, work.catch(() => undefined))
  return work.finally(() => unsaved.delete(sessionId))
}

async function listenAndSave(
  sessionId: string,
  model: string,
  session: NonNullable<Awaited<ReturnType<typeof sessionTracks>>>,
): Promise<LaughterReport> {
  const job = startJob('Listening for laughter', { unit: 'tracks', quietUnderMs: 5_000 })
  try {
    const found = await listen(sessionId, model, session.tracks, job.progress)
    const oneTrack = session.people === 1
    const laughs: Laugh[] = found.laughs.map(({ person, ...laugh }) => ({ userId: person, ...laugh }))
    const report: LaughterReport = {
      version: 1,
      transcribedAt: session.transcribedAt,
      listened: found.heard,
      oneTrack,
      laughs,
      tableLaughs: findTableLaughs(laughs, oneTrack),
    }
    // The session may have been deleted or transcribed again meanwhile, and
    // saving would then bring its folder back or keep a stale answer.
    const now = await readManifest(sessionId)
    if (now?.processing.transcribedAt === session.transcribedAt) {
      await writeJson(path.join(sessionDir(sessionId), REPORT_FILE), report)
    }
    job.finish()
    return report
  } catch (err) {
    job.fail()
    throw err
  }
}

async function savedLaughter(sessionId: string): Promise<LaughterReport | null> {
  const manifest = await readManifest(sessionId)
  if (!manifest) return null
  const saved = await readJson<LaughterReport | null>(path.join(sessionDir(sessionId), REPORT_FILE), null)
  return saved?.version === 1 && saved.transcribedAt === manifest.processing.transcribedAt ? saved : null
}

/** What a screen or a counter may read. Never starts the work itself. */
export async function laughterAnswer(sessionId: string): Promise<LaughterAnswer> {
  const report = await savedLaughter(sessionId)
  if (report) return { state: 'ready', report }
  if ([...looking].some((work) => work.startsWith(`${sessionId} `))) return { state: 'looking', report: null }
  return { state: (await laughterOn()) ? 'none' : 'off', report: null }
}

async function laughterOn(): Promise<boolean> {
  return (await readEngineConfig().catch(() => null))?.laughter === true
}

/** Look for laughs in a session that has just been transcribed, in the
 *  background. Does nothing while the switch is off. Never throws. */
export function warmSessionLaughter(sessionId: string): void {
  void laughsForChronicle(sessionId, 0)
}

/** How long the hand-off waits for a session nobody has listened to yet, such
 *  as one transcribed before the switch was turned on. */
const HAND_OFF_WAIT_MS = 2 * 60_000

/** The table's laughs for the transcript handed to the chronicle: none while
 *  the switch is off, after a failure, or when they are not ready in time (the
 *  search carries on, so the next hand-off has them). */
export async function laughsForChronicle(sessionId: string, waitMs = HAND_OFF_WAIT_MS): Promise<TableLaugh[]> {
  if (!(await laughterOn())) return []
  const found = sessionLaughter(sessionId).catch((err: unknown) => {
    console.warn(`[sessions] laughter pass failed for ${sessionId}:`, forLog((err as Error).message))
    return null
  })
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs)
  })
  const report = await Promise.race([found, late])
  clearTimeout(timer)
  return report?.tableLaughs ?? []
}

/** Why the switch cannot be turned on here, or null when it can. */
export async function whyNoLaughter(): Promise<string | null> {
  const { installed } = await whisperInstalled()
  return installed ? null : 'Listening for laughter needs the Audio Transcription add-on. Install it first.'
}

// ----- the SBV -----

/** At most this many marks: they point at the best places, not every one. */
const MAX_MARKS = 20
/** A line that ended longer ago than this is not what they laughed at. */
const MAX_LINE_AGE_MS = 15_000

function sbvTimeMs(stamp: string): number {
  const [h, m, s] = stamp.split(':').map(Number)
  return Math.round((h * 3600 + m * 60 + s) * 1000)
}

/** Mark the last line that had started before each of the strongest laughs. */
export function tagTableLaughs(sbv: string, laughs: readonly TableLaugh[]): string {
  if (laughs.length === 0) return sbv
  const lines = sbv.split('\n')
  const cues: Array<{ line: number; startMs: number; endMs: number }> = []
  lines.forEach((text, i) => {
    const stamp = /^(\d+:\d\d:\d\d\.\d{3}),(\d+:\d\d:\d\d\.\d{3})\s*$/.exec(text)
    if (stamp && lines[i + 1]?.trim()) cues.push({ line: i + 1, startMs: sbvTimeMs(stamp[1]), endMs: sbvTimeMs(stamp[2]) })
  })
  const strongest = [...laughs]
    .sort((a, b) => b.userIds.length - a.userIds.length || b.endMs - b.startMs - (a.endMs - a.startMs))
    .slice(0, MAX_MARKS)
  for (const laugh of strongest) {
    const cue = cues.filter((c) => c.startMs < laugh.startMs && laugh.startMs - c.endMs <= MAX_LINE_AGE_MS).pop()
    if (cue && !lines[cue.line].includes(TABLE_LAUGHED_MARKER)) {
      lines[cue.line] = `${lines[cue.line].trimEnd()} ${TABLE_LAUGHED_MARKER}`
    }
  }
  return lines.join('\n')
}
