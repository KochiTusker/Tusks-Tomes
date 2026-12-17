// Cut a track into WAV pieces, sample-exact.
//
// The track is decoded once more as the same 16 kHz mono PCM the level
// analyser measured, and each piece is copied out of that stream as it goes
// past. No piece is re-encoded with a lossy codec and no piece is found by
// seeking, so a piece that starts at 61 234 ms in the plan starts at sample
// 979 744 of the track exactly, and a word the engine places 2 s into the
// piece is 63 234 ms into the track.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { SAMPLE_RATE, streamPcm } from './levels.js'
import type { Span } from './speech.js'

export type PieceFile = Span & { file: string }

/** A 44-byte RIFF header for 16-bit mono PCM at SAMPLE_RATE. */
export function wavHeader(sampleCount: number): Buffer {
  const dataBytes = sampleCount * 2
  const h = Buffer.alloc(44)
  h.write('RIFF', 0, 'ascii')
  h.writeUInt32LE(36 + dataBytes, 4)
  h.write('WAVE', 8, 'ascii')
  h.write('fmt ', 12, 'ascii')
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(SAMPLE_RATE, 24)
  h.writeUInt32LE(SAMPLE_RATE * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36, 'ascii')
  h.writeUInt32LE(dataBytes, 40)
  return h
}

const toSample = (ms: number): number => Math.round((ms * SAMPLE_RATE) / 1000)

/**
 * Write every piece of `pieces` (sorted, not overlapping) as its own WAV file
 * in `dir`. Returns the files in the same order.
 */
export async function slicePieces(
  audio: string,
  pieces: Span[],
  dir: string,
  signal?: AbortSignal,
): Promise<PieceFile[]> {
  const bounds = pieces.map((p) => ({ from: toSample(p.startMs), to: toSample(p.endMs) }))
  const buffers = bounds.map((b) => new Int16Array(Math.max(0, b.to - b.from)))
  let next = 0
  await streamPcm(
    audio,
    (block, first) => {
      const last = first + block.length
      // Pieces are sorted, so only those from `next` on can overlap a block.
      for (let i = next; i < bounds.length && bounds[i].from < last; i++) {
        const b = bounds[i]
        const from = Math.max(b.from, first)
        const to = Math.min(b.to, last)
        if (to > from) buffers[i].set(block.subarray(from - first, to - first), from - b.from)
        if (b.to <= last && i === next) next = i + 1
      }
    },
    signal,
  )
  const out: PieceFile[] = []
  for (let i = 0; i < pieces.length; i++) {
    const file = path.join(dir, `piece-${String(i).padStart(5, '0')}.wav`)
    const pcm = Buffer.from(buffers[i].buffer, buffers[i].byteOffset, buffers[i].byteLength)
    await fs.writeFile(file, Buffer.concat([wavHeader(buffers[i].length), pcm]))
    out.push({ ...pieces[i], file })
  }
  return out
}
