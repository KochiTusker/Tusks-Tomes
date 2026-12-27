// "Run prep steps side by side" (pipeline goal G6), put in force by
// fetchRunSettings (runSettings.ts) like the other Pipeline tuning switches.
//
// On, the prep phases (grounding, audit, extras, condense) send up to
// PREP_PARALLEL_LIMIT chunks to a cloud model at once. The chronicle is never
// run this way: each of its chunks reads the one before.
//
// The pool keeps three promises, whatever the timing:
//   1. A phase sees its chunks finish in order. Each chunk's results are held
//      until every earlier chunk has handed over its own, so a checkpoint, a
//      progress bar or an accumulated text never has a gap or a jump.
//   2. A rate limit means one at a time. The first sign of one (the
//      provider waiting to retry, a quota warning, or a chunk failing with a
//      429) drops the pool to one chunk at a time for the rest of the phase,
//      and a chunk that failed with a 429 is sent again then, once, so
//      nothing is lost.
//   3. Any other failure stops the phase as it would have stopped one chunk
//      at a time: the chunks before the failing one are handed over, the
//      ones after it are called off, and the error is thrown.
//
// Pure TypeScript with no browser dependency, so it moves to the server
// unchanged with the rest of the run (server-side runs).

/** Chunks in flight at once. Three keeps a paid key's per-minute limits
 *  comfortable and a PC running several Claude Code processes light. */
export const PREP_PARALLEL_LIMIT = 3

/** Where a chunk hands over its results. In order, these go straight to the
 *  phase; side by side, they are held until the chunk's turn. */
export interface ChunkSink {
  done: (index: number, text: string) => Promise<void> | void
  /** Anything else the chunk reports (a refusal record, a fallback notice):
   *  run now in order, or held with the chunk's results, so a chunk that is
   *  called off leaves nothing behind. */
  defer: (report: () => void) => void
}

/** A rate limit the pool can wait out by going one at a time. A daily quota
 *  or a subscription's usage window is not one: it pauses the run instead. */
export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { status?: number; isDailyQuotaExhaustion?: boolean; message?: unknown; cause?: unknown }
  if (e.isDailyQuotaExhaustion) return false
  if (e.status === 429) return true
  const message = typeof e.message === 'string' ? e.message : ''
  if (/\b429\b|rate[ -]?limit|too many requests|resource[_ ]exhausted/i.test(message)) return true
  return e.cause !== undefined && e.cause !== err ? isRateLimitError(e.cause) : false
}

export interface PrepPool {
  /** Drop to one chunk at a time for the rest of the phase. */
  slowDown: (reason: string) => void
  /** Settles when every chunk is handed over, or with the first failure. */
  run: () => Promise<void>
}

export function createPrepPool(opts: {
  from: number
  total: number
  limit: number
  sink: ChunkSink
  /** Runs one chunk. It must hand its results to the sink it is given and
   *  stop when the signal it is given aborts. */
  runChunk: (index: number, sink: ChunkSink, signal: AbortSignal) => Promise<void>
  signal?: AbortSignal
  /** Told once, the first time the pool drops to one at a time. */
  onSlowDown?: (reason: string) => void
}): PrepPool {
  let limit = Math.max(1, opts.limit)
  const slowDown = (reason: string): void => {
    if (limit === 1) return
    limit = 1
    opts.onSlowDown?.(reason)
  }

  const run = (): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      type Op = () => Promise<void> | void
      const held = new Map<number, Op[]>()
      const retried = new Set<number>()
      const controllers = new Map<number, AbortController>()
      const pending: number[] = []
      for (let i = opts.from; i < opts.total; i++) pending.push(i)
      let active = 0
      let nextToHand = opts.from
      let handing = false
      let failure: { index: number; err: unknown } | null = null
      let settled = false

      const fail = (index: number, err: unknown): void => {
        if (failure && failure.index <= index) return
        failure = { index, err }
        // Chunks after the failing one would be thrown away: stop them.
        for (const [i, c] of controllers) if (i > index) c.abort()
      }

      const finish = (err?: unknown): void => {
        if (settled) return
        settled = true
        for (const c of controllers.values()) c.abort()
        if (err !== undefined) reject(err)
        else resolve()
      }

      // Hand over every finished chunk whose turn has come, one after another.
      const handOver = async (): Promise<void> => {
        if (handing) return
        handing = true
        try {
          while (held.has(nextToHand) && !(failure && nextToHand >= failure.index)) {
            const ops = held.get(nextToHand)!
            held.delete(nextToHand)
            for (const op of ops) await op()
            nextToHand++
          }
        } catch (err) {
          // A phase's own handler threw: the same as that chunk failing.
          fail(nextToHand, err)
        } finally {
          handing = false
        }
        step()
      }

      // Start what may start, then finish once nothing is left to wait for.
      const step = (): void => {
        if (settled || handing) return
        pending.sort((a, b) => a - b)
        while (active < limit && pending.length > 0) {
          // After a failure only the chunks before it are still worth having.
          if (failure && pending[0] >= failure.index) break
          if (opts.signal?.aborted) {
            fail(pending[0], new DOMException('Aborted', 'AbortError'))
            break
          }
          start(pending.shift()!)
        }
        if (active > 0) return
        if (failure) {
          if (pending.length === 0 || pending[0] >= failure.index) finish(failure.err)
          return
        }
        if (nextToHand >= opts.total) finish()
      }

      const start = (index: number): void => {
        active++
        const controller = new AbortController()
        const onAbort = (): void => controller.abort()
        opts.signal?.addEventListener('abort', onAbort, { once: true })
        controllers.set(index, controller)
        const ops: Op[] = []
        const chunkSink: ChunkSink = {
          done: (i, text) => { ops.push(() => opts.sink.done(i, text)) },
          defer: (report) => { ops.push(report) },
        }
        opts
          .runChunk(index, chunkSink, controller.signal)
          .then(
            () => {
              held.set(index, ops)
            },
            (err: unknown) => {
              if (failure && index > failure.index) return // called off: not this chunk's fault
              if (isRateLimitError(err) && !retried.has(index) && !opts.signal?.aborted) {
                // Wait the limit out one at a time, then ask for this chunk again.
                retried.add(index)
                slowDown('rate_limit')
                pending.push(index)
                return
              }
              fail(index, err)
            },
          )
          .finally(() => {
            active--
            controllers.delete(index)
            opts.signal?.removeEventListener('abort', onAbort)
            void handOver()
          })
      }

      step()
    })

  return { slowDown, run }
}
