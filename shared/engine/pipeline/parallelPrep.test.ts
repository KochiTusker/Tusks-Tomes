// The side-by-side pool's three promises (parallelPrep.ts): chunks are handed
// over in order whatever order they finish in, a rate limit drops the pool to
// one at a time and sends the turned-away chunk again, and any other failure
// stops the phase where one-at-a-time would have stopped it.

import { describe, expect, it } from 'vitest'
import { createPrepPool, isRateLimitError, type ChunkSink } from './parallelPrep.js'

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))

function rateLimited(): Error {
  return Object.assign(new Error('429 Too Many Requests'), { status: 429 })
}

/** A pool over `total` chunks whose chunk i takes `ms(i)` and may throw. */
function harness(opts: {
  total: number
  limit?: number
  from?: number
  ms?: (i: number, attempt: number) => number
  fail?: (i: number, attempt: number) => Error | null
  signal?: AbortSignal
}) {
  const handed: string[] = []
  const started: number[] = []
  const aborted: number[] = []
  const slowed: string[] = []
  const attempts = new Map<number, number>()
  let inFlight = 0
  let maxInFlight = 0
  const sink: ChunkSink = {
    done: (i, text) => { handed.push(`${i}:${text}`) },
    defer: (report) => report(),
  }
  const pool = createPrepPool({
    from: opts.from ?? 0,
    total: opts.total,
    limit: opts.limit ?? 3,
    sink,
    signal: opts.signal,
    onSlowDown: (r) => slowed.push(r),
    runChunk: async (i, out, signal) => {
      const attempt = (attempts.get(i) ?? 0) + 1
      attempts.set(i, attempt)
      started.push(i)
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await tick(opts.ms?.(i, attempt) ?? 5)
        if (signal.aborted) {
          aborted.push(i)
          throw new DOMException('Aborted', 'AbortError')
        }
        const err = opts.fail?.(i, attempt)
        if (err) throw err
        out.done(i, `c${i}`)
      } finally {
        inFlight--
      }
    },
  })
  return { pool, handed, started, aborted, slowed, attempts, maxInFlight: () => maxInFlight }
}

