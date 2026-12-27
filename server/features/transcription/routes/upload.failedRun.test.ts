// What a multitrack run leaves behind: only a run that produced a transcript
// marks the session transcribed, so it still takes tracks after a failure.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { withRouter } from '../../../testing/httpFixture.js'
import { uploadRouter } from './upload.js'
import { initManifest, manifestPath, readManifest } from '../services/sessions/sessionManifest.js'
import { getLiveSessionState } from '../services/whisper/liveQueue.js'

const engine = vi.hoisted(() => ({ fails: true }))

vi.mock('../services/whisper/invoke.js', () => ({
  transcribeFile: async () => {
    if (engine.fails) throw new Error('no credit left')
    return {
      model: 'large-v3',
      device: 'cpu',
      elapsedMs: 10,
      segments: [{ startMs: 0, endMs: 900, text: 'hello there', words: [], confidence: null }],
    }
  },
  activeEngine: async () => 'openrouter',
  resetGpuWorker: async () => {},
  getEngineInfo: () => undefined,
  isCudaClassError: () => false,
  buildInitialPrompt: () => '',
}))
vi.mock('../services/reactions/loudness.js', () => ({ warmSessionLoudness: () => {} }))
vi.mock('../services/sessions/rawTranscriptExport.js', () => ({ exportRawTranscript: async () => {} }))

let dir: string | undefined
let prior: string | undefined

beforeAll(async () => {
  prior = process.env.TUSKS_SESSIONS_DIR
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-tomes-test-failed-run-'))
  process.env.TUSKS_SESSIONS_DIR = dir
})

afterAll(async () => {
  if (prior === undefined) delete process.env.TUSKS_SESSIONS_DIR
  else process.env.TUSKS_SESSIONS_DIR = prior
  if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
})

async function seed(sessionId: string): Promise<void> {
  const manifest = await initManifest({
    sessionId,
    guildId: '',
    voiceChannelId: '',
    voiceChannelName: 'Session',
    startedAt: new Date().toISOString(),
  })
  manifest.participants = [
    {
      discordUserId: 'pc-alpha',
      utterances: [{ utteranceId: 'u1', startedAtMs: 0, endedAtMs: 1000, durationMs: 1000, filename: 'u1.wav' }],
    },
  ]
  await fs.writeFile(manifestPath(sessionId), JSON.stringify(manifest))
}

/** Runs the transcription to its end, then offers one more (unreadable) track. */
async function transcribeThenAppend(sessionId: string): Promise<number> {
  return withRouter('/api/sessions', uploadRouter(), async (base) => {
    await fetch(`${base}/${sessionId}/transcribe-multitrack`, { method: 'POST' })
    // The route forgets the run once everything it writes is on disk.
    await vi.waitFor(async () => {
      expect((await readManifest(sessionId))?.processing.progress?.runState).toMatch(/done|failed/)
      expect(getLiveSessionState(sessionId)).toBeUndefined()
    })
    const form = new FormData()
    form.append('files', new Blob(['not audio']), 'late.wav')
    const res = await fetch(`${base}/${sessionId}/append-multitrack`, { method: 'POST', body: form })
    return res.status
  })
}

describe('POST /:id/transcribe-multitrack', () => {
  it('leaves a session that transcribed nothing open to more tracks', async () => {
    engine.fails = true
    await seed('all-failed')
    // 400 is the unreadable track: the upload got past "already transcribed".
    expect(await transcribeThenAppend('all-failed')).toBe(400)
    const after = await readManifest('all-failed')
    expect(after?.processing).toMatchObject({ transcribedAt: null, sbvPath: null })
    // Ended all the same, so the sessions list shows its length.
    expect(after?.endedAt).not.toBeNull()
  })

  it('marks a transcribed session finished and refuses more tracks', async () => {
    engine.fails = false
    await seed('worked')
    expect(await transcribeThenAppend('worked')).toBe(409)
    const after = await readManifest('worked')
    expect(after?.processing.sbvPath).toBe('session.sbv')
    expect(after?.endedAt).not.toBeNull()
  })
})
