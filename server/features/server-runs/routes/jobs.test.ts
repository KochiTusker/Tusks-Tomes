// The list says everything the server is doing by itself; steering one is for
// chronicle runs only.
import express from 'express'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vitest'
import type { TranscriptionJob } from '../../../../shared/contracts/jobs.js'
import { RunRefused, type ServerRuns } from '../services/serverRuns.js'
import { jobsRouter } from './jobs.js'

const chronicle = { id: 'job-alpha', kind: 'chronicle', state: 'running' }

async function withJobs(transcriptions: () => Promise<TranscriptionJob[]>, check: (base: string) => Promise<void>) {
  const runs = {
    list: async () => [chronicle],
    resume: async () => { throw new RunRefused(404, 'No such run.') },
  } as unknown as ServerRuns
  const server = express().use('/api/jobs', jobsRouter(runs, transcriptions)).listen(0, '127.0.0.1')
  try {
    await new Promise((r) => server.once('listening', r))
    await check(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/jobs`)
  } finally {
    server.close()
  }
}

it('lists transcriptions after the chronicle runs, and does not steer them', async () => {
  const transcription: TranscriptionJob = {
    id: 'session-beta', kind: 'transcribe', state: 'interrupted', phase: '',
    done: 2, total: 5, startedAt: null, updatedAt: '2026-01-01T00:00:00.000Z',
  }
  await withJobs(async () => [transcription], async (base) => {
    expect(await (await fetch(base)).json()).toEqual({ jobs: [chronicle, transcription] })
    expect((await fetch(`${base}/session-beta/resume`, { method: 'POST' })).status).toBe(404)
  })
})

it('still lists the chronicle runs when the recordings cannot be read', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  await withJobs(async () => { throw new Error('damaged manifest') }, async (base) => {
    expect(await (await fetch(base)).json()).toEqual({ jobs: [chronicle] })
  })
  expect(log).toHaveBeenCalled()
  log.mockRestore()
})
