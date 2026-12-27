import { SESSIONS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  ChevronDown,
  ChevronUp,
  Download,
  Eraser,
  FileAudio,
  Play,
  RefreshCw,
  SendToBack,
  Trash2,
} from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import {
  deleteOriginals,
  deleteSession,
  sbvForChronicle,
  getTranscribeStatus,
  listSessions,
  originalDownloadUrl,
  sbvDownloadUrl,
  startTranscribe,
  trackDownloadUrl,
  type SessionManifest,
  type TranscribeProgress,
} from '@/features/transcription/lib/sessionsClient'
import { deleteSessionAudio } from '@/features/transcription/lib/multitrackUpload'
import { LiveTranscript } from './LiveTranscript'
import { SessionLaughs } from './SessionLaughs'
import { StillListening } from './StillListening'
import { useLaughterOn } from '../hooks/useLaughterOn'
import { formatBytes } from '@shared/lib/format'
import type { Played } from '@shared/contracts/playedSession'
import { playedWhen } from '@/features/transcription/lib/playedWhen'
import { missingTracks, peopleWithFailedTracks, splitErrorLines } from '@/features/transcription/lib/transcriptionLiveness'
import { DESK } from '@/platform/lib/look'
import { whileTranscriptComes } from '@/platform/lib/transcriptComing'

type ProgressMap = Record<string, TranscribeProgress | null>

/** How long the recording is, from its audio. An upload's own start and end
 *  times are when it was added, so they only stand in where there is none. */
export function recordingMs(manifest: SessionManifest): number {
  const spoken = manifest.participants.flatMap((p) => p.utterances)
  const length = spoken.reduce((end, u) => Math.max(end, u.endedAtMs), 0) - spoken.reduce((start, u) => Math.min(start, u.startedAtMs), Infinity)
  return length > 0 ? length : Date.parse(manifest.endedAt ?? '') - Date.parse(manifest.startedAt)
}

