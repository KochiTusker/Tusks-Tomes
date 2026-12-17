// The one audio level analyser in Tomes.
//
// Two jobs read a player's track as loudness over time: the `[loud]` tags
// (reactions/loudness.ts) and finding where a player is actually speaking so
// only those stretches are transcribed (audio/speech.ts). Both decode with
// ffmpeg, which the upload pipeline already requires, to 16 kHz mono signed
// 16-bit PCM, and both measure the same thing: RMS in dBFS per fixed frame.
// They share this file so the two can never disagree about what "silence"
// is.
//
// CPU only and deterministic, so it gives the same answer on every machine.

import { spawn } from 'node:child_process'

export const SAMPLE_RATE = 16_000

/** Frames quieter than this are silence or bleed, not a player talking.
 *  Discord's noise gate makes a Craig track true digital silence (about
 *  -120 dB here) whenever the player is not speaking, so speech sits far
 *  above this line. */
export const SILENCE_FLOOR_DB = -55

/** The level reported for a frame of pure digital silence. */
export const DIGITAL_SILENCE_DB = -120

/** dBFS of one run of samples. */
function levelDb(pcm: Int16Array, from: number, to: number): number {
  let sum = 0
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i]
  const rms = Math.sqrt(sum / (to - from)) / 32768
  return rms > 0 ? 20 * Math.log10(rms) : DIGITAL_SILENCE_DB
}

/** dBFS of each `frameMs` frame of mono s16 PCM. A trailing part-frame is
 *  left out. */
export function frameLevelsDb(pcm: Int16Array, sampleRate = SAMPLE_RATE, frameMs = 50): number[] {
  const size = Math.max(1, Math.round((sampleRate * frameMs) / 1000))
  const out: number[] = []
  for (let start = 0; start + size <= pcm.length; start += size) out.push(levelDb(pcm, start, start + size))
  return out
}

function ffmpegPcm(file: string): ReturnType<typeof spawn> {
  const ffmpegPath = process.env.FFMPEG_PATH || 'ffmpeg'
  return spawn(
    ffmpegPath,
    ['-hide_banner', '-v', 'error', '-i', file, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', '-'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
}

/** A whole file as 16 kHz mono PCM, or null when ffmpeg cannot read it. */
export function decodePcm(file: string): Promise<Int16Array | null> {
  return new Promise((resolve) => {
    const child = ffmpegPcm(file)
    const chunks: Buffer[] = []
    child.stdout!.on('data', (b: Buffer) => chunks.push(b))
    child.on('error', () => resolve(null))
    child.on('close', (code) => {
      if (code !== 0) return resolve(null)
      const buf = Buffer.concat(chunks)
      const aligned = new Uint8Array(buf.length - (buf.length % 2))
      aligned.set(buf.subarray(0, aligned.length))
      resolve(new Int16Array(aligned.buffer))
    })
  })
}

/**
 * Stream a file through ffmpeg as 16 kHz mono PCM, handing each block of
 * samples to `onSamples` in order, with the index of its first sample.
 * Nothing is held beyond one block, so a four-hour track costs no more
 * memory than a short one. Rejects when ffmpeg fails.
 */
export function streamPcm(
  file: string,
  onSamples: (samples: Int16Array, firstSample: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = ffmpegPcm(file)
    let carry: Buffer = Buffer.alloc(0)
    let total = 0
    const onAbort = () => child.kill()
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout!.on('data', (b: Buffer) => {
      const buf = carry.length ? Buffer.concat([carry, b]) : b
      const usable = buf.length - (buf.length % 2)
      carry = Buffer.from(buf.subarray(usable))
      if (usable === 0) return
      // Copy into an aligned buffer: a Buffer slice may start at an odd byte.
      const aligned = new Uint8Array(usable)
      aligned.set(buf.subarray(0, usable))
      const samples = new Int16Array(aligned.buffer)
      onSamples(samples, total)
      total += samples.length
    })
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(new Error(`Could not start ffmpeg: ${err.message}`))
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) return reject(new Error('Aborted'))
      if (code !== 0) return reject(new Error(`ffmpeg could not decode ${file} (exit ${code})`))
      resolve(total)
    })
  })
}

/**
 * Per-frame levels of a whole file, streamed. Also returns the exact length
 * in samples, which is the track's duration to the sample.
 */
export async function streamFrameLevels(
  file: string,
  frameMs: number,
  signal?: AbortSignal,
): Promise<{ levels: number[]; samples: number }> {
  const size = Math.round((SAMPLE_RATE * frameMs) / 1000)
  const levels: number[] = []
  let pending = new Int16Array(size)
  let filled = 0
  const samples = await streamPcm(
    file,
    (block) => {
      let i = 0
      while (i < block.length) {
        const take = Math.min(size - filled, block.length - i)
        pending.set(block.subarray(i, i + take), filled)
        filled += take
        i += take
        if (filled === size) {
          levels.push(levelDb(pending, 0, size))
          pending = new Int16Array(size)
          filled = 0
        }
      }
    },
    signal,
  )
  return { levels, samples }
}
