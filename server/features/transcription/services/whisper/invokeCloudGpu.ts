// The cloud GPU engine: Tomes in the cloud hands a track's speech pieces to a
// GPU job (an L4, on Spot first) that runs this repository's own Whisper
// script in batch mode, then reads the answers back.
//
// Only cloud Tomes uses it: the cloud wrapper sets TUSKS_CLOUD_GPU=1 and
// TUSKS_GPU_BUCKET. A desktop or Docker install on someone's own computer
// never sees those variables, so it keeps its own NVIDIA card.
//
// The job contract, agreed with the cloud setup (the job side lives there):
//
//   gpu/<jobId>/in/piece-00000.wav …   the pieces, cut by Tomes
//   gpu/<jobId>/in/job.json            {version:1, model, computeType, language, pieces:[{file, ms}]}
//   gpu/<jobId>/request.json           {version:1, jobId, attempt}, written last: the start signal
//   gpu/<jobId>/out/piece-00000.json   one answer per piece, timed from the piece's start
//   gpu/<jobId>/out/status.json        {state: queued|running|retrying|done|failed, done, total, message}
//   gpu/<jobId>/cancel.json            {version:1, attempt}: stop the machine running that attempt
//
// What the job side promises: at most one machine per job id (a new attempt
// replaces the old one's machine, it never runs beside it); a cancel stops
// only the attempt it names; the batch script's exit 75 means "try again"
// and only exit 2 means "failed"; files named *.tmp-* in out/ are never
// copied; a lifecycle rule on gpu/ deletes whatever is left after a few days.
//
// The job id is derived from the track and the pieces, so a track tried again
// (Tomes restarted, the run retried) finds its own job. Every look at what is
// there is retried, and a lasting storage failure stops the run rather than
// guessing:
//   - finished before, answers readable: they are read, not paid for twice;
//   - a start signal there, not cancelled, not failed: Tomes waits on it
//     again rather than starting a second machine;
//   - anything else (failed, cancelled, never started, answers unreadable):
//     a new attempt starts, with the old status cleared first.
// Once the answers are read the job's files are deleted: the voices, then the
// start signal, then the status, and the answers only if both of those went,
// so a later try never finds a "done" with its answers gone, nor a start
// signal with no machine behind it. A new attempt clears the old start
// signal before anything else for the same reason. When the wait ends any other way the voices
// are deleted. The pieces are players' voices.
//
// A Spot machine can be taken away at any moment. To Tomes that is a pause
// ("retrying"), never a failure: the job is started again and carries on
// from the pieces already answered, and this side keeps waiting. The wait
// ends only when the job says "failed", the run is cancelled, a day passes
// with no new piece answered, or the bucket cannot be reached for 30 minutes.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { PieceFile } from '../audio/slice.js'
import type { PieceTranscript } from './pieces.js'
import type { Segment } from './invoke.js'

const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/

/** The bucket when this Tomes runs in the cloud with a GPU job, else null. */
export function cloudGpuBucket(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.TUSKS_CLOUD_GPU !== '1') return null
  const bucket = (env.TUSKS_GPU_BUCKET ?? '').trim()
  return BUCKET_NAME.test(bucket) ? bucket : null
}

export type JobState = 'queued' | 'running' | 'retrying' | 'done' | 'failed'
export type JobStatus = { state: JobState; done: number; total: number; message: string }

/** The storage the job reads and writes. */
export type JobStore = {
  put(name: string, body: Buffer | string, contentType: string): Promise<void>
  /** The object's text, or null when it does not exist (yet). */
  get(name: string): Promise<string | null>
  /** Remove one object; a missing one is not an error. */
  delete(name: string): Promise<void>
}

// ----- Cloud Storage over its JSON API, with the machine's own identity -----

const METADATA_TOKEN = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token'

/** An access token for the service account this Tomes runs as. Cloud Run
 *  hands one out on the metadata server; nothing is stored. */
