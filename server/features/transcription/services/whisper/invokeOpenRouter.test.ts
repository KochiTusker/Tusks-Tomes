import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { explainStatus, isRetryable, PIECE_ROUTING, PRIVACY_FLOOR, transcribePieceWithOpenRouter } from './invokeOpenRouter.js'

let dir: string
let file: string

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openrouter-test-'))
  file = path.join(dir, 'piece.wav')
  await fs.writeFile(file, Buffer.alloc(100))
})
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

const ok = (body: object) => new Response(JSON.stringify(body), { status: 200 })
const fail = (status: number, body = '{"error":{"message":"busy"}}', headers: Record<string, string> = {}) =>
  new Response(body, { status, headers })

describe('transcribePieceWithOpenRouter', () => {
  it('asks for word timestamps under the zero-data-retention floor, and reads the cost', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      ok({ language: 'en', text: 'hi', segments: [{ start: 0, end: 1, text: 'hi' }], words: [{ word: 'hi', start: 0.1, end: 0.4 }], usage: { cost: 0.0003 } }),
    )
    const out = await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', language: 'en', fetchImpl })
    expect(out.costUsd).toBe(0.0003)
    expect(out.segments[0].words[0]).toMatchObject({ startMs: 100, endMs: 400 })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions')
    const form = init!.body as FormData
    expect(form.get('model')).toBe('openai/whisper-large-v3')
    expect(form.get('response_format')).toBe('verbose_json')
    expect(form.getAll('timestamp_granularities[]')).toEqual(['word', 'segment'])
    // The privacy floor is always there; the cheapest provider under it is asked for.
    expect(JSON.parse(String(form.get('provider')))).toEqual({ zdr: true, data_collection: 'deny', sort: 'price' })
    expect(PIECE_ROUTING).toMatchObject(PRIVACY_FLOOR)
    expect(form.get('language')).toBe('en')
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer k')
  })

  it('leaves language out when it is auto', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ok({ text: '' }))
    await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', language: 'auto', fetchImpl })
    expect((fetchImpl.mock.calls[0][1]!.body as FormData).has('language')).toBe(false)
  })

  it('retries a rate limit, honouring Retry-After, then succeeds', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(fail(429, '{}', { 'retry-after': '0.05' }))
      .mockResolvedValueOnce(ok({ text: 'x', words: [{ word: 'x', start: 0, end: 0.2 }] }))
    const started = Date.now()
    await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(Date.now() - started).toBeGreaterThanOrEqual(45)
  })

  it('retries an answer that is not JSON instead of failing the track', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<html>gateway</html>', { status: 200 }))
      .mockResolvedValueOnce(ok({ error: { message: 'upstream failed' } }))
      .mockResolvedValueOnce(new Response('null', { status: 200 }))
      .mockResolvedValueOnce(ok({ text: 'x', words: [{ word: 'x', start: 0, end: 0.2 }] }))
    const out = await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl, backoffBaseMs: 2 })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(out.segments).toHaveLength(1)
  })

  it('fails at once, with a useful message, on a refused key', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fail(401))
    await expect(transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl })).rejects.toThrow(
      'OpenRouter refused the key',
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives up after five tries on a provider that keeps timing out', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => fail(504))
    await expect(
      transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl, backoffBaseMs: 2 }),
    ).rejects.toThrow(/gave up after 5 tries/)
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  })
})

