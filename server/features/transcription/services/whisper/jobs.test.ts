// The "what's running" entries for transcription, read after a restart.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initManifest, manifestPath, sessionDir, type LiveRunState } from '../sessions/sessionManifest.js'
import { transcriptionJobs } from './jobs.js'

let dir: string
let prior: string | undefined

beforeAll(async () => {
  prior = process.env.TUSKS_SESSIONS_DIR
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-jobs-'))
  process.env.TUSKS_SESSIONS_DIR = dir
})
afterAll(async () => {
  if (prior === undefined) delete process.env.TUSKS_SESSIONS_DIR
  else process.env.TUSKS_SESSIONS_DIR = prior
  await fs.rm(dir, { recursive: true, force: true })
})

/** A session as a server that stopped in `runState` left it. */
async function seed(sessionId: string, runState: LiveRunState, { audio = true } = {}): Promise<void> {
  const manifest = await initManifest({
    sessionId,
    guildId: '',
    voiceChannelId: '',
    voiceChannelName: 'Session',
    startedAt: new Date().toISOString(),
  })
  manifest.participants = [
    { discordUserId: 'pc-alpha', utterances: [{ utteranceId: 'u1', startedAtMs: 0, endedAtMs: 1000, durationMs: 1000, filename: 'u1.wav' }] },
  ]
  manifest.processing.progress = {
    runState,
    startedAt: 1000,
    lastActivityAt: 2000,
    totalAudioMs: 1000,
    processedAudioMs: 0,
    utterancesTotal: 3,
    utterancesDone: 1,
    engine: null,
    throughput: null,
    devices: {},
    failure: null,
  }
  await fs.writeFile(manifestPath(sessionId), JSON.stringify(manifest))
  if (audio) await fs.mkdir(path.join(sessionDir(sessionId), 'audio'), { recursive: true })
}

describe('transcriptionJobs', () => {
  it('lists the runs a restart cut off, with counts and no session text', async () => {
    await seed('cut-off', 'transcribing')
    await seed('finished', 'done')
    await seed('failed', 'failed')
    await seed('audio-deleted', 'transcribing', { audio: false })

    expect(await transcriptionJobs()).toEqual([
      {
        id: 'cut-off',
        kind: 'transcribe',
        state: 'interrupted',
        phase: '',
        done: 1,
        total: 3,
        startedAt: new Date(1000).toISOString(),
        updatedAt: new Date(2000).toISOString(),
      },
    ])
  })
})
