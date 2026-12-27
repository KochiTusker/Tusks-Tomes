import { afterEach, expect, it, vi } from 'vitest'
import { chronicleRunning } from './useRunLock'

const server = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })))
const job = (over: object) => ({ jobs: [{ kind: 'chronicle', state: 'running', held: false, ...over }] })

afterEach(() => vi.unstubAllGlobals())

it('knows when the server is writing a chronicle, which no tab holds a lock for', async () => {
  server(200, job({}))
  expect(await chronicleRunning()).toBe(true)
  server(200, job({ state: 'queued' }))
  expect(await chronicleRunning()).toBe(true)
})

it('takes a run that waits for somebody, a transcription or another device as none', async () => {
  for (const over of [{ state: 'waiting-for-answers' }, { state: 'done' }, { state: 'queued', held: true }, { kind: 'transcribe' }]) {
    server(200, job(over))
    expect(await chronicleRunning(), JSON.stringify(over)).toBe(false)
  }
  server(403, { error: 'no' })
  expect(await chronicleRunning()).toBe(false)
})