describe('the in-flight budget', () => {
  const inFlight = () =>
    fail(402, '{"error":{"message":"in flight"},"limit_source":"openrouter_in_flight_budget"}', { 'retry-after': '60' })

  it('queues briefly instead of waiting the named minute, without spending tries', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    for (let i = 0; i < 7; i++) fetchImpl.mockResolvedValueOnce(inFlight())
    fetchImpl.mockResolvedValueOnce(ok({ text: 'x', words: [{ word: 'x', start: 0, end: 0.2 }] }))
    const started = Date.now()
    await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl, backoffBaseMs: 2 })
    // Seven waits is more than the five tries a failing provider gets.
    expect(fetchImpl).toHaveBeenCalledTimes(8)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it('still fails at once on a request too big for the budget', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      fail(402, '{"limit_source":"openrouter_in_flight_budget","code":"weight_exceeds_budget"}'),
    )
    await expect(
      transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'openai/whisper-large-v3', fetchImpl, backoffBaseMs: 2 }),
    ).rejects.toThrow(/out of credit/)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('isRetryable / explainStatus', () => {
  it('retries an in-flight budget wait but not a request too big for the budget', () => {
    expect(isRetryable(402, '{"limit_source":"openrouter_in_flight_budget"}')).toBe(true)
    expect(isRetryable(402, '{"limit_source":"openrouter_in_flight_budget","code":"weight_exceeds_budget"}')).toBe(false)
    expect(isRetryable(402, '{"error":"insufficient credits"}')).toBe(false)
    expect(isRetryable(400, '')).toBe(false)
  })

  it('names out-of-credit plainly', () => {
    expect(explainStatus(402, '{}')).toMatch(/out of credit/)
    expect(explainStatus(402, '{"limit_source":"openrouter_in_flight_budget"}')).toMatch(/until earlier ones finish/)
  })
})

describe('word timings are required', () => {
  it('refuses a model that never sends them, after three tries', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ok({ text: 'hello there' }))
    await expect(
      transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'vendor/plain-text', fetchImpl, backoffBaseMs: 1 }),
    ).rejects.toThrow(/without word timings/)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('asks again when one answer comes without them, and counts both charges', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(ok({ text: 'hello', usage: { cost: 0.001 } }))
      .mockResolvedValueOnce(ok({ text: 'hello', words: [{ word: 'hello', start: 0.1, end: 0.5 }], usage: { cost: 0.002 } }))
    const out = await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'm', fetchImpl, backoffBaseMs: 1 })
    expect(out.segments.map((s) => s.text)).toEqual(['hello'])
    expect(out.costUsd).toBeCloseTo(0.003)
  })

  it('then asks the fastest provider, under the same privacy floor, and tells of every charge', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => ok({ text: 'hello there', usage: { cost: 0.001 } }))
    const onCharge = vi.fn()
    await expect(
      transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'm', fetchImpl, backoffBaseMs: 1, onCharge }),
    ).rejects.toThrow()
    const routing = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String((init?.body as FormData).get('provider'))))
    expect(routing).toEqual([PIECE_ROUTING, { ...PRIVACY_FLOOR, sort: 'throughput' }, { ...PRIVACY_FLOOR, sort: 'throughput' }])
    expect(onCharge.mock.calls).toEqual([[0.001], [0.001], [0.001]])
  })

  it('places a line by its own start and end when no provider times its words', async () => {
    const segments = [{ start: 0.2, end: 0.9, text: 'I open the door slowly now.', no_speech_prob: 0.1, avg_logprob: -0.3 }]
    const fetchImpl = vi.fn<typeof fetch>(async () => ok({ text: segments[0].text, segments, words: [] }))
    const out = await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'm', fetchImpl, backoffBaseMs: 1 })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(out.segments).toEqual([{ startMs: 200, endMs: 900, text: segments[0].text, words: [], confidence: -0.3 }])
  })

  it('needs none for an answer whose only line is dropped as no speech', async () => {
    const segments = [{ start: 0, end: 1, text: 'Thank you.', no_speech_prob: 0.9, avg_logprob: -1.4 }]
    const fetchImpl = vi.fn<typeof fetch>(async () => ok({ text: 'Thank you.', segments, words: [] }))
    const out = await transcribePieceWithOpenRouter({ file, pieceMs: 1_000, key: 'k', model: 'm', fetchImpl, backoffBaseMs: 1 })
    expect(out.segments).toEqual([])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
