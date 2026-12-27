// Public Whisper transcription API.
//
// Every caller goes through `transcribeFile()`, which picks an engine and a
// device and hides both:
//
//   - whisper.cpp — the bridge for AMD / Intel / Apple GPUs — whenever the
//     user has configured it and both the binary and the model check out.
//     See invokeCpp.ts. There is no switch to flip and no marker file: a
//     bridge that is set up and working is a bridge the user wants used.
//
//   - OpenRouter's Whisper large-v3 — only when the user has chosen it in
//     Settings → Transcription. It never turns itself on, because it sends
//     audio off the computer and costs money. See invokeOpenRouter.ts.
//
//   - faster-whisper otherwise, through a persistent Python worker per device
//     (worker.ts). One process handles every utterance for the server's
//     lifetime: the model loads once, and there is no per-utterance CUDA +
//     cuDNN re-initialisation to crash. The CPU worker is persistent for the
//     same reason. It is the retry fallback in liveQueue.ts, and a fallback
//     that reloads a 3 GB model for every utterance it catches is slower than
//     the failure it is covering for.
//
// Any engine may read the track whole or in pieces cut at its silences
// (pieces.ts). The cloud engine always reads pieces; the local engines do
// when `cutSilence` is on. The cutting and placing is one shared pathway.
//
// Every path returns the same TranscribeResult, so callers need not care
// which one ran. `device` on that result is the device the model actually
// loaded on, which is not always the one that was asked for.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { whisperCppStatus, type WhisperCppStatus } from './whisperCppBridge.js'
import { cloudGpuBucket, gcsJobStore, metadataTokenSource, runPiecesOnCloudGpu, type JobState } from './invokeCloudGpu.js'
import { openRouterKey, readEngineConfig } from './engineConfig.js'
import type { TranscriptionEngineConfig } from '../../../../../shared/contracts/transcriptionEngine.js'
import { getCpuWorker, getGpuWorker, recordEngineInfo } from './worker.js'
import { transcribeInPieces } from './pieces.js'

export { getEngineInfo, isCudaClassError, resetGpuWorker, shutdownWhisperWorkers } from './worker.js'

export type Word = {
  startMs: number
  endMs: number
  text: string
  confidence: number | null
}

export type Segment = {
  startMs: number
  endMs: number
  text: string
  words: Word[]
  confidence: number | null
}

export type TranscribeResult = {
  speakerId: string
  speakerDisplay: string
  durationMs: number
  elapsedMs: number
  model: string
  /** The device the model actually ran on — `cpu` when a CUDA request fell
   *  back, whatever the caller asked for. */
  device: string
  language: string
  segments: Segment[]
  /** What the engine charged for it, when it is one that does. */
  costUsd?: number
}

export type TranscribeProgress = { processedMs: number; durationMs: number }

/** What a request is waiting on. `loading_model` covers both a cold worker
 *  spawn and a queue behind one; `transcribing` means the audio is with the
 *  engine. */
export type TranscribeStage = 'loading_model' | 'transcribing'

export type TranscribeOptions = {
  audio: string
  speakerId?: string
  speakerDisplay?: string
  initialPrompt?: string
  /** faster-whisper's batched decoding. Unset follows the fast-mode switch;
   *  false forces the usual way. */
  fast?: boolean
  model?: string
  device?: 'cuda' | 'cpu'
  computeType?: string
  language?: string
  signal?: AbortSignal
  /** At most once a second while the engine works through the audio. Only
   *  the faster-whisper sidecar reports progress; whisper.cpp runs silent. */
  onProgress?: (p: TranscribeProgress) => void
  onStatus?: (stage: TranscribeStage) => void
}

export type TranscriptionEngine = 'faster-whisper' | 'whisper-cpp' | 'openrouter' | 'cloud-gpu'

/** What the most recent transcription actually ran on. `fallback` is true
 *  when the device differs from the one requested — the sign that a CUDA
 *  install is quietly running on the CPU. */
