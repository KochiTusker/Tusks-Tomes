// Pre-transcription stage of the multitrack upload pipeline.
//
// Takes the raw uploaded blob (one or more Craig zips, a generic zip of
// WAV/FLAC files, or a set of loose audio files) and lays it out as a
// canonical "session directory":
//
//   {dataDir}/sessions/{sessionId}/
//     manifest.json
//     audio/<speakerId>/<utteranceId>.<ext>
//     original/<zip as uploaded>
//
// Multi-chunk support: each .zip in the upload becomes one ordered chunk
// (e.g. four 1-hour Craig zips of the same TTRPG session). Within a chunk
// every speaker's track starts at the same chunk-relative time. Across
// chunks, speakers with the same speakerId (e.g. same Craig Discord user
// ID across all zips) are merged into one participant in the manifest,
// with utterance.startedAtMs offset by the cumulative duration of the
// previous chunks. The downstream pipeline (transcribeExistingSession in
// liveQueue.ts) just reads the manifest and runs Whisper — it doesn't
// care which upload shape produced the session.
//
// Staged batch upload: `appendMultitrackUpload` (below) takes an
// existing sessionId and stitches new chunks onto the tail of that
// session's existing timeline. The starting offset for the new batch is
// derived from `max(endedAtMs)` across the manifest's existing
// utterances, so Part 2 plays immediately after Part 1 ends. Speakers
// with the same speakerId across batches are merged into the same
// manifest participant exactly the same way as cross-chunk merging
// within a single upload.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { ensureDir } from '../../../../platform/appData.js'

import {
  audioDir,
  manifestPath,
  newManifest,
  readManifest,
  sessionDir,
  type SessionManifest,
  type UtteranceEntry,
} from '../sessions/sessionManifest.js'
import { writeJson } from '../../../../platform/appData.js'
import { parseSpeakerFromFilename } from '../../../../../shared/speakers/identity.js'
import { craigStart, withPart } from './recordedWhen.js'
import type { ExtractedChunk, ExtractedTrack, ExtractResult } from '../../../../../shared/contracts/multitrackUpload.js'

import { AUDIO_EXTS, extractAudioFromZip } from './zipAudio.js'
import { keepOriginals } from './originals.js'
import { UploadError } from './uploadError.js'
import { markImporting, unzipDirName } from './sweepUploads.js'
import { addingAudio } from './importLock.js'
import { isLiveSessionRunning } from '../whisper/liveQueue.js'

export type { ExtractResult }

/**
 * Raised when an uploaded file with an audio extension cannot be read as
 * audio (for example, a text file renamed `.wav`). Maps to HTTP 400.
 */
export class UnreadableAudioError extends UploadError {
  readonly fileName: string
  constructor(fileName: string, track: string) {
    super(`${fileName} is not audio Tomes can read. Check the file and try again.`, 400, `${track} is not audio Tomes can read.`)
    this.name = 'UnreadableAudioError'
    this.fileName = fileName
  }
}

export async function extractMultitrackUpload(args: {
  inputs: Array<{ path: string; originalName: string }>
  voiceChannelName?: string
  displayNameOverrides?: Record<string, string>
  /**
   * Order in which to process the uploaded files. Each string matches an
   * `originalName` in `inputs`. If absent, the upload order is used.
   * Affects only zips — loose audio files (if any) always form one
   * chunk at the position they appear in this list (or first if not
   * listed).
   */
  fileOrder?: string[]
}): Promise<ExtractResult> {
  const sessionId = randomUUID()
  const manifest = newManifest({
    sessionId,
    // Manifest carries guild/channel ID fields from earlier schema
    // versions. Uploads don't have either — leave them empty so
    // listSessions still works against any pre-existing on-disk sessions.
    guildId: '',
    voiceChannelId: '',
    voiceChannelName: args.voiceChannelName?.trim() || 'Uploaded session',
    startedAt: new Date().toISOString(),
  })

  try {
    const imported = await markImporting(sessionDir(sessionId))
    const result = await ingestBatch({
      manifest,
      inputs: args.inputs,
      displayNameOverrides: args.displayNameOverrides,
      fileOrder: args.fileOrder,
      startOffsetMs: 0,
      chunkIndexOffset: 0,
    })
    // Left behind, the marker is cleared by the next start.
    await imported().catch(() => undefined)
    return result
  } catch (err) {
    // Roll back the session dir if the FIRST batch failed.
    // For append mode (below) we leave the existing session intact on a
    // failed append.
    await cleanupSessionDir(sessionId)
    throw err
  }
}