export function metadataTokenSource(fetchImpl: typeof fetch = fetch): () => Promise<string> {
  let cached: { token: string; until: number } | undefined
  return async () => {
    if (cached && Date.now() < cached.until) return cached.token
    const res = await fetchImpl(METADATA_TOKEN, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`metadata server answered ${res.status}`)
    const body = (await res.json()) as { access_token?: string; expires_in?: number }
    if (!body.access_token) throw new Error('metadata server gave no token')
    cached = { token: body.access_token, until: Date.now() + Math.max(0, (body.expires_in ?? 300) - 60) * 1000 }
    return cached.token
  }
}

export function gcsJobStore(
  bucket: string,
  token: () => Promise<string>,
  fetchImpl: typeof fetch = fetch,
): JobStore {
  const b = encodeURIComponent(bucket)
  return {
    async put(name, body, contentType) {
      const res = await fetchImpl(
        `https://storage.googleapis.com/upload/storage/v1/b/${b}/o?uploadType=media&name=${encodeURIComponent(name)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': contentType },
          body: typeof body === 'string' ? body : new Uint8Array(body),
          signal: AbortSignal.timeout(120_000),
        },
      )
      if (!res.ok) throw new Error(`Cloud Storage refused ${name}: ${res.status}`)
    },
    async get(name) {
      const res = await fetchImpl(`https://storage.googleapis.com/storage/v1/b/${b}/o/${encodeURIComponent(name)}?alt=media`, {
        headers: { Authorization: `Bearer ${await token()}` },
        signal: AbortSignal.timeout(60_000),
      })
      if (res.status === 404) return null
      if (!res.ok) throw new Error(`Cloud Storage answered ${res.status} for ${name}`)
      return res.text()
    },
    async delete(name) {
      const res = await fetchImpl(`https://storage.googleapis.com/storage/v1/b/${b}/o/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${await token()}` },
        signal: AbortSignal.timeout(60_000),
      })
      if (!res.ok && res.status !== 404) throw new Error(`Cloud Storage refused to delete ${name}: ${res.status}`)
    },
  }
}

// ----- one track's job -----

export type CloudGpuJobOptions = {
  store: JobStore
  model: string
  computeType: string
  language?: string
  signal?: AbortSignal
  /** Called on every status read: the job's state, as a sign of life. */
  onPoll?: (status: JobStatus) => void
  /** What makes this job this track's: the audio file, its size and time
   *  and the engine settings. The pieces' spans are added here. */
  jobKey: string
  /** For tests. */
  pollMs?: { first: number; max: number }
  maxWaitMs?: number
  /** How long storage may stay unreachable before the wait gives up. */
  maxOutageMs?: number
}

/** A stable id for one track's job: the same track, pieces and settings
 *  always meet the same job. */
export function cloudGpuJobId(jobKey: string, pieces: PieceFile[]): string {
  const h = createHash('sha256')
  h.update(jobKey)
  for (const p of pieces) h.update(`|${p.startMs}-${p.endMs}`)
  return h.digest('hex').slice(0, 32)
}

const DAY_MS = 24 * 60 * 60_000

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    // An abort that landed while something else was in flight fires no
    // event any more: check before waiting, or the cancel is missed.
    if (signal?.aborted) return reject(new Error('Aborted'))
    const onAbort = () => {
      clearTimeout(t)
      reject(new Error('Aborted'))
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })

async function withRetries<T>(what: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let last: unknown
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (signal?.aborted) throw new Error('Aborted')
    try {
      return await task()
    } catch (err) {
      last = err
      if (attempt < 5) await sleep(500 * 2 ** (attempt - 1), signal)
    }
  }
  throw new Error(`${what}: ${(last as Error).message}`)
}

function parseStatus(text: string | null): JobStatus | null {
  if (!text) return null
  try {
    const s = JSON.parse(text) as Partial<JobStatus>
    const states: JobState[] = ['queued', 'running', 'retrying', 'done', 'failed']
    if (!s || !states.includes(s.state as JobState)) return null
    return { state: s.state as JobState, done: Number(s.done) || 0, total: Number(s.total) || 0, message: String(s.message ?? '') }
  } catch {
    return null
  }
}

/** Run a track's pieces on the GPU job. Answers come back in piece order,
 *  each timed from its own piece's start, exactly like a local answer. */
