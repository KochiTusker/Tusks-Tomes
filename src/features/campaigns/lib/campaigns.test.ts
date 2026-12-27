import { afterEach, expect, it, vi } from 'vitest'
import { readBeingWritten } from './campaigns'

afterEach(() => vi.unstubAllGlobals())

it('counts the chronicles still under way for that campaign, and nothing finished, stopped or being transcribed', async () => {
  const job = (campaign: string, sessionNumber: number, state: string, kind = 'chronicle') => ({ kind, campaign, sessionNumber, state })
  vi.stubGlobal('fetch', async () =>
    Response.json({
      jobs: [
        job('Campaign-Alpha', 7, 'running'), job('campaign-alpha ', 8, 'queued'), job('Campaign-Alpha', 99, 'stopped'),
        job('Campaign-Alpha', 98, 'done'), job('Campaign-Beta', 50, 'running'), { kind: 'transcribe', state: 'running' },
      ],
    }),
  )
  const last = await readBeingWritten()
  expect(last('Campaign-Alpha')).toBe(8)
  expect(last('Campaign-Gamma')).toBe(0)
})
