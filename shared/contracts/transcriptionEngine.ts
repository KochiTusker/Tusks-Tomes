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
  /** faster-whisper decodes several speech chunks at once. Quicker, at the
   *  cost of more graphics memory and no second try on an unclear chunk. */
  fastMode: boolean
  /** Listen for laughs after a transcription (experimental; see laughter.ts).
   *  Any engine: it runs here, in the transcription add-on's Python. */
  laughter: boolean
  /** OpenRouter requests in flight at once, per track. */
  cloudConcurrency: number
  /** The OpenRouter speech model. It must return word timings; only those
   *  in TESTED_CLOUD_MODELS have passed the timing test. */
  cloudModel: string
  /** What OpenRouter is told is spoken. `auto` tells it nothing: the model
   *  guesses for each piece, which it can get wrong on a short one. */
  cloudLanguage: 'en' | 'auto'
}

export const CLOUD_CONCURRENCY_MIN = 1
export const CLOUD_CONCURRENCY_MAX = 32

export const DEFAULT_TRANSCRIPTION_ENGINE: TranscriptionEngineConfig = {
  version: 1,
  engine: 'local',
  cutSilence: false,
  fastMode: false,
  laughter: false,
  cloudConcurrency: 8,
  cloudModel: 'openai/whisper-large-v3',
  cloudLanguage: 'en',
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

/** Models that work but showed a fault in a trial: what a user should know
 *  before picking one. They are offered only under Show all. */
export const SPEECH_MODEL_CAUTIONS: Readonly<Record<string, string>> = {
  'qwen/qwen3-asr-0.6b': 'In our test of an English session, this model wrote some lines in Chinese.',
}

/** A model's cheapest hourly price; Infinity when none is plainly per hour. */
export function hourlyFrom(m: SpeechModel | undefined): number {
  return m?.rates.find((r) => r.usdPerHour !== null)?.usdPerHour ?? Infinity
}

/** The models in the order Settings lists them (the default, then cheapest
 *  first), and which of them it shows before Show all: the default, models that
 *  passed the timing test, models cheaper than the default (price is the one
 *  gain the feed can show) and the saved choice. A model with a caution is
 *  not among them unless it is the saved choice. */
export function rankSpeechModels(usable: SpeechModel[], saved: string): { all: SpeechModel[]; picks: SpeechModel[] } {
  const standard = DEFAULT_TRANSCRIPTION_ENGINE.cloudModel
  const bar = hourlyFrom(usable.find((m) => m.id === standard))
  const rank = (m: SpeechModel): number => (m.id === standard ? -1 : hourlyFrom(m))
  const all = [...usable].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  // With the default missing there is no price to compare with: show them all.
  const recommended = (m: SpeechModel): boolean =>
    !(m.id in SPEECH_MODEL_CAUTIONS) &&
    (bar === Infinity || m.id === standard || TESTED_CLOUD_MODELS.includes(m.id) || hourlyFrom(m) < bar)
  const picks = all.filter((m) => m.id === saved || recommended(m))
  return { all, picks }
}

export type TranscriptionEngineStatus = {
  config: TranscriptionEngineConfig
  /** This Tomes runs in the cloud with a GPU job beside it, which then does
   *  the "local" transcription. */
  cloudGpu: boolean
  key: { state: CloudKeyState; message: string }
  /** Every speech model Tomes can use, with live rates per provider.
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

/** What the upload panel says before Start. The measure covers the tracks
 *  measured so far; the lengths are known from the upload. */
export type SpeechEstimate = SpeechMeasure & {
  totalTracks: number
  /** Length of the recording: the players' tracks run side by side. */
  recordingMs: number
  /** Every track's audio, measured or not. */
  allTrackMs: number
  players: number
  /** How fast the chosen engine last ran here, in seconds of track audio per
   *  second of work. Null until it has transcribed something to go by. */
  pace: number | null
}

/** Cost of one rate for a measured session: sending whole tracks (cut only
 *  into the 45 s requests the API forces) against sending speech pieces. */
export function priceSession(m: SpeechMeasure, rate: SpeechRate): { wholeUsd: number; piecesUsd: number } | null {
  if (rate.usdPerHour === null) return null
  const perMs = rate.usdPerHour / 3_600_000
  const piecesMs = rate.minBilledSeconds > 0 ? (m.billedMsAtMinimum[String(rate.minBilledSeconds)] ?? m.sentMs) : m.sentMs
  return { wholeUsd: m.trackMs * perMs, piecesUsd: piecesMs * perMs }
}