export type EngineInfo = {
  name: TranscriptionEngine
  model: string
  device: string
  computeType: string
  fallback: boolean
  versions?: Record<string, string>
  cudaDevices?: number
}

/**
 * Decide which transcription engine handles a request.
 *
 * Pure so the policy can be tested without an add-on, a binary or a model on
 * disk — this is the switch that determines what every upload runs through, so
 * "it silently kept using the old engine" needs to be a caught regression
 * rather than a support ticket.
 *
 * The rule is deliberately conservative: whisper.cpp is used ONLY when the
 * add-on is mounted AND the user has configured it AND both the binary and
 * model actually check out. A half-configured bridge falls back rather than
 * failing the run, because a user who is mid-setup should still be able to
 * transcribe.
 */
export function chooseEngine(input: {
  cppAddonLoaded: boolean
  cppConfigured: boolean
  cppBinaryOk: boolean
  cppModelOk: boolean
  /** The user chose the OpenRouter engine. An explicit choice outranks a
   *  bridge that happens to be configured. */
  cloudChosen?: boolean
  /** This Tomes runs in the cloud with a GPU job beside it: that job is its
   *  "local" engine, since the machine itself has no GPU. */
  cloudGpu?: boolean
}): TranscriptionEngine {
  if (input.cloudChosen) return 'openrouter'
  if (input.cloudGpu) return 'cloud-gpu'
  const usable = input.cppAddonLoaded && input.cppConfigured && input.cppBinaryOk && input.cppModelOk
  return usable ? 'whisper-cpp' : 'faster-whisper'
}

/**
 * How long one whisper.cpp probe stays good for.
 *
 * Probing means spawning the user's binary. A session drain hands the queue
 * hundreds of utterances back to back; probing for each would run the binary
 * hundreds of times to learn the same answer, and on a machine that is also
 * transcribing that is not free. Thirty seconds is short enough that a path
 * changed in Settings is picked up within the same sitting.
 */
const CPP_STATUS_TTL_MS = 30_000

let cppStatusCache: { at: number; status: WhisperCppStatus } | undefined
let cppStatusInFlight: Promise<WhisperCppStatus> | undefined

async function cachedWhisperCppStatus(): Promise<WhisperCppStatus> {
  if (cppStatusCache && Date.now() - cppStatusCache.at < CPP_STATUS_TTL_MS) {
    return cppStatusCache.status
  }
  // Coalesce concurrent callers onto one probe; a failed probe is not cached,
  // so the next request tries again rather than remembering a transient fault.
  if (!cppStatusInFlight) {
    cppStatusInFlight = whisperCppStatus()
      .then((status) => {
        cppStatusCache = { at: Date.now(), status }
        return status
      })
      .finally(() => {
        cppStatusInFlight = undefined
      })
  }
  return cppStatusInFlight
}

/** Forget the cached probe, so the next transcription re-reads the bridge's
 *  configuration straight away rather than after the TTL. */
export function invalidateWhisperCppStatus(): void {
  cppStatusCache = undefined
}

async function readConfigSafely(): Promise<TranscriptionEngineConfig | null> {
  try {
    return await readEngineConfig()
  } catch (err) {
    // An unreadable settings file means the user's choice is unknown. Local
    // is the safe answer: it sends nothing anywhere and costs nothing.
    console.warn('[invoke] transcription-engine.json unreadable; using the local engine:', (err as Error).message)
    return null
  }
}

async function resolveEngine(): Promise<{
  engine: TranscriptionEngine
  cppStatus?: WhisperCppStatus
  config: TranscriptionEngineConfig | null
}> {
  const config = await readConfigSafely()
  if (config?.engine === 'openrouter') return { engine: chooseEngine({ cppAddonLoaded: false, cppConfigured: false, cppBinaryOk: false, cppModelOk: false, cloudChosen: true }), config }
  if (cloudGpuBucket()) return { engine: chooseEngine({ cppAddonLoaded: false, cppConfigured: false, cppBinaryOk: false, cppModelOk: false, cloudGpu: true }), config }
  try {
    const s = await cachedWhisperCppStatus()
    const engine = chooseEngine({
      // The bridge is a builtin (server/addons/registry.ts): it mounts on
      // every install, so the only question is whether it is configured and
      // working. There is no loader state to consult.
      cppAddonLoaded: true,
      cppConfigured: s.configured,
      cppBinaryOk: s.binaryOk,
      cppModelOk: s.modelOk,
    })
    return { engine, cppStatus: s, config }
  } catch {
    // A broken bridge must never block transcription outright.
    return { engine: 'faster-whisper', config }
  }
}

