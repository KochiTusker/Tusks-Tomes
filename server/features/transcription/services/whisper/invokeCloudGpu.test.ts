import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  cloudGpuBucket,
  cloudGpuJobId,
  gcsJobStore,
  metadataTokenSource,
  runPiecesOnCloudGpu,
  type JobStatus,
  type JobStore,
} from './invokeCloudGpu.js'
import type { PieceFile } from '../audio/slice.js'

let dir: string
let pieces: PieceFile[]

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-gpu-test-'))
  pieces = []
  for (let i = 0; i < 3; i++) {
    const file = path.join(dir, `piece-0000${i}.wav`)
    await fs.writeFile(file, Buffer.from(`audio ${i}`))
    pieces.push({ file, startMs: i * 10_000, endMs: i * 10_000 + 4_000 })
  }
})
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

/** A bucket in memory, with a scripted job behind it: each status read
 *  returns the next entry of `script`, and the answers appear at "done". */
function fakeJob(script: (Partial<JobStatus> | 'unreachable' | null)[]) {
  const objects = new Map<string, string>()
  const writes: string[] = []
  const bodies = new Map<string, string>()
  const deletes: string[] = []
  // Calls to fail, as a flaky network would: `${op} ${name}` -> times left.
  const failing = new Map<string, number>()
  const maybeFail = (key: string) => {
    const n = failing.get(key) ?? 0
    if (n > 0) {
      failing.set(key, n - 1)
      throw new Error(`flaky: ${key}`)
    }
  }
  let reads = 0
  const store: JobStore = {
    async put(name, body) {
      maybeFail(`put ${name}`)
      writes.push(name)
      const text = typeof body === 'string' ? body : body.toString('utf8')
      objects.set(name, text)
      bodies.set(name, text)
    },
    async delete(name) {
      maybeFail(`delete ${name}`)
      deletes.push(name)
      objects.delete(name)
    },
    async get(name) {
      maybeFail(`get ${name}`)
      // Before the job is started there is no status yet (the check for an
      // earlier finished job reads this too).
      if (name.endsWith('/out/status.json') && !objects.has(name.replace('/out/status.json', '/request.json'))) {
        return objects.get(name) ?? null
      }
      if (name.endsWith('/out/status.json')) {
        // A status file left from an earlier try is what the bucket serves
        // until it is replaced or deleted.
        if (objects.has(name)) return objects.get(name)!
        const step = script[Math.min(reads++, script.length - 1)]
        if (step === 'unreachable') throw new Error('network down')
        if (step === null) return null
        if (step.state === 'done') {
          const root = name.replace('/out/status.json', '')
          // A resumed job skips pieces it already has answers for.
          for (let i = 0; i < 3; i++) {
            if (objects.has(`${root}/out/piece-0000${i}.json`)) continue
            objects.set(
              `${root}/out/piece-0000${i}.json`,
              JSON.stringify({
                segments: [{ startMs: 100, endMs: 900, text: `line ${i}`, words: [{ startMs: 100, endMs: 900, text: `w${i}` }] }],
                language: 'en',
              }),
            )
          }
        }
        return JSON.stringify({ done: 0, total: 3, message: '', ...step })
      }
      return objects.get(name) ?? null
    },
  }
  const fail = (key: string, times = 1) => failing.set(key, times)
  return { store, objects, writes, deletes, bodies, fail }
}

const fast = { pollMs: { first: 1, max: 2 }, jobKey: 'track-a|123|456|large-v3' }

