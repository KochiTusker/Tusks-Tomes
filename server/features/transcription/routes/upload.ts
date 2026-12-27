// Multitrack upload API. Three-stage flow:
//
//   1. POST /api/sessions/upload-multitrack
//      Accepts one .zip OR multiple loose audio files via multipart form.
//      Lays them out as `{dataDir}/sessions/<id>/audio/<speakerId>/*.<ext>`
//      and writes a session manifest. Returns the session ID + detected
//      speakers so the UI can show a preview before transcription starts.
//
//   2. POST /api/sessions/:id/append-multitrack         (optional, repeatable)
//      Same payload shape as upload-multitrack, but stitches the new
//      batch onto the END of an existing session's timeline so Part 2
//      plays after Part 1. Used for staged batch uploads where the user
//      uploads each part separately and commits between batches.
//
//   3. POST /api/sessions/:id/transcribe-multitrack
//      Kicks off Whisper across every utterance the upload+append calls
//      wrote. Returns immediately; the existing /api/sessions/:id/live
//      progress polling endpoint reports progress as utterances complete.

import express, { type ErrorRequestHandler, type Router, type RequestHandler } from 'express'
import multer from 'multer'
import { promises as fs } from 'node:fs'
import {
  appendMultitrackUpload,
  extractMultitrackUpload,
  cleanupSessionDir,
  deleteSessionAudio,
  markSessionFinalized,
} from '../services/upload/extractMultitrack.js'
import { addingAudio, rejectWhileAddingAudio } from '../services/upload/importLock.js'
import { NO_ROOM_MESSAGE, UploadError } from '../services/upload/uploadError.js'
import { deleteOriginals } from '../services/upload/originals.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { UPLOAD_TMP_DIR, uploadFileName } from '../services/upload/sweepUploads.js'
import { readManifest } from '../services/sessions/sessionManifest.js'
import { estimateSessionSpeech, withMeasuringStopped } from '../services/sessions/speechMeasure.js'
import { transcriptionPace } from '../services/sessions/transcriptionPace.js'
import { stopListening, warmSessionLaughter } from '../services/reactions/laughter.js'
import { warmSessionLoudness } from '../services/reactions/loudness.js'
import { cloudRunsFromThisComputerOnly } from './transcriptionEngine.js'
import {
  failLiveSession,
  forgetLiveSession,
  isLiveSessionRunning,
  transcribeExistingSession,
} from '../services/whisper/liveQueue.js'
import { rejectInvalidId } from '../../../platform/validators.js'
import { jobForResponse } from '../../../platform/statusLines.js'
import { parseDisplayNameOverrides, parseFileOrder } from '../services/upload/multipartFields.js'
import { faultReply } from '../../../platform/diskFault.js'
import { forLog } from '../services/logged.js'

// Validates :id BEFORE multer parses the multipart body. Without this
// ordering, multer streams every uploaded byte to UPLOAD_TMP_DIR before
// our handler runs — a bogus :id (or a hostile loop of them) fills the
// tmp disk with no auth. Drains the request body on rejection so the
// client's upload buffer doesn't stay open holding GB of in-flight data.
function gateById(): RequestHandler {
  return (req, res, next) => {
    if (!rejectInvalidId(req.params.id, res)) return next()
    req.on('data', () => undefined)
    req.on('end', () => undefined)
    // res has already been written by rejectInvalidId
    return
  }
}

// System-wide in-flight upload byte counter. Beyond this cap, refuse
// new multipart uploads — before multer touches disk. The counter
// accumulates ACTUALLY-RECEIVED bytes from the request body, not the
// client-declared Content-Length header. The previous implementation
// trusted the header, which let an attacker open three keep-alive
// connections each declaring `Content-Length: 6_000_000_000` and
// sending zero body bytes — the counter immediately reserved 18 GB,
// blocking every legitimate upload with 503. The actual-bytes version
// only counts what's on the wire, so a stalled / lying client cannot
// starve the cap.
//
// On overflow we 503 and destroy the request, releasing the connection
// immediately. Multer's per-file and per-request (32 files) limits still
// apply downstream.
let inFlightBytes = 0
const MAX_IN_FLIGHT_BYTES = 16 * 1024 * 1024 * 1024 // 16 GB
const TOO_BIG_MESSAGE =
  'That is over 16 GB, too much for one upload. Add the parts one at a time.'

/** Says so in the log from the first byte: a long session takes minutes to arrive. */
const reportUpload: RequestHandler = (_req, res, next) => {
  jobForResponse(res, 'Receiving and reading uploaded audio')
  next()
}

// Test hook: expose the current counter so unit tests can assert on it
// without poking at the implementation. Not exported for production use.
export function _getInFlightBytesForTests(): number {
  return inFlightBytes
}