/**
 * Append another batch of audio files onto the tail of an existing
 * session's timeline. The new chunks start at `max(endedAtMs)` across
 * the manifest's existing utterances, so playback (and the merged SBV)
 * stays continuous across batches.
 *
 * Throws if the session doesn't exist or if it's already been
 * transcribed (we won't quietly mutate finalised data).
 */
export function appendMultitrackUpload(args: {
  sessionId: string
  inputs: Array<{ path: string; originalName: string }>
  displayNameOverrides?: Record<string, string>
  fileOrder?: string[]
}): Promise<ExtractResult> {
  // Each batch starts where the one before it ended, so they take turns.
  return addingAudio(args.sessionId, async () => {
    const manifest = await appendableManifest(args.sessionId)
    return ingestBatch({
      manifest,
      inputs: args.inputs,
      displayNameOverrides: args.displayNameOverrides,
      fileOrder: args.fileOrder,
      startOffsetMs: computeManifestEndMs(manifest),
      chunkIndexOffset: countExistingChunks(manifest),
      append: true,
    })
  })
}

/** The session's manifest, if more audio can still be added to it. */
async function appendableManifest(sessionId: string): Promise<SessionManifest> {
  const manifest = await readManifest(sessionId)
  if (!manifest) {
    throw new Error(`Session ${sessionId} not found — start a new upload instead of appending.`)
  }
  if (manifest.processing.sbvPath || manifest.processing.transcribedAt) {
    throw new Error(`Session ${sessionId} has already been transcribed — appending more audio would invalidate the existing SBV. Start a new session.`)
  }
  if (isLiveSessionRunning(sessionId)) {
    throw new UploadError('This session is being transcribed, so no more audio can be added to it.', 409)
  }
  return manifest
}

/**
 * Lay one batch of uploads out under the session and then save the manifest,
 * once. Until that save the session on disk is as it was, so a Tomes stopped
 * part way never leaves a session listing only some of its speakers.
 */