export async function runPiecesOnCloudGpu(
  pieces: PieceFile[],
  onDone: (index: number) => void,
  opts: CloudGpuJobOptions,
): Promise<PieceTranscript[]> {
  const { store, signal } = opts
  const jobId = cloudGpuJobId(opts.jobKey, pieces)
  const root = `gpu/${jobId}`
  const names = pieces.map((p) => path.basename(p.file))
  const statusPath = `${root}/out/status.json`
  const answerPath = (name: string) => `${root}/out/${name.replace(/\.[^.]+$/, '')}.json`
  const inputs = [...names.map((n) => `${root}/in/${n}`), `${root}/in/job.json`]
  const dropInputs = () => Promise.all(inputs.map((n) => store.delete(n).catch(() => undefined)))
  const readJson = async (name: string) => {
    const text = await withRetries(`read ${name}`, () => store.get(name), signal)
    try {
      return text === null ? null : (JSON.parse(text) as Record<string, unknown>)
    } catch {
      return null
    }
  }

  // The same track tried before (see the header). Every probe read is
  // retried and a lasting failure throws: guessing "nothing there" would
  // pay for a live or finished job twice, or wait a day on a stopped one.
  const earlier = parseStatus(await withRetries(`read ${statusPath}`, () => store.get(statusPath), signal))
  const request = await readJson(`${root}/request.json`)
  const cancelled = await readJson(`${root}/cancel.json`)
  const cancelledBefore = !!request && !!cancelled && cancelled.attempt === request.attempt
  const finishedBefore = earlier?.state === 'done'
  const liveBefore = !finishedBefore && !!request && !cancelledBefore && earlier?.state !== 'failed'
  let attempt = liveBefore ? String(request!.attempt ?? '') : ''

  // Told to stop: the cancel names this attempt, so a later attempt never
  // has to clear it and a stale one can never stop a new run. It is tried
  // even after an abort; then the start signal and the voices go.
  const cancel = async () => {
    if (attempt) {
      await withRetries('cancel the job', () =>
        store.put(`${root}/cancel.json`, JSON.stringify({ version: 1, attempt }), 'application/json'),
      ).catch(() => undefined)
    }
    await store.delete(`${root}/request.json`).catch(() => undefined)
    await dropInputs()
  }

  const startAfresh = async () => {
    try {
      // The old start signal goes first: should this start be cut short, the
      // bucket must not hold a request with no machine behind it, which the
      // next try would wait a day on.
      if (request) await withRetries('clear the earlier start', () => store.delete(`${root}/request.json`), signal)
      // Unreadable answers would be skipped as "already done" by the job.
      // They go before the status, so a cut here still leaves "done" for
      // the next try to find and clear.
      if (finishedBefore) {
        for (const name of names) await withRetries('clear an earlier answer', () => store.delete(answerPath(name)), signal)
      }
      // An old failed (or done-but-unreadable) status would end the new run
      // at its first poll.
      if (earlier) await withRetries('clear the earlier status', () => store.delete(statusPath), signal)
      // Pieces first, the job description next, the start signal last: the
      // job never sees a request whose inputs are still arriving.
      for (const [i, p] of pieces.entries()) {
        const body = await fs.readFile(p.file)
        await withRetries(`upload ${names[i]}`, () => store.put(inputs[i], body, 'audio/wav'), signal)
      }
      const job = {
        version: 1,
        model: opts.model,
        computeType: opts.computeType,
        language: opts.language && opts.language !== 'auto' ? opts.language : 'en',
        pieces: pieces.map((p, i) => ({ file: names[i], ms: p.endMs - p.startMs })),
      }
      await withRetries('upload job.json', () => store.put(`${root}/in/job.json`, JSON.stringify(job), 'application/json'), signal)
    } catch (err) {
      await dropInputs()
      throw err
    }
    attempt = randomUUID()
    try {
      await withRetries(
        'start the job',
        () => store.put(`${root}/request.json`, JSON.stringify({ version: 1, jobId, attempt }), 'application/json'),
        signal,
      )
    } catch (err) {
      // The start signal may have landed before the failure or the cancel.
      await cancel()
      throw err
    }
  }

  const waitForJob = async () => {
    const poll = opts.pollMs ?? { first: 5_000, max: 30_000 }
    const maxWait = opts.maxWaitMs ?? DAY_MS
    const maxOutage = opts.maxOutageMs ?? 30 * 60_000
    // "A day" is a day without progress: a job Spot keeps interrupting but
    // which still answers pieces is never given up on.
    let progressAt = Date.now()
    let wait = poll.first
    let reported = 0
    let outageSince: number | null = null
    for (;;) {
      try {
        await sleep(wait, signal)
      } catch (err) {
        await cancel()
        throw err
      }
      wait = Math.min(poll.max, Math.round(wait * 1.5))
      let status: JobStatus | null
      try {
        status = parseStatus(await store.get(statusPath))
        outageSince = null
      } catch (err) {
        // Storage unreachable for a moment is a pause too. Only a long
        // outage ends the wait, and then the job is told to stop.
        outageSince ??= Date.now()
        if (Date.now() - outageSince > maxOutage) {
          await cancel()
          throw new Error(`Cloud Storage could not be reached for ${Math.round(maxOutage / 60_000)} minutes: ${(err as Error).message}`)
        }
        continue
      }
      const s = status ?? { state: 'queued' as const, done: 0, total: pieces.length, message: '' }
      opts.onPoll?.(s)
      // The job answers pieces in order, so "done: n" means the first n.
      while (reported < Math.min(s.done, pieces.length)) {
        onDone(reported++)
        progressAt = Date.now()
      }
      if (s.state === 'failed') {
        await store.delete(`${root}/request.json`).catch(() => undefined)
        await dropInputs()
        throw new Error(`The cloud GPU job failed: ${s.message || 'no reason given'}`)
      }
      if (s.state === 'done') return
      if (Date.now() - progressAt > maxWait) {
        await cancel()
        throw new Error(`The cloud GPU job answered nothing for ${Math.round(maxWait / 3_600_000)} hours.`)
      }
    }
  }

  /** The answers in piece order; null when one is missing or damaged (as
   *  opposed to storage failing, which throws). Right after "done" a
   *  missing answer is waited for a little; for an earlier job it is not. */
  const readAnswers = async (waitForMissing: boolean): Promise<PieceTranscript[] | null> => {
    const answers: PieceTranscript[] = []
    for (const name of names) {
      const out = answerPath(name)
      const text = waitForMissing
        ? await withRetries(`read ${out}`, async () => {
            const t = await store.get(out)
            if (t === null) throw new Error('missing')
            return t
          }, signal)
        : await withRetries(`read ${out}`, () => store.get(out), signal)
      if (text === null) return null
      let answer: { segments?: Segment[]; language?: string }
      try {
        answer = JSON.parse(text) as typeof answer
      } catch {
        return null
      }
      if (!Array.isArray(answer.segments)) return null
      answers.push({ segments: answer.segments, language: answer.language })
    }
    return answers
  }

  let answers: PieceTranscript[] | null = null
  if (finishedBefore) {
    // A finished job whose answers are missing or damaged (a clean-up cut
    // short, a bad file) is not a dead end: it is simply run again.
    try {
      answers = await readAnswers(false)
    } catch (err) {
      await dropInputs()
      throw err
    }
  }
  if (!answers) {
    try {
      if (!liveBefore) await startAfresh()
      await waitForJob()
      answers = await readAnswers(true)
      if (!answers) throw new Error('The cloud GPU job finished, but one of its answers is damaged.')
    } catch (err) {
      await dropInputs()
      throw err
    }
  }

  // The answers are in hand; the voices and the answers leave the bucket.
  // The status goes first and must go: if it cannot, nothing else is
  // deleted, so a later try never finds a "done" with its answers gone.
  // A lifecycle rule on gpu/ is the backstop.
  // The start signal goes before that: "done, no request" reads as finished,
  // while "no status, a request" would read as a job still to wait on.
  // The voices go whatever happens: a rerun uploads them again.
  await dropInputs()
  const cleared = await withRetries('clear the start', () => store.delete(`${root}/request.json`))
    .then(() => withRetries('clear the status', () => store.delete(statusPath)))
    .then(
      () => true,
      () => false,
    )
  if (cleared) {
    const leftovers = [`${root}/cancel.json`, ...names.map(answerPath)]
    await Promise.all(leftovers.map((n) => store.delete(n).catch(() => undefined)))
  }
  return answers
}