// Exported for Phase 8 — `/api/parse/docx` is an
// upload route that live in server/index.ts (not under uploadRouter),
// so it needs to import uploadGate to share the same system-wide cap.
export function uploadGate(): RequestHandler {
  return (req, res, next) => {
    // Fast-fail on egregiously-large declared Content-Length so we don't
    // even start receiving the body. Any value above the system-wide
    // cap is rejected outright (with header truth still verified by
    // the streaming check below). A missing/zero/unparseable header
    // proceeds to streaming verification.
    const lenHeader = req.get('content-length')
    const declared = lenHeader ? Number(lenHeader) : 0
    if (Number.isFinite(declared) && declared > MAX_IN_FLIGHT_BYTES) {
      return res.status(413).json({ error: TOO_BIG_MESSAGE })
    }

    let bytesThisReq = 0
    let rejected = false
    req.on('data', (chunk: Buffer) => {
      if (rejected) return
      bytesThisReq += chunk.length
      inFlightBytes += chunk.length
      if (inFlightBytes > MAX_IN_FLIGHT_BYTES) {
        rejected = true
        // Roll back our contribution so the counter doesn't leak above
        // the cap once this request is closed.
        inFlightBytes -= bytesThisReq
        if (!res.headersSent) {
          res.status(503).json({ error: 'Upload queue full, try again shortly.' })
        }
        req.destroy()
      }
    })
    res.on('close', () => {
      if (!rejected) {
        inFlightBytes = Math.max(0, inFlightBytes - bytesThisReq)
      }
    })
    return next()
  }
}

// One file may be as large as a whole upload: a long session's zip runs to
// several GB, and it is unpacked from disk a file at a time.
const PER_FILE_MAX_BYTES = MAX_IN_FLIGHT_BYTES
const MAX_FILES_PER_REQUEST = 32

const uploadDisk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdir(UPLOAD_TMP_DIR, { recursive: true })
        .then(() => cb(null, UPLOAD_TMP_DIR))
        .catch((err) => cb(err, UPLOAD_TMP_DIR))
    },
    filename: (_req, file, cb) => {
      cb(null, uploadFileName(file.originalname.replace(/[^\w.-]+/g, '_')))
    },
  }),
  // Browsers send a file's name as UTF-8.
  defParamCharset: 'utf8',
  limits: {
    fileSize: PER_FILE_MAX_BYTES,
    files: MAX_FILES_PER_REQUEST,
  },
})

/** The temporary copies of an upload. What an import moved into its session
 *  is already gone from here. */
async function removeTemporary(files: Express.Multer.File[]): Promise<void> {
  for (const f of files) {
    await fs.unlink(f.path).catch(() => undefined)
  }
}

const statusOf = (err: unknown, fallback: number): number =>
  err instanceof UploadError ? err.status : (err as NodeJS.ErrnoException).code === 'ENOSPC' ? 507 : fallback

const messageOf = (err: unknown): string =>
  (err as NodeJS.ErrnoException).code === 'ENOSPC' ? NO_ROOM_MESSAGE : (err as Error).message

/** Faults from receiving the files, before a route's own handling starts. */
const receiveFailed: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err)
  console.error('[api/upload] could not receive the files:', forLog(err))
  const tooBig = (err as { code?: string }).code === 'LIMIT_FILE_SIZE'
  res.status(tooBig ? 413 : statusOf(err, 500)).json({ error: tooBig ? TOO_BIG_MESSAGE : messageOf(err) })
}

