// Runs the real speech check (scripts/whisper/speech_check.py) on made-up
// pieces, with a stand-in for faster-whisper whose "voice" is simply loud
// sound. What is pinned is everything around the finder: the envelopes, which
// moments a span covers, and that a fault is answered, not guessed at.
// Skipped where Python with numpy is not on PATH.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'speech_check.py')
const python = [['python3', []], ['python', []], ['py', ['-3']]].find(
  ([cmd, args]) => spawnSync(cmd, [...args, '-c', 'import numpy'], { timeout: 20_000 }).status === 0,
)
if (!python) console.warn('[speechCheck.protocol.test] skipped: needs Python 3 with numpy on PATH.')

const STUB = `
import os, time
import numpy as np
assert os.environ["ORT_DISABLE_TELEMETRY"] == "1"
def get_vad_model():
    if os.environ.get("SLOW_FINDER"): time.sleep(60)
    return lambda sound: np.abs(sound.reshape(-1, 512)).max(axis=1, keepdims=True)
`
const RATE = 16_000

/** A mono WAV of `seconds`, at half volume between `from` and `to`. */
function wav(file, seconds, from, to, rate = RATE) {
  const data = Buffer.alloc(seconds * rate * 2)
  for (let i = from * rate; i < to * rate; i++) data.writeInt16LE(16_384, i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  writeFileSync(file, Buffer.concat([head, data]))
  return file
}

describe.skipIf(!python)('speech_check.py', () => {
  let dir
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'speech-check-'))
    mkdirSync(path.join(dir, 'faster_whisper'))
    writeFileSync(path.join(dir, 'faster_whisper', '__init__.py'), '')
    writeFileSync(path.join(dir, 'faster_whisper', 'vad.py'), STUB)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const start = (pieces, env) => {
    const child = spawn(python[0], [...python[1], SCRIPT], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, PYTHONPATH: dir, PYTHONDONTWRITEBYTECODE: '1', ...env },
    })
    child.stdin.write(`${JSON.stringify({ pieces })}\n`)
    return child
  }
  // stdin stays open, as the server leaves it.
  const check = async (pieces, env = {}) => {
    const child = start(pieces, env)
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    await new Promise((done) => child.on('close', done))
    return JSON.parse(out)
  }

  it('hears a voice in or within half a second of a span, and nowhere else', async () => {
    const file = wav(path.join(dir, 'a.wav'), 6, 3, 4)
    const spans = [[3_200, 3_600], [2_000, 2_600], [4_300, 5_000], [0, 1_000], [5_000, 6_000], [9_000, 9_500]]
    expect(await check([{ path: file, spans }])).toEqual({ kind: 'result', speech: [[0.5, 0.5, 0.5, 0, 0, 1]] })
  })

  it('answers each piece in turn, one that opens with the word included', async () => {
    const pieces = [wav(path.join(dir, 'b.wav'), 1, 0, 1), wav(path.join(dir, 'c.wav'), 1, 0, 0)]
    expect(await check(pieces.map((p) => ({ path: p, spans: [[0, 300]] })))).toEqual({ kind: 'result', speech: [[0.5], [0]] })
  })

  it('reads a piece in a folder with an accent, as Windows would be asked to', async () => {
    mkdirSync(path.join(dir, 'José'))
    const file = wav(path.join(dir, 'José', 'e.wav'), 1, 0, 1)
    expect(await check([{ path: file, spans: [[0, 300]] }], { PYTHONIOENCODING: 'cp1252' })).toEqual({ kind: 'result', speech: [[0.5]] })
  })

  it('ends when the server does', async () => {
    const child = start([], { SLOW_FINDER: '1' })
    child.stdin.end()
    expect(await new Promise((done) => child.on('close', done))).toBe(1)
  }, 20_000)

  it('says so when it cannot read a piece', async () => {
    expect(await check([{ path: path.join(dir, 'gone.wav'), spans: [[0, 1]] }])).toMatchObject({ kind: 'error' })
    expect(await check([{ path: wav(path.join(dir, 'd.wav'), 1, 0, 0, 8_000), spans: [[0, 1]] }])).toMatchObject({
      kind: 'error',
      error: expect.stringContaining('16 kHz'),
    })
  })
})