async function ingestBatch(args: {
  manifest: SessionManifest
  inputs: Array<{ path: string; originalName: string }>
  displayNameOverrides?: Record<string, string>
  fileOrder?: string[]
  startOffsetMs: number
  chunkIndexOffset: number
  /** Adding to a session already on disk. */
  append?: boolean
}): Promise<ExtractResult> {
  if (args.inputs.length === 0) {
    throw new Error('No files uploaded.')
  }

  // Partition into chunks. A chunk is either:
  //   - one .zip file (extracted to a workdir, audio files inside)
  //   - the group of all loose audio files (treated as one chunk together)
  // Order: respect args.fileOrder where present, otherwise upload order.
  const orderedInputs = orderInputs(args.inputs, args.fileOrder)
  const chunkGroups: Array<
    | { kind: 'zip'; input: { path: string; originalName: string } }
    | { kind: 'loose'; inputs: Array<{ path: string; originalName: string }> }
  > = []
  const looseBuffer: Array<{ path: string; originalName: string }> = []
  for (const input of orderedInputs) {
    if (/\.zip$/i.test(input.originalName)) {
      if (looseBuffer.length > 0) {
        chunkGroups.push({ kind: 'loose', inputs: [...looseBuffer] })
        looseBuffer.length = 0
      }
      chunkGroups.push({ kind: 'zip', input })
    } else {
      looseBuffer.push(input)
    }
  }
  if (looseBuffer.length > 0) {
    chunkGroups.push({ kind: 'loose', inputs: looseBuffer })
  }

  if (chunkGroups.length === 0) {
    throw new Error('No files uploaded.')
  }

  const { manifest } = args
  const { sessionId } = manifest
  const moved: string[] = []
  const parts: Array<{ isFirst: boolean; start: string | null; durationMs: number }> = []
  let originalsNotKept: string[] = []
  const additions: Array<Parameters<typeof addTrack>[1]> = []
  let saved = false
  const overrides = normalizeOverrides(args.displayNameOverrides)
  const allChunks: ExtractedChunk[] = []
  const flatTracks: ExtractedTrack[] = []
  const workdirs: string[] = []
  let cumulativeMs = args.startOffsetMs

  try {
    // Pass 1: extract zips and probe every audio file before moving anything
    // into the session directory or writing to the manifest. If any file is
    // unreadable, an append leaves the existing session untouched and a new
    // upload rolls back via cleanupSessionDir.
    const stagedChunks: Array<{
      chunkIndex: number
      chunkLabel: string
      /** When the recording says it began. */
      start: string | null
      tracks: Array<{
        absPath: string
        originalName: string
        parsed: ReturnType<typeof parseSpeakerFromFilename>
        durationMs: number
      }>
    }> = []

    for (let localIndex = 0; localIndex < chunkGroups.length; localIndex++) {
      const chunkIndex = args.chunkIndexOffset + localIndex
      const group = chunkGroups[localIndex]
      // Resolve the candidate audio files for this chunk.
      let candidates: Array<{ absPath: string; originalName: string }> = []
      let chunkLabel: string
      if (group.kind === 'zip') {
        const workdir = path.join(
          path.dirname(group.input.path),
          unzipDirName()
        )
        await ensureDir(workdir)
        workdirs.push(workdir)
        await extractAudioFromZip(group.input.path, workdir, group.input.originalName, sessionDir(sessionId))
        candidates = await listAudioFilesIn(workdir)
        chunkLabel = group.input.originalName
      } else {
        candidates = group.inputs.map((i) => ({
          absPath: i.path,
          originalName: i.originalName,
        }))
        chunkLabel = `Loose files (${group.inputs.length})`
      }
      const info = candidates.find((c) => c.originalName.toLowerCase() === 'info.txt')
      const start = info ? craigStart(await fs.readFile(info.absPath, 'utf8')) : null
      const audioFiles = candidates
        .filter((c) => AUDIO_EXTS.has(path.extname(c.originalName).toLowerCase()))
        // Directory-walk order is arbitrary. Sorting by Craig's track
        // number (then name) keeps the speaker list in a stable, familiar
        // order across batches instead of shuffling per upload.
        .map((c) => ({ ...c, parsed: parseSpeakerFromFilename(c.originalName) }))
        .sort((a, b) => {
          const ai = a.parsed.trackIndex ?? Number.MAX_SAFE_INTEGER
          const bi = b.parsed.trackIndex ?? Number.MAX_SAFE_INTEGER
          return ai !== bi ? ai - bi : a.originalName.localeCompare(b.originalName)
        })

      const probed: Array<{
        absPath: string
        originalName: string
        parsed: ReturnType<typeof parseSpeakerFromFilename>
        durationMs: number
      }> = []
      for (const [at, candidate] of audioFiles.entries()) {
        const track = `Track ${candidate.parsed.trackIndex ?? at + 1} (${path.extname(candidate.originalName).toLowerCase()})`
        const durationMs = await probeDurationMs(candidate.absPath, candidate.originalName, track)
        probed.push({ ...candidate, durationMs })
      }
      stagedChunks.push({ chunkIndex, chunkLabel, start, tracks: probed })
    }

    // Pass 2: every candidate is readable audio — move files in and update
    // the manifest.
    for (const chunk of stagedChunks) {
      if (chunk.tracks.length === 0) {
        // A chunk with no audio is weird but not fatal — skip it.
        allChunks.push({
          index: chunk.chunkIndex,
          startedAtMs: cumulativeMs,
          durationMs: 0,
          label: chunk.chunkLabel,
          tracks: [],
        })
        continue
      }

      const chunkTracks: ExtractedTrack[] = []
      let chunkDurationMs = 0
      for (const candidate of chunk.tracks) {
        const { parsed, durationMs } = candidate
        const overrideKey = candidate.originalName.toLowerCase()
        const displayName = overrides[overrideKey]?.trim() || parsed.displayName
        const speakerId = parsed.speakerId
        const ext = path.extname(candidate.originalName).toLowerCase()
        const utteranceId = `u_${randomUUID().slice(0, 8)}`
        const targetDir = audioDir(sessionId, speakerId)
        await ensureDir(targetDir)
        const targetFilename = `${utteranceId}${ext}`
        const targetPath = path.join(targetDir, targetFilename)
        moved.push(targetPath)
        await moveOrCopy(candidate.absPath, targetPath)

        if (durationMs > chunkDurationMs) chunkDurationMs = durationMs

        const utterance: UtteranceEntry = {
          utteranceId,
          startedAtMs: cumulativeMs,
          endedAtMs: cumulativeMs + durationMs,
          filename: targetFilename,
          durationMs,
        }
        const added = { discordUserId: speakerId, discordDisplayName: displayName, utterance }
        additions.push(added)
        if (!args.append) addTrack(manifest, added)

        const track: ExtractedTrack = {
          speakerId,
          displayName,
          filename: targetFilename,
          durationMs,
          chunkIndex: chunk.chunkIndex,
          trackIndex: parsed.trackIndex,
        }
        chunkTracks.push(track)
        flatTracks.push(track)
      }

      allChunks.push({
        index: chunk.chunkIndex,
        startedAtMs: cumulativeMs,
        durationMs: chunkDurationMs,
        label: chunk.chunkLabel,
        tracks: chunkTracks,
      })
      parts.push({ isFirst: cumulativeMs === 0, start: chunk.start, durationMs: chunkDurationMs })
      cumulativeMs += chunkDurationMs
    }

    if (flatTracks.length === 0) {
      throw new Error('No audio files found in the upload (expected .wav, .flac, .ogg, .opus, .mp3, .m4a, or .aac).')
    }
    const originals = await keepOriginals(
      sessionId,
      chunkGroups.flatMap((group) => (group.kind === 'zip' ? [group.input] : [])),
    )
    moved.push(...originals.kept)
    originalsNotKept = originals.notKept
    // Onto the session as it is now, not as it was before the unpacking.
    const target = args.append ? await appendableManifest(sessionId) : manifest
    if (args.append) for (const added of additions) addTrack(target, added)
    for (const p of parts) target.recorded = withPart(target.recorded, p.isFirst, p.start, p.durationMs)
    await writeJson(manifestPath(sessionId), target)
    saved = true
  } finally {
    // Best-effort cleanup of zip workdirs whether the loop succeeded or not.
    for (const wd of workdirs) {
      await fs.rm(wd, { recursive: true, force: true }).catch(() => undefined)
    }
    // A failed batch takes back the copies it had made; no manifest names them.
    if (!saved) for (const file of moved) await fs.rm(file, { force: true }).catch(() => undefined)
  }

  return {
    sessionId,
    chunks: allChunks,
    tracks: flatTracks,
    totalDurationMs: cumulativeMs,
    ...(originalsNotKept.length > 0 ? { originalsNotKept } : {}),
  }
}