/** Resolve the engine against live bridge configuration. */
export async function activeEngine(): Promise<TranscriptionEngine> {
  return (await resolveEngine()).engine
}

/**
 * whisper.cpp has no compute-type flag: the precision is baked into the model
 * file, and the project's own naming puts it in the filename
 * (`ggml-large-v3-q5_0.bin`). A file without a quantisation suffix, which is
 * what the download script produces, is f16.
 */
function ggmlComputeType(modelFile: string): string {
  return modelFile.match(/-(q\d+_(?:\d+|k))\.(?:bin|gguf)$/i)?.[1].toLowerCase() ?? 'f16'
}

export async function transcribeFile(opts: TranscribeOptions): Promise<TranscribeResult> {
  // Single dispatch point for every caller — liveQueue.ts calls this in three
  // places and needs no knowledge of which engine is active.
  const { engine, cppStatus, config } = await resolveEngine()

  if (engine === 'openrouter') {
    const key = await openRouterKey()
    if (!key) throw new Error('Cloud transcription is chosen, but no OpenRouter key is saved. Add one in Settings, or switch Settings → Transcription back to local.')
    const { transcribePieceWithOpenRouter } = await import('./invokeOpenRouter.js')
    let spentUsd = 0
    const result = await transcribeInPieces(
      opts,
      { model: `${config?.cloudModel ?? 'openai/whisper-large-v3'} (OpenRouter)`, device: 'cloud', concurrency: config?.cloudConcurrency ?? 8 },
      (piece, signal) =>
        transcribePieceWithOpenRouter({
          file: piece.file,
          pieceMs: piece.endMs - piece.startMs,
          key,
          model: config?.cloudModel ?? 'openai/whisper-large-v3',
          // English, as the other engines are told, unless Settings says to work it
          // out. Left to guess from a few seconds, the model takes some for
          // another language and sends no word timings.
          language: opts.language ?? config?.cloudLanguage ?? 'en',
          signal,
          onCharge: (usd) => (spentUsd += usd),
        }),
    ).catch((err: Error) => {
      // What was charged before the track failed is still money spent.
      throw Object.assign(err, { costUsd: spentUsd })
    })
    console.log(
      `[invoke] OpenRouter: ${result.pieces.pieces} pieces, ${Math.round(result.pieces.sentMs / 1000)} s of ${Math.round(result.pieces.trackMs / 1000)} s sent, $${result.pieces.costUsd.toFixed(4)}`,
    )
    recordEngineInfo({ name: 'openrouter', model: result.model, device: 'cloud', computeType: 'provider', fallback: false })
    return { ...result, costUsd: result.pieces.costUsd }
  }

  if (engine === 'cloud-gpu') {
    const bucket = cloudGpuBucket()
    if (!bucket) throw new Error('The cloud GPU engine is not set up on this server.')
    const store = gcsJobStore(bucket, cloudGpuToken())
    const model = opts.model ?? 'large-v3'
    const computeType = opts.computeType ?? 'int8_float16'
    const st = await fs.stat(opts.audio)
    const jobKey = [path.resolve(opts.audio), st.size, Math.round(st.mtimeMs), model, computeType, opts.language ?? ''].join('|')
    let lastState: JobState | null = null
    // Recorded up front so the status line never shows an earlier run's engine.
    recordEngineInfo({ name: 'cloud-gpu', model: `${model} (cloud GPU)`, device: 'cloud-gpu', computeType, fallback: false })
    const result = await transcribeInPieces(opts, { model: `${model} (cloud GPU)`, device: 'cloud-gpu', concurrency: 1 }, {
      all: (files, signal, onDone, onStage) =>
        runPiecesOnCloudGpu(files, onDone, {
          store,
          model,
          computeType,
          language: opts.language,
          signal,
          jobKey,
          onPoll: (s) => {
            // Waiting for a machine (or a new one after Spot took the last)
            // reads as starting up; answering pieces reads as transcribing.
            onStage(s.state === 'running' || s.state === 'done' ? 'transcribing' : 'loading_model')
            if (s.state !== lastState) {
              lastState = s.state
              console.log(`[invoke] cloud GPU job: ${s.state} (${s.done}/${s.total})${s.message ? ` ${s.message}` : ''}`)
            }
          },
        }),
    })
    return result
  }

  const cut = config?.cutSilence === true

  if (engine === 'whisper-cpp' && cppStatus) {
    const { transcribeFileWithWhisperCpp } = await import('./invokeCpp.js')
    let result: TranscribeResult
    if (cut) {
      let ran = { model: '', device: '' }
      const pieced = await transcribeInPieces(opts, { model: '', device: '', concurrency: 1 }, async (piece) => {
        const r = await transcribeFileWithWhisperCpp({ ...opts, audio: piece.file, onProgress: undefined }, cppStatus)
        ran = { model: r.model, device: r.device }
        return { segments: r.segments, language: r.language }
      })
      result = { ...pieced, ...ran }
    } else {
      result = await transcribeFileWithWhisperCpp(opts, cppStatus)
    }
    recordEngineInfo({
      name: 'whisper-cpp',
      model: result.model,
      device: result.device,
      computeType: ggmlComputeType(result.model),
      // The user chose this engine and the backend is whatever their build
      // has; there is no requested-versus-actual gap to report.
      fallback: false,
    })
    return result
  }

  const device = opts.device ?? 'cuda'
  const model = opts.model ?? 'large-v3'
  const computeType = opts.computeType ?? (device === 'cuda' ? 'int8_float16' : 'int8')
  const worker = device === 'cuda' ? getGpuWorker(model, computeType) : getCpuWorker(model, computeType)
  // Fast mode is for the graphics card only, and a retry turns it off: what
  // failed once batched is read the usual way.
  const fast = device === 'cuda' && (opts.fast ?? config?.fastMode === true)
  if (!cut) return worker.transcribe({ ...opts, model, computeType, device, fast })
  let ran: { model: string; device: string } = { model, device }
  const result = await transcribeInPieces(opts, { model, device, concurrency: 1 }, async (piece) => {
    const r = await worker.transcribe({ ...opts, audio: piece.file, model, computeType, device, fast, onProgress: undefined })
    ran = { model: r.model, device: r.device }
    return { segments: r.segments, language: r.language }
  })
  return { ...result, model: ran.model, device: ran.device }
}

// One token source for the server's life, so its cache is shared.
let gpuToken: (() => Promise<string>) | undefined
function cloudGpuToken(): () => Promise<string> {
  gpuToken ??= metadataTokenSource()
  return gpuToken
}

const MAX_HINT_CHARS = 800

/** As many distinct names as fit, comma-separated, in the order given. */
function namesWithin(names: string[], start: number, maxChars: number): string {
  const out: string[] = []
  let chars = start
  for (const name of new Set(names.map((n) => n.trim()).filter(Boolean))) {
    const piece = out.length === 0 ? name : `, ${name}`
    if (chars + piece.length > maxChars) break
    out.push(piece)
    chars += piece.length
  }
  return out.join('')
}

/**
 * Build the ~200-token initial prompt that biases Whisper toward the
 * campaign vocabulary. Caller passes pre-deduplicated canonical names.
 * The actual token-count cap is approximated at chars/4 = ~800 chars.
 */
export function buildInitialPrompt(canonicalNames: string[]): string {
  const lead = 'A campaign log featuring characters and places: '
  return `${lead}${namesWithin(canonicalNames, lead.length, MAX_HINT_CHARS)}.`
}