describe('runPiecesOnCloudGpu', () => {
  it('uploads the pieces, then the job, then the start signal, and reads the answers back in order', async () => {
    const job = fakeJob([null, { state: 'running', done: 1 }, { state: 'done', done: 3 }])
    const done: number[] = []
    const answers = await runPiecesOnCloudGpu(pieces, (i) => done.push(i), {
      store: job.store,
      model: 'large-v3',
      computeType: 'int8_float16',
      language: 'en',
      ...fast,
    })
    const root = `gpu/${cloudGpuJobId(fast.jobKey, pieces)}`
    expect(job.writes).toEqual([
      `${root}/in/piece-00000.wav`,
      `${root}/in/piece-00001.wav`,
      `${root}/in/piece-00002.wav`,
      `${root}/in/job.json`,
      `${root}/request.json`,
    ])
    expect(JSON.parse(job.bodies.get(`${root}/in/job.json`)!)).toEqual({
      version: 1,
      model: 'large-v3',
      computeType: 'int8_float16',
      language: 'en',
      pieces: [
        { file: 'piece-00000.wav', ms: 4000 },
        { file: 'piece-00001.wav', ms: 4000 },
        { file: 'piece-00002.wav', ms: 4000 },
      ],
    })
    expect(answers.map((a) => a.segments[0].text)).toEqual(['line 0', 'line 1', 'line 2'])
    expect(done).toEqual([0, 1, 2])
  })

  it('deletes the voices and the answers from the bucket once they are read', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, model: 'large-v3', computeType: 'int8_float16', ...fast })
    const root = `gpu/${cloudGpuJobId(fast.jobKey, pieces)}`
    expect([...job.objects.keys()].filter((k) => k.startsWith(root) && !k.endsWith('cancel.json'))).toEqual([])
    expect(job.deletes).toContain(`${root}/in/piece-00001.wav`)
    // Status first, so a half-done clean-up never reads as "done".
    expect(job.deletes.lastIndexOf(`${root}/out/status.json`)).toBeLessThan(job.deletes.indexOf(`${root}/out/piece-00000.json`))
  })

  const opts = { model: 'large-v3', computeType: 'int8_float16', ...fast }
  const rootOf = (key: string) => `gpu/${cloudGpuJobId(key, pieces)}`

  it('a track that failed before is started afresh, not failed again by the old status', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'failed', done: 1, total: 3, message: 'gave up' }))
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(answers).toHaveLength(3)
    expect(job.writes).toContain(`${root}/request.json`)
  })

  it('a track cancelled before starts a new attempt that the old cancel cannot stop', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/request.json`, JSON.stringify({ version: 1, attempt: 'old' }))
    job.objects.set(`${root}/cancel.json`, JSON.stringify({ version: 1, attempt: 'old' }))
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'running', done: 1, total: 3, message: '' }))
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(answers).toHaveLength(3)
    const request = JSON.parse(job.bodies.get(`${root}/request.json`)!)
    expect(request.attempt).toMatch(/^[0-9a-f-]{36}$/)
    expect(request.attempt).not.toBe('old')
  })

  it('Tomes restarted during a live job waits on it again instead of starting a second machine', async () => {
    // The request is there but no machine has written a status yet.
    const job = fakeJob([null, { state: 'running', done: 1 }, { state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/request.json`, JSON.stringify({ version: 1, attempt: 'a1' }))
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(answers).toHaveLength(3)
    expect(job.writes).toEqual([])
  })

  it('a flaky first look at the bucket is retried, never read as "nothing there"', async () => {
    const job = fakeJob([null, { state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/request.json`, JSON.stringify({ version: 1, attempt: 'a1' }))
    job.fail(`get ${root}/out/status.json`)
    job.fail(`get ${root}/request.json`)
    await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(job.writes).toEqual([])
  })

  it('a status that cannot be deleted keeps the answers, and the next try reads them', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.fail(`delete ${root}/out/status.json`, 5)
    await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(job.objects.has(`${root}/out/piece-00000.json`)).toBe(true)
    // The job's own status now says done (the fake stores what it served).
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'done', done: 3, total: 3, message: '' }))
    const writesBefore = job.writes.length
    const again = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(again.map((a) => a.segments[0].text)).toEqual(['line 0', 'line 1', 'line 2'])
    expect(job.writes.length).toBe(writesBefore)
  }, 20_000)

  it('a finished job with a damaged answer is run again, not failed forever', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'done', done: 3, total: 3, message: '' }))
    job.objects.set(`${root}/out/piece-00000.json`, 'not json')
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(answers.map((a) => a.segments[0].text)).toEqual(['line 0', 'line 1', 'line 2'])
    expect(job.writes).toContain(`${root}/request.json`)
  })

  it('a fresh start cut short never leaves a start signal with no machine behind it', async () => {
    const job = fakeJob([])
    const root = rootOf(fast.jobKey)
    job.objects.set(`${root}/request.json`, JSON.stringify({ version: 1, attempt: 'old' }))
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'failed', done: 1, total: 3, message: 'x' }))
    job.fail(`put ${root}/in/piece-00001.wav`, 5)
    await expect(runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })).rejects.toThrow(/upload/)
    expect(job.objects.has(`${root}/request.json`)).toBe(false)
  }, 20_000)

  it('clears the start signal before the status once the answers are read', async () => {
    const job = fakeJob([{ state: 'done', done: 3 }])
    const root = rootOf(fast.jobKey)
    await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })
    expect(job.deletes.lastIndexOf(`${root}/request.json`)).toBeLessThan(job.deletes.lastIndexOf(`${root}/out/status.json`))
  })

  it('a failed job takes the voices out of the bucket', async () => {
    const job = fakeJob([{ state: 'failed', message: 'bad audio' }])
    const root = rootOf(fast.jobKey)
    await expect(runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, ...opts })).rejects.toThrow('bad audio')
    expect([...job.objects.keys()].filter((k) => k.startsWith(`${root}/in/`))).toEqual([])
  })

  it('gives up only after a long stretch with no piece answered, however long the whole job takes', async () => {
    const job = fakeJob([
      { state: 'running', done: 1 },
      ...Array(14).fill({ state: 'retrying', done: 1 }),
      { state: 'running', done: 2 },
      ...Array(14).fill({ state: 'retrying', done: 2 }),
      { state: 'done', done: 3 },
    ])
    // Pieces arrive ~600 ms apart over ~1.2 s in all: past the limit in
    // total, never past it between pieces. The 400 ms of slack keeps a busy
    // machine from stretching one gap past the limit.
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, {
      store: job.store,
      ...opts,
      pollMs: { first: 40, max: 40 },
      maxWaitMs: 1_000,
    })
    expect(answers).toHaveLength(3)
  })

  it('the same track tried again reads a finished job instead of paying for it twice', async () => {
    const job = fakeJob([])
    const root = `gpu/${cloudGpuJobId(fast.jobKey, pieces)}`
    job.objects.set(`${root}/out/status.json`, JSON.stringify({ state: 'done', done: 3, total: 3, message: '' }))
    for (let i = 0; i < 3; i++) {
      job.objects.set(`${root}/out/piece-0000${i}.json`, JSON.stringify({ segments: [{ startMs: 0, endMs: 1, text: `old ${i}`, words: [] }] }))
    }
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, model: 'large-v3', computeType: 'int8_float16', ...fast })
    expect(answers.map((a) => a.segments[0].text)).toEqual(['old 0', 'old 1', 'old 2'])
    expect(job.writes).toEqual([])
  })

  it('a different track, or other settings, never meets that job', () => {
    expect(cloudGpuJobId('track-a|1', pieces)).toBe(cloudGpuJobId('track-a|1', pieces))
    expect(cloudGpuJobId('track-b|1', pieces)).not.toBe(cloudGpuJobId('track-a|1', pieces))
    expect(cloudGpuJobId('track-a|1', pieces.slice(0, 2))).not.toBe(cloudGpuJobId('track-a|1', pieces))
  })

  // On Spot, a lost machine must never crash the run; it may only make it
  // take longer.
  it('waits through a lost Spot machine and a storage outage, then finishes', async () => {
    const job = fakeJob([
      { state: 'queued' },
      { state: 'running', done: 1 },
      { state: 'retrying', done: 1, message: 'Spot machine preempted' },
      'unreachable',
      'unreachable',
      { state: 'running', done: 2 },
      { state: 'done', done: 3 },
    ])
    const states: string[] = []
    const answers = await runPiecesOnCloudGpu(pieces, () => undefined, {
      store: job.store,
      model: 'large-v3',
      computeType: 'int8_float16',
      onPoll: (s) => {
        if (states[states.length - 1] !== s.state) states.push(s.state)
      },
      ...fast,
    })
    expect(answers).toHaveLength(3)
    expect(states).toEqual(['queued', 'running', 'retrying', 'running', 'done'])
  })

  it('stops on a job that says it failed', async () => {
    const job = fakeJob([{ state: 'failed', message: 'model load failed' }])
    await expect(
      runPiecesOnCloudGpu(pieces, () => undefined, { store: job.store, model: 'large-v3', computeType: 'int8_float16', ...fast }),
    ).rejects.toThrow('The cloud GPU job failed: model load failed')
  })

  it('tells the job to stop when the run is cancelled', async () => {
    const job = fakeJob([{ state: 'running' }])
    const ctl = new AbortController()
    const run = runPiecesOnCloudGpu(pieces, () => undefined, {
      store: job.store,
      model: 'large-v3',
      computeType: 'int8_float16',
      signal: ctl.signal,
      jobKey: 'job-2',
      pollMs: { first: 50, max: 50 },
    })
    // Cancel once the job has been started, not after a fixed delay: on a busy
    // machine a fixed delay can land before the start signal is written, and a
    // job that never started has nothing to stop.
    const root = `gpu/${cloudGpuJobId('job-2', pieces)}`
    void (async () => {
      while (!job.writes.includes(`${root}/request.json`)) await new Promise((r) => setTimeout(r, 5))
      ctl.abort()
    })()
    await expect(run).rejects.toThrow('Aborted')
    expect(job.writes).toContain(`gpu/${cloudGpuJobId('job-2', pieces)}/cancel.json`)
  })

  // An abort that lands while a status read is in flight fires no event
  // later; the job must still be told to stop.
  it('still tells the job to stop when the cancel lands during a status read', async () => {
    const job = fakeJob([{ state: 'running' }])
    const ctl = new AbortController()
    const slowGet = job.store.get
    job.store.get = async (name) => {
      if (name.endsWith('status.json') && job.writes.some((w) => w.endsWith('request.json'))) ctl.abort()
      return slowGet(name)
    }
    await expect(
      runPiecesOnCloudGpu(pieces, () => undefined, {
        store: job.store,
        model: 'large-v3',
        computeType: 'int8_float16',
        signal: ctl.signal,
        jobKey: 'job-4',
        pollMs: { first: 1, max: 1 },
      }),
    ).rejects.toThrow('Aborted')
    expect(job.writes).toContain(`gpu/${cloudGpuJobId('job-4', pieces)}/cancel.json`)
  })

  it('gives up, and stops the job, only after a long storage outage', async () => {
    const job = fakeJob(['unreachable'])
    await expect(
      runPiecesOnCloudGpu(pieces, () => undefined, {
        store: job.store,
        model: 'large-v3',
        computeType: 'int8_float16',
        maxOutageMs: 20,
        ...fast,
        jobKey: 'job-3',
      }),
    ).rejects.toThrow(/could not be reached/)
    expect(job.writes).toContain(`gpu/${cloudGpuJobId('job-3', pieces)}/cancel.json`)
  })
})

describe('cloudGpuBucket', () => {
  it('is on only in the cloud wrapper, with a plausible bucket name', () => {
    expect(cloudGpuBucket({})).toBeNull()
    expect(cloudGpuBucket({ TUSKS_GPU_BUCKET: 'example-gpu-bucket' })).toBeNull()
    expect(cloudGpuBucket({ TUSKS_CLOUD_GPU: '1', TUSKS_GPU_BUCKET: 'example-gpu-bucket' })).toBe('example-gpu-bucket')
    expect(cloudGpuBucket({ TUSKS_CLOUD_GPU: '1', TUSKS_GPU_BUCKET: '../etc' })).toBeNull()
  })
})

describe('Cloud Storage access', () => {
  it('uses the machine identity from the metadata server and the JSON API', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.includes('metadata.google.internal')) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }))
      if (url.includes('/o/missing')) return new Response('', { status: 404 })
      return new Response('{"state":"running"}')
    })
    const token = metadataTokenSource(fetchImpl)
    const store = gcsJobStore('my-bucket', token, fetchImpl)
    await store.put('gpu/j/in/job.json', '{}', 'application/json')
    await store.delete('missing')
    expect(await store.get('gpu/j/out/status.json')).toBe('{"state":"running"}')
    expect(await store.get('missing')).toBeNull()

    expect((calls[0].init?.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google')
    expect(calls[1].url).toBe('https://storage.googleapis.com/upload/storage/v1/b/my-bucket/o?uploadType=media&name=gpu%2Fj%2Fin%2Fjob.json')
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(calls[2].url).toBe('https://storage.googleapis.com/storage/v1/b/my-bucket/o/missing')
    expect(calls[2].init?.method).toBe('DELETE')
    expect(calls[3].url).toBe('https://storage.googleapis.com/storage/v1/b/my-bucket/o/gpu%2Fj%2Fout%2Fstatus.json?alt=media')
    // The token is fetched once and reused.
    expect(calls.filter((c) => c.url.includes('metadata')).length).toBe(1)
  })
})