/**
 * Highest `endedAtMs` across every utterance in the manifest. Used as
 * the next batch's start offset so Part 2 plays immediately after
 * Part 1. Returns 0 for empty manifests.
 */
function computeManifestEndMs(manifest: { participants: Array<{ utterances: Array<{ endedAtMs: number }> }> }): number {
  let max = 0
  for (const p of manifest.participants) {
    for (const u of p.utterances) {
      if (u.endedAtMs > max) max = u.endedAtMs
    }
  }
  return max
}

/**
 * Best-effort count of existing chunks in a manifest, used to assign
 * sequential chunkIndex values across batches so the UI can render a
 * stable batch label per chunk. The manifest doesn't directly store
 * chunk boundaries (utterances are flat per participant), so we
 * approximate using distinct startedAtMs values across participants —
 * each unique start time corresponds to one chunk's start.
 */
function countExistingChunks(manifest: { participants: Array<{ utterances: Array<{ startedAtMs: number }> }> }): number {
  const starts = new Set<number>()
  for (const p of manifest.participants) {
    for (const u of p.utterances) starts.add(u.startedAtMs)
  }
  return starts.size
}

function orderInputs(
  inputs: Array<{ path: string; originalName: string }>,
  fileOrder: string[] | undefined
): Array<{ path: string; originalName: string }> {
  if (!fileOrder || fileOrder.length === 0) return inputs
  // Two files from different folders can share a name, so each is taken once.
  const left = [...inputs]
  const ordered = fileOrder.flatMap((name) => {
    const at = left.findIndex((input) => input.originalName === name)
    return at < 0 ? [] : left.splice(at, 1)
  })
  // Append anything the client didn't mention (defensive — shouldn't happen)
  // so we don't silently drop uploads.
  return [...ordered, ...left]
}

