// The piece pathway, end to end through real ffmpeg.
//
// The track here is synthetic and its timing is known exactly: bursts of
// tone at chosen milliseconds, in digital silence, as a Discord-gated Craig
// track is. The fake engine reports each burst it hears as a "word" at the
// sample where the burst starts within its piece. After the pathway has cut
// the track, run the pieces and moved every word back, each word must sit on
// the millisecond the burst was placed at. That is the timing contract every
// real engine inherits: the cutting and placing adds no error of its own.

import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { wavHeader, slicePieces } from '../audio/slice.js'
import { SAMPLE_RATE } from '../audio/levels.js'
import { mapLimited, placeSegments, planTrack, sweepStalePieces, transcribeInPieces } from './pieces.js'
import type { Segment } from './invoke.js'

const hasFfmpeg = (() => {
  try {
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

const SPM = SAMPLE_RATE / 1000 // samples per millisecond

type Burst = { startMs: number; ms: number }

/** Bursts placed through a 3-minute track: quick back-and-forth, a long
 *  silence, a 200 ms interjection, and a 70 s monologue with no pause. */
const BURSTS: Burst[] = [
  { startMs: 1_000, ms: 1_200 },
  { startMs: 2_700, ms: 600 },
  { startMs: 3_900, ms: 2_000 },
  { startMs: 30_123, ms: 200 },
  { startMs: 50_007, ms: 900 },
  { startMs: 51_500, ms: 1_100 },
  { startMs: 90_000, ms: 70_000 },
  { startMs: 175_555, ms: 400 },
]
const TRACK_MS = 180_000

function trackPcm(): Int16Array {
  const pcm = new Int16Array(TRACK_MS * SPM)
  for (const b of BURSTS) {
    const from = b.startMs * SPM
    for (let i = 0; i < b.ms * SPM; i++) {
      // Cosine, so the very first sample of a burst is already non-zero.
      pcm[from + i] = Math.round(0.3 * 32767 * Math.cos((2 * Math.PI * 440 * i) / SAMPLE_RATE)) || 1
    }
  }
  return pcm
}

async function readWav(file: string): Promise<Int16Array> {
  const buf = await fs.readFile(file)
  const data = buf.subarray(44)
  const aligned = new Uint8Array(data.length)
  aligned.set(data)
  return new Int16Array(aligned.buffer)
}

/** A stand-in engine: one word per run of non-zero samples, piece-relative,
 *  to the sample. A burst cut at a piece edge is reported in each part. */
async function hearBursts(file: string): Promise<Segment[]> {
  const pcm = await readWav(file)
  const words: Segment['words'] = []
  let start = -1
  for (let i = 0; i <= pcm.length; i++) {
    const on = i < pcm.length && pcm[i] !== 0
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      words.push({ startMs: start / SPM, endMs: i / SPM, text: 'tone', confidence: 1 })
      start = -1
    }
  }
  if (words.length === 0) return []
  return [{ startMs: words[0].startMs, endMs: words[words.length - 1].endMs, text: 'tone', words, confidence: null }]
}

let dir: string
let track: string

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pieces-test-'))
  track = path.join(dir, 'track.flac')
  const pcm = trackPcm()
  const wav = path.join(dir, 'track.wav')
  await fs.writeFile(wav, Buffer.concat([wavHeader(pcm.length), Buffer.from(pcm.buffer)]))
  // FLAC, as Craig delivers it: lossless, so the decoded samples are the same.
  if (hasFfmpeg) execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-v', 'error', '-y', '-i', wav, track])
})

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe.skipIf(!hasFfmpeg)('piece pathway through ffmpeg', () => {
  it('finds the speech and plans pieces that cover every burst and send little else', async () => {
    const plan = await planTrack(track)
    expect(plan.trackMs).toBe(TRACK_MS)
    expect(plan.thresholdDb).toBe(-55)
    for (const b of BURSTS) {
      const end = b.startMs + b.ms
      // Every millisecond of every burst is inside some piece.
      for (let t = b.startMs; t < end; t += 500) {
        expect(plan.pieces.some((p) => p.startMs <= t && p.endMs > t)).toBe(true)
      }
    }
    const sent = plan.pieces.reduce((s, p) => s + p.endMs - p.startMs, 0)
    const talk = BURSTS.reduce((s, b) => s + b.ms, 0)
    expect(sent).toBeLessThan(talk + 10_000)
    expect(plan.hardCuts).toBe(1)
  })

  it('cuts each piece sample for sample from the decoded track', async () => {
    const plan = await planTrack(track)
    const out = path.join(dir, 'slices')
    await fs.mkdir(out, { recursive: true })
    const files = await slicePieces(track, plan.pieces, out)
    const source = trackPcm()
    for (const f of files) {
      const piece = await readWav(f.file)
      expect(piece.length).toBe((f.endMs - f.startMs) * SPM)
      const expected = source.subarray(f.startMs * SPM, f.endMs * SPM)
      expect(Buffer.from(piece.buffer).equals(Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength))).toBe(true)
    }
  })

  it('puts every word back on the exact millisecond it was spoken', async () => {
    for (const concurrency of [1, 6]) {
      const result = await transcribeInPieces(
        { audio: track, speakerId: 'p1', speakerDisplay: 'PC-Alpha' },
        { model: 'stand-in', device: 'test', concurrency },
        async (piece) => ({ segments: await hearBursts(piece.file) }),
      )
      const words = result.segments.flatMap((s) => s.words)
      // Join the parts of a burst that a hard cut split across two pieces.
      const heard: Burst[] = []
      for (const w of words) {
        const last = heard[heard.length - 1]
        if (last && last.startMs + last.ms === w.startMs) last.ms += w.endMs - w.startMs
        else heard.push({ startMs: w.startMs, ms: w.endMs - w.startMs })
      }
      expect(heard).toEqual(BURSTS)
      expect(result.durationMs).toBe(TRACK_MS)
      expect(result.segments.map((s) => s.startMs)).toEqual([...result.segments.map((s) => s.startMs)].sort((a, b) => a - b))
    }
  })

  it('reports progress on the track scale, ending at the full length', async () => {
    const seen: number[] = []
    await transcribeInPieces(
      { audio: track, onProgress: (p) => seen.push(p.processedMs) },
      { model: 'stand-in', device: 'test', concurrency: 1 },
      async (piece) => ({ segments: await hearBursts(piece.file) }),
    )
    expect(seen[seen.length - 1]).toBe(TRACK_MS)
    expect([...seen].sort((a, b) => a - b)).toEqual(seen)
  })

  it('has doubted lines checked against the pieces, before those are removed', async () => {
    // A stand-in for the Python, which hears no voice in the first piece.
    const repo = path.join(dir, 'repo')
    await fs.mkdir(path.join(repo, 'scripts', 'whisper'), { recursive: true })
    await fs.writeFile(
      path.join(repo, 'scripts', 'whisper', 'speech_check.py'),
      `process.stdin.once('data', (d) => {
         const { pieces } = JSON.parse(d)
         const there = pieces.every((p) => require('node:fs').statSync(p.path).size > 44)
         console.log(JSON.stringify(there ? { kind: 'result', speech: pieces.map((p, i) => p.spans.map(() => (i === 0 ? 0.05 : 0.9))) } : { kind: 'error' }))
         process.exit(0)
       })`,
    )
    vi.resetModules()
    vi.doMock('../../../../platform/repoRoot.js', async (real) => ({ ...(await real<object>()), repoRoot: () => repo }))
    vi.doMock('./bootstrap.js', async (real) => ({ ...(await real<object>()), pythonBin: () => process.execPath }))
    try {
      const { transcribeInPieces: run } = await import('./pieces.js')
      const result = await run({ audio: track }, { model: 'x', device: 'x', concurrency: 2 }, async (piece) => {
        const [segment] = await hearBursts(piece.file)
        return { segments: [segment], doubted: [{ segment, startMs: segment.startMs, endMs: segment.endMs, noVoiceBelow: 0.5 }] }
      })
      const all = await transcribeInPieces({ audio: track }, { model: 'x', device: 'x', concurrency: 2 }, async (piece) => ({
        segments: (await hearBursts(piece.file)).slice(0, 1),
      }))
      expect(result.segments.map((s) => s.startMs)).toEqual(all.segments.slice(1).map((s) => s.startMs))
    } finally {
      vi.doUnmock('../../../../platform/repoRoot.js')
      vi.doUnmock('./bootstrap.js')
      vi.resetModules()
    }
  })

  it('removes its temporary pieces even when the engine fails', async () => {
    const before = (await fs.readdir(os.tmpdir())).filter((n) => n.startsWith('tusks-pieces-')).length
    await expect(
      transcribeInPieces({ audio: track }, { model: 'x', device: 'x', concurrency: 3 }, async () => {
        throw new Error('engine down')
      }),
    ).rejects.toThrow('engine down')
    const after = (await fs.readdir(os.tmpdir())).filter((n) => n.startsWith('tusks-pieces-')).length
    expect(after).toBe(before)
  })
})