describe('side-by-side prep pool', () => {
  it('hands chunks over in order however they finish, never more than the limit at once', async () => {
    // Later chunks finish first.
    const h = harness({ total: 6, limit: 3, ms: (i) => 60 - i * 10 })
    await h.pool.run()
    expect(h.handed).toEqual(['0:c0', '1:c1', '2:c2', '3:c3', '4:c4', '5:c5'])
    expect(h.maxInFlight()).toBe(3)
    expect(h.slowed).toEqual([])
  })

  it('starts from a resumed chunk and holds an early result for its turn', async () => {
    const handed: string[] = []
    const pool = createPrepPool({
      from: 2,
      total: 5,
      limit: 3,
      sink: { done: (i, t) => { handed.push(`${i}:${t}`) }, defer: (r) => r() },
      runChunk: async (i, out) => {
        await tick(i === 3 ? 1 : 20)
        out.done(i, `c${i}`)
      },
    })
    await pool.run()
    expect(handed).toEqual(['2:c2', '3:c3', '4:c4'])
  })

  it('a 429 drops to one at a time and sends that chunk again: nothing lost, nothing twice', async () => {
    const h = harness({
      total: 6,
      limit: 3,
      ms: (i, attempt) => (i === 1 && attempt === 1 ? 2 : 5),
      fail: (i, attempt) => (i === 1 && attempt === 1 ? rateLimited() : null),
    })
    await h.pool.run()
    expect(h.handed).toEqual(['0:c0', '1:c1', '2:c2', '3:c3', '4:c4', '5:c5'])
    expect(h.slowed).toEqual(['rate_limit'])
    expect(h.attempts.get(1)).toBe(2)
    // Chunks 0-2 were in flight; after the 429 the other two finish, then
    // one at a time, with chunk 1's second try first.
    expect(h.started).toEqual([0, 1, 2, 1, 3, 4, 5])
    expect(h.maxInFlight()).toBe(3)
  })

  it('a provider waiting to retry slows the pool too: after it, one chunk at a time', async () => {
    let slowDown: (r: string) => void = () => {}
    let inFlight = 0
    let mostAfter = 0
    let slowed = false
    const pool = createPrepPool({
      from: 0,
      total: 8,
      limit: 3,
      sink: { done: () => {}, defer: (r) => r() },
      onSlowDown: () => { slowed = true },
      runChunk: async (i, out) => {
        inFlight++
        // Chunks started after the slowdown (the first three were already sent).
        if (slowed && i >= 3) mostAfter = Math.max(mostAfter, inFlight)
        if (i === 0) slowDown('retry')
        await tick(i === 0 ? 30 : 10)
        inFlight--
        out.done(i, '')
      },
    })
    slowDown = pool.slowDown
    await pool.run()
    expect(slowed).toBe(true)
    expect(mostAfter).toBe(1)
  })

  it('a chunk turned away twice fails the phase', async () => {
    const h = harness({ total: 4, limit: 2, fail: (i) => (i === 1 ? rateLimited() : null) })
    await expect(h.pool.run()).rejects.toThrow('429')
    expect(h.handed).toEqual(['0:c0'])
  })

  it('any other failure hands over the chunks before it, calls off the ones after, and throws', async () => {
    const h = harness({
      total: 6,
      limit: 3,
      ms: (i) => (i === 1 ? 5 : 40),
      fail: (i) => (i === 1 ? new Error('boom') : null),
    })
    await expect(h.pool.run()).rejects.toThrow('boom')
    expect(h.handed).toEqual(['0:c0'])
    expect(h.aborted).toContain(2)
    expect(h.started).not.toContain(3)
  })

  it('reports from a chunk that is called off are never made', async () => {
    const reports: number[] = []
    const pool = createPrepPool({
      from: 0,
      total: 3,
      limit: 3,
      sink: { done: () => {}, defer: (r) => r() },
      runChunk: async (i, out, signal) => {
        out.defer(() => reports.push(i))
        await tick(i === 1 ? 5 : 30)
        if (i === 1) throw new Error('boom')
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        out.done(i, '')
      },
    })
    await expect(pool.run()).rejects.toThrow('boom')
    expect(reports).toEqual([0])
  })

  it('a daily quota is not a rate limit: the run pauses instead of retrying', async () => {
    const quota = Object.assign(new Error('Claude Code usage limit reached 429'), { isDailyQuotaExhaustion: true })
    expect(isRateLimitError(quota)).toBe(false)
    const h = harness({ total: 3, limit: 3, fail: (i) => (i === 2 ? quota : null) })
    await expect(h.pool.run()).rejects.toBe(quota)
    expect(h.handed).toEqual(['0:c0', '1:c1'])
    expect(h.attempts.get(2)).toBe(1)
  })

  it('stopping the run aborts every chunk in flight', async () => {
    const ac = new AbortController()
    const h = harness({ total: 6, limit: 3, ms: () => 30, signal: ac.signal })
    const running = h.pool.run()
    setTimeout(() => ac.abort(), 5)
    await expect(running).rejects.toThrow(/Abort/)
    expect(h.handed).toEqual([])
  })

  it('a phase handler that throws stops the phase like a failed chunk', async () => {
    const pool = createPrepPool({
      from: 0,
      total: 4,
      limit: 2,
      sink: { done: (i) => { if (i === 1) throw new Error('handler') }, defer: (r) => r() },
      runChunk: async (i, out) => { await tick(5); out.done(i, '') },
    })
    await expect(pool.run()).rejects.toThrow('handler')
  })

  it('recognises a rate limit by status, message or cause', () => {
    expect(isRateLimitError(rateLimited())).toBe(true)
    expect(isRateLimitError(new Error('RESOURCE_EXHAUSTED: try later'))).toBe(true)
    expect(isRateLimitError(Object.assign(new Error('wrapped'), { cause: rateLimited() }))).toBe(true)
    expect(isRateLimitError(new Error('500 internal'))).toBe(false)
    expect(isRateLimitError(null)).toBe(false)
  })
})