async function listAudioFilesIn(
  rootDir: string
): Promise<Array<{ absPath: string; originalName: string }>> {
  const out: Array<{ absPath: string; originalName: string }> = []
  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      // A zip made on a Mac carries hidden companions (__MACOSX/._track.flac)
      // that have an audio extension but hold no audio.
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(abs)
      } else if (entry.isFile()) {
        out.push({ absPath: abs, originalName: entry.name })
      }
    }
  }
  await walk(rootDir)
  return out
}

function normalizeOverrides(input: Record<string, string> | undefined): Record<string, string> {
  if (!input) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') out[k.toLowerCase()] = v
  }
  return out
}

async function moveOrCopy(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      await fs.copyFile(from, to)
      await fs.unlink(from).catch(() => undefined)
    } else {
      throw err
    }
  }
}

function addTrack(
  manifest: SessionManifest,
  args: {
    discordUserId: string
    discordDisplayName?: string
    utterance: UtteranceEntry
  }
): void {
  let participant = manifest.participants.find((p) => p.discordUserId === args.discordUserId)
  if (!participant) {
    participant = {
      discordUserId: args.discordUserId,
      discordDisplayName: args.discordDisplayName,
      utterances: [],
    }
    manifest.participants.push(participant)
  } else if (args.discordDisplayName && !participant.discordDisplayName) {
    participant.discordDisplayName = args.discordDisplayName
  }
  participant.utterances.push(args.utterance)
}

/**
 * Track duration in ms, measured rather than estimated.
 *
 * ffmpeg's `Duration:` header is a guess for raw streams that carry no
 * container index. On Craig's ADTS `.aac` exports it prints "Estimating
 * duration from bitrate, this may be inaccurate" and can be out by 5x —
 * an observed 1h41m track was reported as 8h19m. That number becomes the
 * chunk length, and the chunk length is what the NEXT batch's start
 * offset is built from, so a single bad probe pushed every following part
 * of the session hours down the timeline.
 *
 * `-c copy -f null -` demuxes every packet without decoding and reports
 * the true end timestamp (~2s for a 100-minute track). If ffmpeg fails
 * to read the file or sees no audio stream, throw UnreadableAudioError
 * rather than falling back to 0 ms. If the packet walk exits cleanly
 * with an audio stream but emits no progress timestamp, fall back to
 * ffmpeg's `Duration:` header.
 */
const AUDIO_STREAM_RE = /Stream #\d+:\d+.*:\s*Audio:/

type FfmpegProbeResult = {
  code: number | null
  stderr: string
  spawnFailed: boolean
}

async function probeDurationMs(audioPath: string, originalName: string, track: string): Promise<number> {
  const walk = await runFfmpeg(['-i', audioPath, '-c', 'copy', '-f', 'null', '-'])
  if (walk.spawnFailed) {
    throw new UploadError(`Could not run ffmpeg to read ${originalName}. Check that ffmpeg is installed.`, 500, `Could not run ffmpeg to read ${track}.`)
  }
  if (walk.code !== 0 || !AUDIO_STREAM_RE.test(walk.stderr)) {
    throw new UnreadableAudioError(originalName, track)
  }
  const measured = parseLastProgressTimeMs(walk.stderr)
  if (measured > 0) return measured
  return parseHeaderDurationMs(walk.stderr)
}