export function uploadRouter(): Router {
  const router = express.Router()

  router.post('/upload-multitrack', uploadGate(), reportUpload, uploadDisk.array('files', MAX_FILES_PER_REQUEST), async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? []
    if (files.length === 0) {
      return res.status(400).json({ error: 'No files received under the "files" field.' })
    }
    try {
      const channelName = typeof req.body.voiceChannelName === 'string'
        ? req.body.voiceChannelName
        : undefined
      const displayNameOverrides = parseDisplayNameOverrides(req.body)
      const fileOrder = parseFileOrder(req.body)
      const result = await extractMultitrackUpload({
        inputs: files.map((f) => ({ path: f.path, originalName: f.originalname })),
        voiceChannelName: channelName,
        displayNameOverrides,
        fileOrder,
      })
      await removeTemporary(files)
      res.json(result)
    } catch (err) {
      await removeTemporary(files)
      console.error('[api/upload-multitrack] failed:', forLog(err))
      res.status(statusOf(err, 500)).json({ error: messageOf(err) })
    }
  })

  // Append another batch of audio onto the tail of an existing session.
  // Same multipart payload shape as POST /upload-multitrack. Refuses to
  // append if the session is already transcribed.
  //
  // gateById runs BEFORE multer so a bogus :id (or a hostile loop of
  // them) never makes it to disk via UPLOAD_TMP_DIR. uploadGate caps
  // total in-flight bytes system-wide.
  router.post('/:id/append-multitrack', gateById(), uploadGate(), reportUpload, uploadDisk.array('files', MAX_FILES_PER_REQUEST), async (req, res) => {
    const sessionId = req.params.id
    const files = (req.files as Express.Multer.File[] | undefined) ?? []
    if (files.length === 0) {
      return res.status(400).json({ error: 'No files received under the "files" field.' })
    }
    try {
      const displayNameOverrides = parseDisplayNameOverrides(req.body)
      const fileOrder = parseFileOrder(req.body)
      const result = await appendMultitrackUpload({
        sessionId,
        inputs: files.map((f) => ({ path: f.path, originalName: f.originalname })),
        displayNameOverrides,
        fileOrder,
      })
      await removeTemporary(files)
      res.json(result)
    } catch (err) {
      // Don't delete the existing session on a failed append — the user
      // may want to retry. Just clean up the tmp upload files.
      await removeTemporary(files)
      console.error('[api/append-multitrack] failed:', forLog(err))
      const message = (err as Error).message
      const status = statusOf(err, /not found/i.test(message) ? 404 : /already been transcribed/i.test(message) ? 409 : 500)
      res.status(status).json({ error: messageOf(err) })
    }
  })

  // How much of the session is speech, measured here on this computer, so the
  // cost and time can be shown before anything is transcribed or sent. About
  // a quarter of a minute per hour of track audio, several tracks at once;
  // cached after the first ask. `?wait=0` answers with what is known so far.
  router.get('/:id/speech-measure', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    try {
      const measure = await estimateSessionSpeech(req.params.id, req.query.wait !== '0')
      if (!measure) return res.status(404).json({ error: 'No audio to measure for this session.' })
      // A time is a bonus: without one the rest is still worth showing.
      res.json({ ...measure, pace: await transcriptionPace().catch(() => null) })
    } catch (err) {
      // The detail stays in the log.
      console.error('[api/speech-measure] failed:', forLog(err))
      res.status(500).json({ error: 'Could not measure the speech in this session. See the server log.' })
    }
  })

  router.post('/:id/transcribe-multitrack', cloudRunsFromThisComputerOnly(), async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    const sessionId = req.params.id
    if (rejectWhileAddingAudio(sessionId, res)) return
    const manifest = await readManifest(sessionId)
    if (!manifest) {
      return res.status(404).json({ error: `Session ${sessionId} not found.` })
    }
    // A second run on top of a live one would transcribe every utterance
    // twice and write every cue into the SBV twice.
    if (isLiveSessionRunning(sessionId)) {
      return res.status(409).json({ error: 'already running' })
    }
    // Kick off transcription async so the HTTP response returns immediately
    // and the UI can switch to polling the live state for progress.
    res.json({ sessionId, started: true })
    void (async () => {
      try {
        // transcribeExistingSession claims the session, drains the queue
        // and finalises, which writes processing.* and the progress
        // snapshot into the manifest before it returns. We set endedAt
        // afterwards and drop the in-memory state; the snapshot is on
        // disk by then, so /live keeps its numbers. A run that transcribed
        // nothing is not marked transcribed, so tracks can still be added.
        const run = await transcribeExistingSession(sessionId)
        const failed = run.runState === 'failed'
        await markSessionFinalized(sessionId, { transcribed: !failed })
        forgetLiveSession(sessionId)
        // Ready before the user presses "Use this transcript".
        if (!failed) warmSessionLoudness(sessionId)
        if (!failed) warmSessionLaughter(sessionId)
      } catch (err) {
        console.error('[api/transcribe-multitrack] worker failed:', forLog(err))
        await failLiveSession(sessionId, (err as Error).message)
      }
    })()
  })

  router.delete('/:id/upload-multitrack', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    if (rejectWhileAddingAudio(req.params.id, res)) return
    try {
      await stopListening(req.params.id)
      await withMeasuringStopped(req.params.id, () => cleanupSessionDir(req.params.id))
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json(faultReply(err))
    }
  })

  // Reclaim disk space without losing the transcript. Wipes audio/<id>
  // but leaves manifest.json, session.sbv, and per-utterance JSONs intact
  // so the Sessions tab still shows the session and Refinement can still
  // load the SBV. The original zips are kept too; loose audio files are
  // the tracks themselves, so those cannot be recovered.
  router.delete('/:id/audio', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    if (rejectWhileAddingAudio(req.params.id, res)) return
    try {
      await stopListening(req.params.id)
      const bytesFreed = await withMeasuringStopped(req.params.id, () => deleteSessionAudio(req.params.id))
      res.json({ ok: true, bytesFreed })
    } catch (err) {
      res.status(500).json(faultReply(err))
    }
  })

  // The recording zips as they were uploaded. Kept until this is pressed, so
  // a session can always be transcribed again or its audio used elsewhere.
  router.delete('/:id/original', asyncRoute('api/sessions original DELETE', async (req, res) => {
    if (rejectInvalidId(req.params.id, res)) return
    if (rejectWhileAddingAudio(req.params.id, res)) return
    // In turn with uploads, so a zip that arrives meanwhile is not deleted too.
    const bytesFreed = await addingAudio(req.params.id, () => deleteOriginals(req.params.id))
    res.json({ ok: true, bytesFreed })
  }))

  router.use(receiveFailed)

  return router
}