function fmtDuration(manifest: SessionManifest): string {
  if (!manifest.endedAt) return 'in progress'
  const ms = recordingMs(manifest)
  if (!Number.isFinite(ms) || ms <= 0) return '0s'
  const totalSec = Math.round(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

/** The status of a recording nobody has started on. */
const NOT_STARTED = 'Recorded'

/** The manifest keeps one entry for each audio file, not for each thing said. */
function audioFileCount(manifest: SessionManifest): number {
  return manifest.participants.reduce((acc, p) => acc + p.utterances.length, 0)
}

/** "1h 12m", "4h 03m", "12m", "40s" — audio time as a person reads it. */
export function fmtAudioMs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m`
  return `${s}s`
}

/**
 * One line that says where a session is. Prefers the audio figures when
 * the server reports them — utterances run from a second to twenty
 * minutes, so "12 of 40 tracks" says little about how long is left, while
 * "1h 12m of 4h 03m audio" says it exactly. Older servers omit those
 * fields and get the utterance percentage they always had.
 */
export function processingLabel(
  manifest: SessionManifest,
  progress: TranscribeProgress | null | undefined
): string {
  const runState = progress?.runState
  if (runState === 'interrupted') return 'Interrupted — the server stopped mid-run'
  if (runState === 'failed' || progress?.state === 'error') return 'Failed'
  if (progress?.state === 'running') {
    if (runState === 'loading_model') return 'Loading the speech model…'
    if (runState === 'finalising') return 'Finalising the transcript…'
    const { processedAudioMs, totalAudioMs, utterancesDone, utterancesTotal } = progress
    if (
      typeof processedAudioMs === 'number' &&
      typeof totalAudioMs === 'number' &&
      totalAudioMs > 0
    ) {
      return (
        `Transcribing · ${fmtAudioMs(processedAudioMs)} of ${fmtAudioMs(totalAudioMs)} audio ` +
        `(${utterancesDone} of ${utterancesTotal} tracks)`
      )
    }
    const pct = utterancesTotal ? Math.round((utterancesDone / utterancesTotal) * 100) : 0
    return `Transcribing ${pct}% (${utterancesDone}/${utterancesTotal})`
  }
  if (manifest.processing.sbvPath) return splitErrorLines(manifest.processing.errors).errors.length > 0 ? 'Not complete' : 'Processed'
  return NOT_STARTED
}

/**
 * Whether a row can show its transcript inline. True for a run in
 * progress (the transcript is filling in), a processed session (it is
 * final), and a session with audio on disk that never finished — the
 * partial transcript from before an interruption is still worth reading,
 * and the same view carries the speaker mapping.
 */
function canViewTranscript(
  manifest: SessionManifest,
  progress: TranscribeProgress | null | undefined
): boolean {
  if (progress?.state === 'running') return true
  if (manifest.processing.sbvPath) return true
  return audioFileCount(manifest) > 0 && !manifest.processing.transcribedAt
}

/** The audio files of a session made from loose files, to save again. */
function TrackDownloads({ manifest }: { manifest: SessionManifest }) {
  const files = manifest.participants.flatMap((p) => p.utterances.map((u) => ({ who: p.discordDisplayName, id: p.discordUserId, name: u.filename })))
  if (files.length === 0) return null
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground">Save the recording</summary>
      <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
        {files.map(({ who, id, name }) => (
          <li key={`${id}/${name}`}>
            <a className="break-all underline underline-offset-2" href={trackDownloadUrl(manifest.sessionId, id, name)} download={name}>
              {who}: {name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

export type SessionsListProps = {
  onSendToRefinement?: (sbv: string, played: Played) => void
}

export function SessionsList({ onSendToRefinement }: SessionsListProps) {
  const listensForLaughter = useLaughterOn()
  const [sessions, setSessions] = useState<SessionManifest[] | null>(null)
  const [progress, setProgress] = useState<ProgressMap>({})
  /** The one row whose transcript is open inline. One at a time: each
   *  open LiveTranscript polls the server every 2 s, and one long
   *  transcript already fills the screen. */
  const [openTranscriptId, setOpenTranscriptId] = useState<string | null>(null)

  async function refresh() {
    try {
      const list = await listSessions()
      setSessions(list)
      // Hydrate in-progress jobs. Skip sessions that are already Processed
      // (manifest.processing.transcribedAt is set) — those will always 404
      // because the server's in-memory job map only tracks active runs, and
      // each 404 lands in the browser console as a noisy fetch error.
      const candidates = list.filter((m) => !m.processing.transcribedAt)
      const progressEntries = await Promise.all(
        candidates.map(async (m) => [m.sessionId, await getTranscribeStatus(m.sessionId)] as const)
      )
      const next: ProgressMap = {}
      for (const [id, p] of progressEntries) next[id] = p ?? null
      setProgress(next)
    } catch (err) {
      toast.error(`Failed to load sessions: ${(err as Error).message}`)
    }
  }

  useEffect(() => {
    const reread = () => void refresh()
    reread()
    window.addEventListener(SESSIONS_CHANGED_EVENT, reread)
    return () => window.removeEventListener(SESSIONS_CHANGED_EVENT, reread)
  }, [])

  // Poll status for any running jobs.
  useEffect(() => {
    const running = Object.entries(progress).filter(([, p]) => p?.state === 'running')
    if (running.length === 0) return
    const timer = setInterval(async () => {
      const next: ProgressMap = { ...progress }
      let anyChanged = false
      for (const [id] of running) {
        const status = await getTranscribeStatus(id).catch(() => null)
        if (status && status !== next[id]) {
          next[id] = status
          anyChanged = true
          if (status.state === 'done' || status.state === 'error') {
            void refresh() // pick up updated manifest.processing
          }
        }
      }
      if (anyChanged) setProgress(next)
    }, 2000)
    return () => clearInterval(timer)
  }, [progress])

  // Which session's button is waiting on the server, so it says so and takes
  // no second press (a first hand-off measures the session's audio, which
  // can take a minute on a long session).
  const [busy, setBusy] = useState<Record<string, 'process' | 'send'>>({})
  async function whileBusy(id: string, what: 'process' | 'send', run: () => Promise<void>) {
    if (busy[id]) return
    setBusy((b) => ({ ...b, [id]: what }))
    try {
      await run()
    } finally {
      setBusy((b) => {
        const { [id]: _done, ...rest } = b
        return rest
      })
    }
  }

  async function onProcess(id: string) {
    await whileBusy(id, 'process', () => startProcess(id))
  }

  async function startProcess(id: string) {
    try {
      const job = await startTranscribe(id)
      setProgress((p) => ({ ...p, [id]: job }))
      toast.info('Transcription started.')
    } catch (err) {
      toast.error(`Process failed: ${(err as Error).message}`)
    }
  }

  async function onDelete(id: string) {
    if (!confirm('Delete this recording with its audio, original upload and transcript? This cannot be undone. Copies of the transcript stay with any chronicle made from it, in the Output folder and in your backup, if you have them.')) return
    try {
      await deleteSession(id)
      await refresh()
      toast.success('Session deleted.')
    } catch (err) {
      toast.error(`Delete failed: ${(err as Error).message}`)
    }
  }

  async function onDeleteAudio({ sessionId: id, originals, processing }: SessionManifest) {
    const redo = splitErrorLines(processing.errors).errors.length > 0 ? ' The missing track can then no longer be tried again.' : ''
    const after = originals?.length
      ? `The original upload (${originals.map((o) => o.filename).join(', ')}) stays, and you can download it from this list. Any audio that was not in it can't be recovered unless you have your own copy.`
      : "The audio can't be recovered unless you have your own copy."
    if (!confirm(`Delete the audio tracks for this session? The transcript stays, so you can still make a chronicle from it.${redo} ${after}`)) return
    try {
      const { bytesFreed } = await deleteSessionAudio(id)
      await refresh()
      toast.success(`Audio deleted — freed ${formatBytes(bytesFreed)}.`)
    } catch (err) {
      toast.error(`Audio delete failed: ${(err as Error).message}`)
    }
  }

  async function onDeleteOriginals({ sessionId: id, hasTracks }: SessionManifest) {
    const after = hasTracks
      ? 'The audio tracks stay.'
      : 'The audio tracks are already deleted, so this is the last copy of this recording in Tomes.'
    if (!confirm(`Delete the original upload to free space? ${after} It can't be recovered unless you have your own copy.`)) return
    try {
      const { bytesFreed } = await deleteOriginals(id)
      await refresh()
      toast.success(`Original upload deleted. That freed ${formatBytes(bytesFreed)}.`)
    } catch (err) {
      toast.error(`Could not delete the original upload: ${(err as Error).message}`)
    }
  }

  async function onSendToRefinementClick(manifest: SessionManifest) {
    await whileBusy(manifest.sessionId, 'send', () => whileTranscriptComes(() => sendToRefinement(manifest)))
  }

  async function sendToRefinement(manifest: SessionManifest) {
    try {
      const sbv = await sbvForChronicle(manifest.sessionId)
      onSendToRefinement?.(sbv, playedWhen(manifest))
      toast.success('Transcript ready. Next, begin the chronicle.')
    } catch (err) {
      toast.error(`Hand-off failed: ${(err as Error).message}`)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <FileAudio className="h-5 w-5" />
            Uploaded sessions
          </CardTitle>
          <CardDescription>
            Recordings you have added. Press Process to turn one into a transcript,
            with each speaker named, then send it on to be chronicled.
          </CardDescription>
        </div>
        <Button variant="ghost" size="sm" onClick={refresh}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {sessions === null ? (
          <p className="text-sm text-muted-foreground">Loading sessions…</p>
        ) : sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No sessions yet — upload a Craig zip or per-speaker audio files{' '}
            {DESK ? 'on the Home page' : 'above'}, and the transcribed session will appear here.
          </p>
        ) : (
          <ul className="space-y-2">
            {sessions.map((manifest) => {
              const job = progress[manifest.sessionId]
              const jobErrors = splitErrorLines(job?.errors).errors
              const label = processingLabel(manifest, job)
              const processed = !!manifest.processing.sbvPath
              const viewable = canViewTranscript(manifest, job)
              // Nothing has been turned into text yet: the view holds only the names.
              const viewName = label === NOT_STARTED ? 'speakers' : 'transcript'
              // A finished run with tracks that failed can be run again.
              const failedLines = processed ? splitErrorLines(manifest.processing.errors).errors : []
              const hasFailed = failedLines.length > 0
              const missing = missingTracks(
                peopleWithFailedTracks(failedLines, manifest.participants).map((p) => p.discordDisplayName ?? p.discordUserId),
                failedLines.length,
              )
              const transcriptOpen = openTranscriptId === manifest.sessionId
              return (
                <li
                  key={manifest.sessionId}
                  className="space-y-2 rounded-md border border-border p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="text-sm">
                      <div className="font-medium">
                        {manifest.voiceChannelName || 'voice channel'}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {manifest.startedAt ? new Date(manifest.startedAt).toLocaleString() : 'Date unknown'} ·{' '}
                        {manifest.participants.length} participant
                        {manifest.participants.length === 1 ? '' : 's'} ·{' '}
                        {audioFileCount(manifest)} audio file
                        {audioFileCount(manifest) === 1 ? '' : 's'} · {fmtDuration(manifest)}
                      </div>
                      <div className="mt-1 text-xs">
                        <span className="rounded bg-muted px-2 py-0.5">{label}</span>
                        {jobErrors.length ? (
                          <span className="ml-2 text-destructive">
                            {jobErrors.length} error
                            {jobErrors.length === 1 ? '' : 's'}
                          </span>
                        ) : null}
                      </div>
                      {hasFailed && job?.state !== 'running' && (
                        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                          {missing} missing from this transcript.{' '}
                          {manifest.hasTracks
                            ? 'Try again does only what is missing.'
                            : 'Its audio is deleted, so it can no longer be tried again.'}{' '}
                          To go on without, press View transcript.
                        </p>
                      )}
                      {manifest.originals?.length ? (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <span className="text-muted-foreground">Original upload:</span>
                          {manifest.originals.map((o) => (
                            <a
                              key={o.filename}
                              className="break-all underline underline-offset-2"
                              href={originalDownloadUrl(manifest.sessionId, o.filename)}
                              download={o.filename}
                              title="Download the original upload"
                            >
                              {o.filename} ({formatBytes(o.bytes)})
                            </a>
                          ))}
                          <button
                            type="button"
                            className="text-muted-foreground underline underline-offset-2"
                            onClick={() => onDeleteOriginals(manifest)}
                          >
                            Delete original
                          </button>
                        </div>
                      ) : (
                        manifest.hasTracks && <TrackDownloads manifest={manifest} />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {viewable && (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-expanded={transcriptOpen}
                          onClick={() =>
                            setOpenTranscriptId(transcriptOpen ? null : manifest.sessionId)
                          }
                        >
                          {transcriptOpen ? (
                            <ChevronUp className="mr-2 h-4 w-4" />
                          ) : (
                            <ChevronDown className="mr-2 h-4 w-4" />
                          )}
                          {transcriptOpen ? 'Hide' : 'View'} {viewName}
                        </Button>
                      )}
                      {(!processed || (hasFailed && manifest.hasTracks)) && (
                        <Button
                          size="sm"
                          onClick={() => onProcess(manifest.sessionId)}
                          disabled={job?.state === 'running' || busy[manifest.sessionId] === 'process'}
                        >
                          <Play className="mr-2 h-4 w-4" />
                          {job?.state === 'running' || busy[manifest.sessionId] === 'process' ? 'Running…' : hasFailed ? 'Try again' : 'Process'}
                        </Button>
                      )}
                      {processed && (
                        <a
                          href={sbvDownloadUrl(manifest.sessionId)}
                          download={`session-${manifest.sessionId.slice(0, 8)}.sbv`}
                        >
                          <Button variant="outline" size="sm">
                            <Download className="mr-2 h-4 w-4" />
                            Download SBV
                          </Button>
                        </a>
                      )}
                      {processed && !hasFailed && onSendToRefinement && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => onSendToRefinementClick(manifest)}
                          disabled={busy[manifest.sessionId] === 'send'}
                        >
                          <SendToBack className="mr-2 h-4 w-4" />
                          {busy[manifest.sessionId] === 'send' ? 'Preparing the transcript…' : 'Use this transcript'}
                        </Button>
                      )}
                      {processed && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onDeleteAudio(manifest)}
                          aria-label="Delete audio (keep transcript)"
                          title="Delete audio (keep transcript)"
                        >
                          <Eraser className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onDelete(manifest.sessionId)}
                        aria-label="Delete session"
                        title="Delete entire session"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  {listensForLaughter && processed && !hasFailed && !transcriptOpen && onSendToRefinement && (
                    <StillListening sessionId={manifest.sessionId} keepAsking={busy[manifest.sessionId] === 'send'} />
                  )}
                  {/* The same view the Upload panel shows while Whisper
                      runs, reached from the list so a session outlives
                      the panel that created it: a reload, a restart, or
                      simply a job started from this row. */}
                  {transcriptOpen && (
                    <div className="border-t border-border pt-3">
                      <LiveTranscript
                        sessionId={manifest.sessionId}
                        onPhaseChange={() => void refresh()}
                        onSendToRefinement={(sbv) =>
                          onSendToRefinement?.(sbv, playedWhen(manifest))
                        }
                      />
                      {processed && <SessionLaughs manifest={manifest} />}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