describe('sweepStalePieces', () => {
  it('removes the pieces a stopped Tomes left, and nothing else', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sweep-test-'))
    const make = async (name: string) => {
      await fs.mkdir(path.join(root, name))
      await fs.writeFile(path.join(root, name, 'piece-1.wav'), 'x')
    }
    // No process can have this number, so its Tomes is gone.
    await make('tusks-pieces-999999999-gone01')
    // This process's own number at startup: an earlier run's, reused.
    await make(`tusks-pieces-${process.pid}-reused`)
    // Another running process, standing in for a second Tomes mid-run.
    await make(`tusks-pieces-${process.ppid}-busy01`)
    await make('tusks-tomes-uploads')
    await fs.writeFile(path.join(root, 'tusks-pieces-999999999-file'), 'not a folder')
    try {
      await sweepStalePieces(root)
      expect((await fs.readdir(root)).sort()).toEqual(
        [`tusks-pieces-${process.ppid}-busy01`, 'tusks-pieces-999999999-file', 'tusks-tomes-uploads'].sort(),
      )
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})

describe('placeSegments', () => {
  it('moves segments and words by the piece start and nothing else', () => {
    const seg: Segment = {
      startMs: 10,
      endMs: 500,
      text: 'a b',
      confidence: -0.2,
      words: [
        { startMs: 10, endMs: 200, text: 'a', confidence: 0.9 },
        { startMs: 250, endMs: 500, text: 'b', confidence: null },
      ],
    }
    expect(placeSegments([seg], 61_234)).toEqual([
      {
        ...seg,
        startMs: 61_244,
        endMs: 61_734,
        words: [
          { startMs: 61_244, endMs: 61_434, text: 'a', confidence: 0.9 },
          { startMs: 61_484, endMs: 61_734, text: 'b', confidence: null },
        ],
      },
    ])
  })
})

describe('mapLimited', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let running = 0
    let peak = 0
    const out = await mapLimited([5, 1, 4, 2, 3, 0], 2, async (n) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, n * 3))
      running -= 1
      return n * 10
    })
    expect(out).toEqual([50, 10, 40, 20, 30, 0])
    expect(peak).toBe(2)
  })

  it('on the first failure, stops new work and aborts the pieces still running', async () => {
    const started: number[] = []
    const aborted: number[] = []
    await expect(
      mapLimited([0, 1, 2, 3, 4, 5], 3, (n, _i, signal) => {
        started.push(n)
        if (n === 1) return Promise.reject(new Error('piece 1 failed'))
        return new Promise<number>((resolve, reject) => {
          const t = setTimeout(() => resolve(n), 5_000)
          signal.addEventListener('abort', () => {
            clearTimeout(t)
            aborted.push(n)
            reject(new Error('Aborted'))
          })
        })
      }),
    ).rejects.toThrow('piece 1 failed')
    expect(started).toEqual([0, 1, 2])
    expect(aborted.sort()).toEqual([0, 2])
  })
})