function runFfmpeg(args: string[]): Promise<FfmpegProbeResult> {
  const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg'
  return new Promise<FfmpegProbeResult>((resolve) => {
    const child = spawn(ffmpegPath, ['-hide_banner', ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const chunks: Buffer[] = []
    let settled = false
    child.stderr.on('data', (b: Buffer) => chunks.push(b))
    child.on('error', () => {
      if (settled) return
      settled = true
      resolve({ code: null, stderr: Buffer.concat(chunks).toString('utf8'), spawnFailed: true })
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      resolve({ code, stderr: Buffer.concat(chunks).toString('utf8'), spawnFailed: false })
    })
  })
}

/** Last `time=HH:MM:SS.ff` ffmpeg emitted — the measured end of stream.
 *  Exported for tests. */
export function parseLastProgressTimeMs(stderr: string): number {
  const matches = stderr.match(/time=\s*(\d+):(\d\d):(\d\d)(?:\.(\d+))?/g)
  if (!matches || matches.length === 0) return 0
  return hmsToMs(matches[matches.length - 1])
}

/** ffmpeg's `Duration:` header. Only a bitrate estimate for raw streams.
 *  Exported for tests. */
export function parseHeaderDurationMs(stderr: string): number {
  const m = stderr.match(/Duration:\s+(\d+):(\d\d):(\d\d)(?:\.(\d+))?/)
  return m ? hmsToMs(m[0]) : 0
}

function hmsToMs(text: string): number {
  const m = text.match(/(\d+):(\d\d):(\d\d)(?:\.(\d+))?/)
  if (!m) return 0
  const hh = Number(m[1])
  const mm = Number(m[2])
  const ss = Number(m[3])
  const frac = m[4] ? Number(`0.${m[4]}`) : 0
  return Math.round((hh * 3600 + mm * 60 + ss + frac) * 1000)
}

/**
 * Record the end of a run. Only one that produced a transcript marks the
 * session "processed" (processing.transcribedAt + sbvPath). The rest of `processing` is kept: the run that just finished left its
 * error list and progress snapshot there, and this is the last write.
 */
export async function markSessionFinalized(sessionId: string, { transcribed = true } = {}): Promise<void> {
  const m = await readManifest(sessionId)
  if (!m) return
  m.endedAt = m.endedAt ?? new Date().toISOString()
  if (transcribed) m.processing = {
    ...m.processing,
    transcribedAt: new Date().toISOString(),
    sbvPath: 'session.sbv',
  }
  await writeJson(manifestPath(sessionId), m)
}

export async function cleanupSessionDir(sessionId: string): Promise<void> {
  await fs.rm(sessionDir(sessionId), { recursive: true, force: true }).catch(() => undefined)
}

/**
 * Delete only the audio/ subdirectory. Keeps manifest.json, session.sbv,
 * per-utterance transcripts/ and the original zips. Used by the "Delete audio (keep
 * transcript)" button on the Sessions tab to reclaim disk space without
 * losing the chronicle input.
 */
export async function deleteSessionAudio(sessionId: string): Promise<number> {
  const audioRoot = path.join(sessionDir(sessionId), 'audio')
  const bytes = await directorySizeBytes(audioRoot).catch(() => 0)
  await fs.rm(audioRoot, { recursive: true, force: true }).catch(() => undefined)
  return bytes
}

async function directorySizeBytes(dir: string): Promise<number> {
  let total = 0
  async function walk(d: string): Promise<void> {
    const entries = await fs.readdir(d, { withFileTypes: true })
    for (const entry of entries) {
      const abs = path.join(d, entry.name)
      if (entry.isDirectory()) {
        await walk(abs)
      } else if (entry.isFile()) {
        const stat = await fs.stat(abs)
        total += stat.size
      }
    }
  }
  try {
    await walk(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw err
  }
  return total
}
