// Session list + delete + live transcription state. The live state
// endpoint (`/api/sessions/:id/live`) is polled by the Upload panel while
// Whisper is grinding through a freshly-uploaded multitrack session so the
// UI can stream the running SBV + observed speakers.

import express, { type Response, type Router } from 'express'
import { withMeasuringStopped } from '../services/sessions/speechMeasure.js'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import {
  deleteSession,
  deriveRunState,
  listSessions,
  readManifest,
  sessionDir,
  type LiveRunState,
  type SessionManifest,
} from '../services/sessions/sessionManifest.js'
import {
  getLiveSessionState,
  NothingToRelabelError,
  refreshLiveSbv,
  throughputOf,
  type LiveState,
} from '../services/sessions/liveSessionBridge.js'
import type { SessionFiles } from '../../../../shared/contracts/multitrackUpload.js'
import { rejectInvalidId, safeResolveInside } from '../../../platform/validators.js'
import { findOriginal, findTrack, hasTracks, listOriginals } from '../services/upload/originals.js'
import { rejectWhileAddingAudio } from '../services/upload/importLock.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { laughsForChronicle, laughterAnswer, stopListening, tagTableLaughs } from '../services/reactions/laughter.js'
import { sessionLoudness, tagLoudCues } from '../services/reactions/loudness.js'
import { faultReply } from '../../../platform/diskFault.js'
import { forLog } from '../services/logged.js'

/** An implementation registered before the run state existed reports none. */
function liveRunState(state: LiveState): LiveRunState {
  return state.runState ?? (state.active || state.pending > 0 ? 'transcribing' : 'done')
}

function manifestTotals(manifest: SessionManifest | null): { utterances: number; audioMs: number } {
  let utterances = 0
  let audioMs = 0
  for (const p of manifest?.participants ?? []) {
    for (const u of p.utterances) {
      utterances += 1
      audioMs += u.durationMs || 0
    }
  }
  return { utterances, audioMs }
}

/** One timestamp line per cue. */
function countSbvCues(sbv: string): number {
  let cues = 0
  for (const line of sbv.split(/\r?\n/)) {
    if (/^\d+:\d\d:\d\d\.\d{3},\d+:\d\d:\d\d\.\d{3}$/.test(line.trim())) cues += 1
  }
  return cues
}

// rejectInvalidId is the shared route-level guard (server/platform/validators.ts).
// Express's path-to-regexp decodes %2F / %2E inside a single :id segment
// before populating req.params.id, so a request like
//   DELETE /api/sessions/..%2F..%2Fetc
// reaches us with `req.params.id === "../../etc"`. The assertValidSessionId
// call inside sessionDir() is the defence-in-depth backstop.

function sendRecording(res: Response, { dir, filename }: { dir: string; filename: string }): void {
  res.download(filename, filename, { root: dir, dotfiles: 'allow' }, (err) => {
    if (!err) return
    // A broken download must look broken, never like a shorter file.
    if (res.headersSent) return void res.destroy()
    const status = (err as { status?: number }).status === 416 ? 416 : 500
    res.status(status).json({ error: 'The original file could not be read.' })
  })
}

