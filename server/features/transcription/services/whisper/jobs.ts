// Transcription's entries in the "what's running" list: the runs under way,
// and the ones a restart cut off that can be carried on. Counts only, never a
// session's name, words or errors.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { TranscriptionJob } from '../../../../../shared/contracts/jobs.js'
import { deriveRunState, listSessions, sessionDir } from '../sessions/sessionManifest.js'
import { getLiveSessionState, isLiveSessionRunning } from './liveQueue.js'

const iso = (ms: number): string => new Date(ms).toISOString()

export async function transcriptionJobs(): Promise<TranscriptionJob[]> {
  const jobs: TranscriptionJob[] = []
  for (const manifest of await listSessions()) {
    const id = manifest.sessionId
    const live = getLiveSessionState(id)
    if (live && isLiveSessionRunning(id)) {
      jobs.push({
        id,
        kind: 'transcribe',
        state: 'running',
        phase: live.runState,
        done: live.utterancesDone,
        total: live.utterancesTotal,
        startedAt: iso(live.startedAt),
        updatedAt: iso(live.lastActivityAt ?? live.startedAt),
      })
      continue
    }
    const progress = manifest.processing.progress
    if (live || !progress || deriveRunState(manifest) !== 'interrupted') continue
    // With the audio deleted there is nothing left to carry on with.
    const audio = await fs.stat(path.join(sessionDir(id), 'audio')).catch(() => null)
    if (!audio) continue
    jobs.push({
      id,
      kind: 'transcribe',
      state: 'interrupted',
      phase: '',
      done: progress.utterancesDone,
      total: progress.utterancesTotal,
      startedAt: progress.startedAt === null ? null : iso(progress.startedAt),
      updatedAt: iso(progress.lastActivityAt ?? progress.startedAt ?? 0),
    })
  }
  return jobs
}
