// Audio transcription (server): the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { sessionsRouter } from './routes/sessions.js'
export { transcribeRouter } from './routes/transcribe.js'
export { transcriptionEngineRouter } from './routes/transcriptionEngine.js'
export { uploadGate, uploadRouter } from './routes/upload.js'
export { whisperRouter } from './routes/whisper.js'
export { registerWhisperCppRoutes } from './routes/whisperCpp.js'
export { registerLiveImpl } from './services/sessions/liveSessionBridge.js'
export { transcriptionEngineFile } from './services/whisper/engineConfig.js'
export { runSetup, venvDir, whisperInstalled } from './services/whisper/bootstrap.js'
export { getLiveSessionState, refreshLiveSbv } from './services/whisper/liveQueue.js'
export { stopAllListening } from './services/reactions/laughter.js'
export { sweepStalePieces } from './services/whisper/pieces.js'
export { transcriptionJobs } from './services/whisper/jobs.js'
export { sweepUnfinishedUploads, UPLOAD_TMP_DIR, uploadFileName } from './services/upload/sweepUploads.js'
export { backfillRawTranscripts, captionFiles } from './services/sessions/rawTranscriptExport.js'
export type { ParticipantEntry, SessionManifest, UtteranceEntry } from './services/sessions/sessionManifest.js'
