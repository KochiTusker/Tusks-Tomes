// Which engine transcribes uploaded audio, and whether tracks are cut at
// their silences first. Read by the server's dispatcher and by Settings and
// the upload panel.

export type TranscriptionEngineChoice = 'local' | 'openrouter'

export type TranscriptionEngineConfig = {
  version: 1
  /** `local` runs faster-whisper (or the whisper.cpp bridge when one is set
   *  up). `openrouter` sends the speech, and only the speech, to OpenRouter's
   *  Whisper large-v3. */
  engine: TranscriptionEngineChoice
  /** Cut each track into pieces at its silences before the local engines
   *  read it. The OpenRouter engine always cuts: it cannot take a whole
   *  track. Off until the side-by-side comparison proves the local result
   *  unchanged. */
  cutSilence: boolean
  /** OpenRouter requests in flight at once, per track. */
  cloudConcurrency: number
  /** The OpenRouter speech model. Any can be chosen; only those in
   *  TESTED_CLOUD_MODELS are recommended. It must return word timings. */
  cloudModel: string
}

export const CLOUD_CONCURRENCY_MIN = 1
export const CLOUD_CONCURRENCY_MAX = 32

export const DEFAULT_TRANSCRIPTION_ENGINE: TranscriptionEngineConfig = {
  version: 1,
  engine: 'local',
  cutSilence: false,
  cloudConcurrency: 8,
  cloudModel: 'openai/whisper-large-v3',
}

/** Is the OpenRouter key one this engine can bill against? */
export type CloudKeyState =
  /** Not asked: the local engine is chosen and nobody has asked to see the
   *  cloud option, so nothing has been sent to OpenRouter. */
  | 'unchecked'
  /** No OpenRouter key saved in Settings. */
  | 'missing'
  /** OpenRouter refused the key. */
  | 'invalid'
  /** A free-tier key: no credit has ever been bought, and Whisper is paid. */
  | 'no-credit'
  /** The key's own spending limit, or a budget on it, is used up. */
  | 'limit-reached'
  | 'ok'
  /** OpenRouter could not be reached to check. */
  | 'unknown'

/** One provider's price for a speech model. */
export type SpeechRate = {
  provider: string
  /** US dollars per hour of audio; null when OpenRouter's feed does not
   *  say plainly that the price is per second, so no cost is guessed. */
  usdPerHour: number | null
  /** A request shorter than this is billed as this long (Groq: 10 s). */
  minBilledSeconds: number
}

export type SpeechModel = { id: string; name: string; rates: SpeechRate[] }

/** Models whose timing has been checked against known truth with the
 *  Tomes bench (engineering/tools/transcribe-bench.ts). Others can be
 *  chosen, but are not recommended until they pass it. */
export const TESTED_CLOUD_MODELS: readonly string[] = ['openai/whisper-large-v3']

export type TranscriptionEngineStatus = {
  config: TranscriptionEngineConfig
  /** This Tomes runs in the cloud with a GPU job beside it, which then does
   *  the "local" transcription. */
  cloudGpu: boolean
  key: { state: CloudKeyState; message: string }
  /** Every speech model OpenRouter lists, with live rates per provider.
   *  Empty while the key is 'unchecked'. */
  models: SpeechModel[]
  /** True when the list is the built-in fallback, not today's. */
  modelsFallback: boolean
}

/** What a session's audio is, as the level analyser measured it. */
export type SpeechMeasure = {
  tracks: number
  /** All track audio, silence included. */
  trackMs: number
  /** The speech pieces, cushions included: what would be sent. */
  sentMs: number
  pieces: number
  /** Audio billed when every piece shorter than N seconds is billed as N,
   *  for the minimums in use (keyed by N). */
  billedMsAtMinimum: Record<string, number>
}

/** Cost of one rate for a measured session: sending whole tracks (cut only
 *  into the 45 s requests the API forces) against sending speech pieces. */
export function priceSession(m: SpeechMeasure, rate: SpeechRate): { wholeUsd: number; piecesUsd: number } | null {
  if (rate.usdPerHour === null) return null
  const perMs = rate.usdPerHour / 3_600_000
  const piecesMs = rate.minBilledSeconds > 0 ? (m.billedMsAtMinimum[String(rate.minBilledSeconds)] ?? m.sentMs) : m.sentMs
  return { wholeUsd: m.trackMs * perMs, piecesUsd: piecesMs * perMs }
}