export function sessionsRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/sessions GET', async (_req, res) => {
    const sessions = await Promise.all(
      (await listSessions()).map(async (manifest): Promise<SessionManifest & SessionFiles> => ({
        ...manifest,
        originals: await listOriginals(manifest.sessionId),
        hasTracks: await hasTracks(manifest.sessionId),
      })),
    )
    res.json({ sessions })
  }))

  router.delete('/:id', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    if (rejectWhileAddingAudio(req.params.id, res)) return
    try {
      await stopListening(req.params.id)
      await withMeasuringStopped(req.params.id, () => deleteSession(req.params.id))
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json(faultReply(err))
    }
  })

  /**
   * Live transcription state. Polled by the Upload panel every couple of
   * seconds while a session is in flight; also works for sessions that
   * have already finalised (returns the snapshot of the on-disk SBV).
   */
  router.get('/:id/live', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    try {
      const sessionId = req.params.id
      const state = getLiveSessionState(sessionId)
      const manifest = await readManifest(sessionId)
      if (!manifest) {
        res.status(404).json({ error: 'That recording is no longer in Tomes.' })
        return
      }
      // Read the on-disk SBV. For active sessions liveQueue keeps this
      // file fresh after every utterance, so it always reflects current
      // transcription progress. For sessions where state was already
      // forgotten (e.g. server restart after recording ended) we still
      // serve whatever's on disk.
      let sbv = ''
      try {
        sbv = await readFile(path.join(sessionDir(sessionId), 'session.sbv'), 'utf8')
      } catch {
        // No SBV yet — the first utterance hasn't transcribed.
      }
      const participants = state
        ? Array.from(state.participants.entries()).map(([discordUserId, info]) => ({
            discordUserId,
            discordDisplayName: info.discordDisplayName,
          }))
        : (manifest?.participants ?? []).map((p) => ({
            discordUserId: p.discordUserId,
            discordDisplayName: p.discordDisplayName,
          }))
      // In-memory state wins while the server holds it. Otherwise the
      // manifest's snapshot stands in, so a finished session keeps its
      // numbers after the state is forgotten and a session the server died
      // under says so. A manifest from before snapshots existed is read as
      // complete when it says it was transcribed.
      const progress = manifest?.processing.progress
      const totals = manifestTotals(manifest)
      const runState = state ? liveRunState(state) : deriveRunState(manifest)
      const done = runState === 'done'
      const utterancesTotal = state?.utterancesTotal ?? progress?.utterancesTotal ?? totals.utterances
      const utterancesDone =
        state?.utterancesDone ?? progress?.utterancesDone ?? (done ? totals.utterances : 0)
      const totalAudioMs = state?.totalAudioMs ?? progress?.totalAudioMs ?? totals.audioMs
      // Completed audio plus however far the engine has got through the
      // utterance in flight, so the bar moves during a long utterance.
      const processedAudioMs = state
        ? (state.processedAudioMs ?? 0) + (state.current?.progressMs ?? 0)
        : (progress?.processedAudioMs ?? (done ? totals.audioMs : 0))
      // `processedUtterances` / `enqueued` are at the utterance granularity
      // (one Whisper invocation each) and drive the post-stop progress bar.
      // `segments` counts cues emitted into the SBV, which is per-Whisper-
      // segment (usually 1-3 segments per utterance); without state, the
      // on-disk SBV is the cue count.
      res.json({
        sessionId,
        active: state?.active ?? false,
        pending: state?.pending ?? 0,
        processed: state?.processedUtterances ?? utterancesDone,
        enqueued: state?.enqueued ?? utterancesTotal,
        cueCount: state ? state.segments.length : countSbvCues(sbv),
        errors: state?.errors ?? manifest?.processing.errors ?? [],
        participants,
        sbv,
        finalized: !!manifest?.processing.sbvPath,
        runState,
        startedAt: state ? (state.startedAt ?? null) : (progress?.startedAt ?? null),
        lastActivityAt: state ? (state.lastActivityAt ?? null) : (progress?.lastActivityAt ?? null),
        // So the client can correct for clock skew before comparing
        // lastActivityAt with its own clock.
        serverNow: Date.now(),
        totalAudioMs,
        processedAudioMs,
        utterancesTotal,
        utterancesDone,
        current: state?.current ?? null,
        engine: state ? (state.engine ?? null) : (progress?.engine ?? null),
        throughput: state ? throughputOf(state.completed ?? []) : (progress?.throughput ?? null),
        failure: state ? (state.failure ?? null) : (progress?.failure ?? null),
        costUsd: state ? state.costUsd : progress?.costUsd,
      })
    } catch (err) {
      console.error('[api/sessions/:id/live] failed:', forLog(err))
      res.status(500).json(faultReply(err))
    }
  })

  /**
   * Force a fresh SBV rewrite using the latest speakers.json mapping.
   * Used by the Upload panel after the user updates a participant's
   * player / character names — the cached cues get re-emitted with the
   * new labels without re-running Whisper. 409 when the session has
   * nothing transcribed to re-label.
   */
  router.post('/:id/live/refresh', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    try {
      await refreshLiveSbv(req.params.id)
      res.json({ ok: true })
    } catch (err) {
      const status = err instanceof NothingToRelabelError ? 409 : 500
      res.status(status).json(faultReply(err))
    }
  })

  // One of the recording zips this session was made from, as uploaded. Sent
  // with ranges, so a browser can carry on a download of several GB.
  router.get('/:id/original/:filename', asyncRoute('api/sessions original GET', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    const kept = await findOriginal(req.params.id, req.params.filename)
    if (!kept) return res.status(404).json({ error: 'That original file is no longer kept with this session.' })
    sendRecording(res, kept)
  }))

  // One of the session's own audio files, for a session made from loose files:
  // those are its original.
  router.get('/:id/audio/:participant/:filename', asyncRoute('api/sessions audio GET', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    const track = await findTrack(req.params.id, req.params.participant, req.params.filename)
    if (!track) return res.status(404).json({ error: 'That audio file is no longer kept with this session.' })
    sendRecording(res, track)
  }))

  router.get('/:id/laughter', asyncRoute('sessions laughter', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    res.json(await laughterAnswer(req.params.id))
  }))

  router.get('/:id/sbv', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    try {
      const manifest = await readManifest(req.params.id)
      if (!manifest?.processing.sbvPath) {
        return res.status(404).json({ error: 'SBV not produced yet' })
      }
      // Defence-in-depth: the manifest is server-written and every code
      // path that writes it hardcodes 'session.sbv', so the resolved
      // path is stable today. But if a future caller (a migration, an
      // import flow) ever lets a user-controlled string land in
      // `processing.sbvPath`, this containment check refuses to read
      // outside the session directory.
      const root = sessionDir(req.params.id)
      const fullPath = safeResolveInside(root, manifest.processing.sbvPath)
      if (!fullPath) {
        return res.status(400).json({ error: 'malformed manifest sbvPath' })
      }
      await stat(fullPath)
      // `?tag=loud` is the copy handed to the chronicle: cues a player said
      // well above their own normal level carry a short marker the extras
      // step reads as a hint, and so does the line before the table laughed
      // when listening for laughter is on. The plain download stays the untouched file.
      // Measuring never blocks the hand-off: on any failure the untagged
      // transcript is served.
      if (req.query.tag === 'loud') {
        const sbv = await readFile(fullPath, 'utf8')
        let tagged = sbv
        try {
          const report = await sessionLoudness(req.params.id)
          if (report) tagged = tagLoudCues(sbv, report.loud)
        } catch (err) {
          console.warn(`[sessions] loudness pass failed for ${req.params.id}:`, forLog((err as Error).message))
        }
        tagged = tagTableLaughs(tagged, await laughsForChronicle(req.params.id))
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        return res.send(tagged)
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      // RFC 6266 encoded form. The id is already isValidSessionId() so
      // it's [a-zA-Z0-9_-]{1,64} — encodeURIComponent is a no-op for
      // those chars but keeps the header well-formed if the validator
      // is ever loosened.
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(`${req.params.id}.sbv`)}`,
      )
      createReadStream(fullPath).pipe(res)
    } catch (err) {
      res.status(404).json(faultReply(err))
    }
  })

  return router
}
