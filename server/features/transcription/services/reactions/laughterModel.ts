// The sound model that hears laughter. Not part of the install: it is fetched
// when "Listen for laughter" is turned on, and checked byte for byte before
// anything loads it.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { cacheDir, writeFileAtomic } from '../../../../platform/appData.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'

/** CED-tiny as its authors publish it (Apache 2.0), pinned to one revision. */
const MODEL_URL =
  'https://huggingface.co/mispeech/ced-tiny/resolve/ace276d29dd0bb3f3517b0fa8cf300738c409019/model.onnx'
const MODEL_SHA256 = '3890f227660be71886ff48633d11a731993e0206db8a486781412c28a0873435'
const MODEL_TIMEOUT_MS = 120_000

function modelFile(): string {
  return path.join(cacheDir(), 'laughter', 'ced-tiny.onnx')
}

const downloading = sharedJobs<string>()

/** The model's path, downloading it (7 MB) when it is not here yet. Rejects
 *  with words a person can act on. */
export function ensureLaughterModel(): Promise<string> {
  return downloading('model', async () => {
    const file = modelFile()
    const saved = await fs.readFile(file).catch(() => null)
    if (saved && isModel(saved)) return file
    let bytes: Buffer
    try {
      // The first connection to the model's site is sometimes dropped.
      bytes = await download().catch(download)
    } catch (err) {
      const { message, cause } = err as Error
      console.warn('[laughter] model download failed:', message, (cause as Error | undefined)?.message ?? '')
      throw new Error(`The laughter model could not be downloaded (${message}). Check the internet connection and try again.`)
    }
    if (!isModel(bytes)) throw new Error('The laughter model did not arrive intact. Try again.')
    await writeFileAtomic(file, bytes)
    return file
  })
}

async function download(): Promise<Buffer> {
  const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`the server answered ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

function isModel(bytes: Buffer): boolean {
  return createHash('sha256').update(bytes).digest('hex') === MODEL_SHA256
}
