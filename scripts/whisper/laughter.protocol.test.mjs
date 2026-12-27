// Runs the real laugh finder (scripts/whisper/laughter.py) on made-up tracks,
// with a stand-in for onnxruntime whose "laughter" is simply loud sound. What
// is pinned is everything around the model: the envelopes, the clock, leaks
// between microphones, unreadable tracks and ending with the server.
// Skipped where Python with numpy, or ffmpeg, is not on PATH.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'laughter.py')
const works = (cmd, args) => spawnSync(cmd, args, { timeout: 20_000 }).status === 0
const python = [['python3', []], ['python', []], ['py', ['-3']]].find(([cmd, args]) => works(cmd, [...args, '-c', 'import numpy']))
const ready = Boolean(python) && works('ffmpeg', ['-version'])
if (!ready) console.warn('[laughter.protocol.test] skipped: needs Python 3 with numpy, and ffmpeg, on PATH.')

const STUB = `
import os
import numpy as np
class SessionOptions: pass
class InferenceSession:
    def __init__(self, model, options, providers):
        assert os.environ["ORT_DISABLE_TELEMETRY"] == "1" and providers == ["CPUExecutionProvider"]
    def run(self, _outputs, inputs):
        out = np.zeros((len(inputs["waveform"]), 527), np.float32)
        middle = inputs["waveform"][:, 10880:21120]
        out[:, 16] = (np.sqrt((middle ** 2).mean(axis=1)) > 0.1) * 0.5
        return [out]
`

const RATE = 16_000
/** A 16-bit mono WAV of `seconds`, with noise wherever `loud` says so. The
 *  same seed makes the same sound, as a leak between microphones would be. */
function wav(file, seconds, loud) {
  const data = Buffer.alloc(seconds * RATE * 2)
  for (const { from, to, level, seed } of loud) {
    let x = seed
    for (let i = from * RATE; i < to * RATE; i++) {
      x = (x * 1103515245 + 12345) % 2147483648
      data.writeInt16LE(Math.round((x / 1073741824 - 1) * level * 32767), i * 2)
    }
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  writeFileSync(file, Buffer.concat([head, data]))
  return file
}

describe.skipIf(!ready)('laughter.py', () => {
  let dir
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'laughter-py-'))
    mkdirSync(path.join(dir, 'stub'))
    writeFileSync(path.join(dir, 'stub', 'onnxruntime.py'), STUB)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function start(tracks) {
    const child = spawn(python[0], [...python[1], SCRIPT], { env: { ...process.env, PYTHONPATH: path.join(dir, 'stub') } })
    child.stdin.write(`${JSON.stringify({ model: 'm.onnx', ffmpeg: 'ffmpeg', tracks })}\n`)
    let out = ''
    child.stdout.on('data', (b) => { out += b })
    const ended = new Promise((resolve) => {
      child.on('close', (code) => resolve({ code, envelopes: out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) }))
    })
    return { child, ended }
  }

  it('reports each laugh on the session clock, and a leak only for the person it came from', async () => {
    const a = wav(path.join(dir, 'a.wav'), 20, [{ from: 5, to: 8, level: 0.6, seed: 1 }])
    const b = wav(path.join(dir, 'b.wav'), 20, [
      { from: 5, to: 8, level: 0.3, seed: 1 }, // PC-Alpha, heard through this microphone
      { from: 14, to: 16, level: 0.6, seed: 2 },
    ])
    const { code, envelopes } = await start([
      { person: 'a', path: a, startMs: 60_000 },
      { person: 'b', path: b, startMs: 60_000 },
    ]).ended
    expect(code).toBe(0)
    expect(envelopes.slice(0, 2)).toEqual([{ kind: 'progress', done: 1, total: 2 }, { kind: 'progress', done: 2, total: 2 }])
    const result = envelopes[2]
    expect(result).toMatchObject({ kind: 'result', heard: ['a', 'b'] })
    expect(result.laughs.map((l) => l.person)).toEqual(['a', 'b'])
    expect(Math.abs(result.laughs[0].startMs - 65_000)).toBeLessThan(700)
    expect(Math.abs(result.laughs[0].endMs - 68_000)).toBeLessThan(700)
    expect(Math.abs(result.laughs[1].startMs - 74_000)).toBeLessThan(700)
  }, 30_000)

  it('skips a track it cannot read, and says so when that is all of them', async () => {
    const bad = path.join(dir, 'bad.wav')
    writeFileSync(bad, 'not audio')
    const good = wav(path.join(dir, 'good.wav'), 4, [])
    const some = await start([{ person: 'a', path: bad, startMs: 0 }, { person: 'b', path: good, startMs: 0 }]).ended
    expect(some.envelopes.at(-1)).toEqual({ kind: 'result', heard: ['b'], laughs: [] })
    const none = await start([{ person: 'a', path: bad, startMs: 0 }]).ended
    expect(none.code).toBe(1)
    expect(none.envelopes.at(-1).kind).toBe('error')
  }, 30_000)

  it('ends when the server goes away', async () => {
    const long = wav(path.join(dir, 'long.wav'), 600, [])
    const run = start(Array.from({ length: 200 }, () => ({ person: 'a', path: long, startMs: 0 })))
    await new Promise((resolve) => run.child.stdout.once('data', resolve))
    run.child.stdin.end()
    expect((await run.ended).code).toBe(1)
  }, 30_000)
})
