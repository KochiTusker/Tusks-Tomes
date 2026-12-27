// OpenRouter's speech-to-text models that Tomes can use, and what they cost.
//
// The sibling of openrouterCatalogue.ts for audio. A model is usable only if a
// provider of it both times each word (Tomes orders the players' lines by
// those times) and keeps no data (every request demands that, so any other
// provider would refuse it). Two public lists answer this, no key needed:
// `/audio/transcriptions/models` says what each provider accepts, and
// `/endpoints/zdr` names the zero-retention endpoints with their prices.
//
// UNITS. For speech models the endpoint's `prompt` price is per second of
// audio on the duration-priced ones (Whisper on DeepInfra reads 0.0000075,
// which is DeepInfra's published $0.027 an hour). Some models are priced per
// token instead (they also carry a completion price), and a few use units the
// feed does not name. Only a rate that is plainly per second is turned into a
// per-hour figure; anything else is listed with `usdPerHour: null`, so the
// app never shows a cost it had to guess.

import {
  type SpeechModel,
  type SpeechRate,
} from '../../../../shared/contracts/transcriptionEngine.js'

const API = 'https://openrouter.ai/api/v1'
const TTL_MS = 6 * 60 * 60_000

/** Per-request minimums the providers publish. A short piece is billed as
 *  this long. */
export const MIN_BILLED_SECONDS: Record<string, number> = {
  Groq: 10,
}

/** Endpoint rows → rates, cheapest first, unknowns last. Pure. */
export function normaliseSpeechRates(body: unknown): SpeechRate[] {
  const endpoints = ((body as { data?: { endpoints?: unknown } })?.data?.endpoints ?? []) as Array<{
    provider_name?: unknown
    pricing?: { prompt?: unknown; completion?: unknown }
  }>
  const out: SpeechRate[] = []
  for (const e of endpoints) {
    if (typeof e.provider_name !== 'string' || !e.provider_name) continue
    const perSecond = Number(e.pricing?.prompt)
    const completion = Number(e.pricing?.completion ?? 0)
    const perHour = perSecond * 3600
    // Per second: no output price, and an hourly figure in a plausible band.
    const plain = Number.isFinite(perHour) && perHour > 0 && perHour <= 10 && !(completion > 0)
    out.push({
      provider: e.provider_name,
      usdPerHour: plain ? Math.round(perHour * 10_000) / 10_000 : null,
      minBilledSeconds: MIN_BILLED_SECONDS[e.provider_name] ?? 0,
    })
  }
  return out.sort((a, b) => (a.usdPerHour ?? Infinity) - (b.usdPerHour ?? Infinity))
}

type ListedModel = {
  id?: unknown
  name?: unknown
  endpoints?: Array<{
    provider_name?: unknown
    output_modalities?: Array<{ type?: unknown; supported_parameters?: { timestamp_granularities?: { items?: { values?: unknown } } } }>
  }>
}
type ZdrEndpoint = { model_id?: unknown; provider_name?: unknown; pricing?: { prompt?: unknown; completion?: unknown } }

/** The two lists spell some providers differently ("Prime Intellect",
 *  "PrimeIntellect"). */
const providerKey = (name: unknown): string => String(name).replace(/\s+/g, '').toLowerCase()

function timesWords(endpoint: NonNullable<ListedModel['endpoints']>[number]): boolean {
  return (endpoint.output_modalities ?? []).some((o) => {
    const values = o.supported_parameters?.timestamp_granularities?.items?.values
    return o.type === 'transcription' && Array.isArray(values) && values.includes('word')
  })
}

/** The models Tomes can use, priced by their zero-retention providers. A model
 *  whose cheapest such provider doesn't time words is left out: pieces are
 *  routed by price, so each would be sent there first and paid for twice. Pure. */
export function usableSpeechModels(listed: unknown, zeroRetention: unknown): SpeechModel[] {
  const models = ((listed as { data?: unknown })?.data ?? []) as ListedModel[]
  const zdr = ((zeroRetention as { data?: unknown })?.data ?? []) as ZdrEndpoint[]
  const out: SpeechModel[] = []
  for (const m of models) {
    if (typeof m.id !== 'string' || !m.id) continue
    const wordTimed = new Set((m.endpoints ?? []).filter(timesWords).map((e) => providerKey(e.provider_name)))
    const private_ = zdr.filter((e) => e.model_id === m.id)
    const rates = normaliseSpeechRates({ data: { endpoints: private_ } })
    if (!rates.length || !wordTimed.has(providerKey(rates[0].provider))) continue
    out.push({
      id: m.id,
      name: typeof m.name === 'string' ? m.name : m.id,
      rates: rates.filter((r) => wordTimed.has(providerKey(r.provider))),
    })
  }
  return out
}

/** Whisper large-v3's rates as checked on 2026-12-17, for when OpenRouter
 *  cannot be reached. Only the model the engine has been proven with. */
export const FALLBACK_SPEECH_MODELS: SpeechModel[] = [
  {
    id: 'openai/whisper-large-v3',
    name: 'OpenAI: Whisper Large V3',
    rates: [
      { provider: 'DeepInfra', usdPerHour: 0.027, minBilledSeconds: 0 },
      { provider: 'Together', usdPerHour: 0.09, minBilledSeconds: 0 },
      { provider: 'Groq', usdPerHour: 0.111, minBilledSeconds: 10 },
    ],
  },
]

let cache: { at: number; models: SpeechModel[] } | undefined
/** When OpenRouter could not be reached: the built-in list, for a few minutes,
 *  so an offline computer does not wait on the timeout every time. */
let fallbackSince: number | undefined
const FALLBACK_TTL_MS = 5 * 60_000
let inFlight: Promise<{ models: SpeechModel[]; fallback: boolean }> | undefined

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return res.json()
}

/** Every usable speech model with its providers' live rates. `fresh` asks
 *  OpenRouter again, for Check again. */
export function speechModels(fresh = false): Promise<{ models: SpeechModel[]; fallback: boolean }> {
  if (fresh) fallbackSince = undefined
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return Promise.resolve({ models: cache.models, fallback: false })
  if (fallbackSince !== undefined && Date.now() - fallbackSince < FALLBACK_TTL_MS) {
    return Promise.resolve({ models: FALLBACK_SPEECH_MODELS, fallback: true })
  }
  inFlight ??= (async () => {
    try {
      const [listed, zeroRetention] = await Promise.all([
        fetchJson(`${API}/audio/transcriptions/models`),
        fetchJson(`${API}/endpoints/zdr`),
      ])
      const models = usableSpeechModels(listed, zeroRetention)
      if (models.length === 0) throw new Error('no usable speech models listed')
      cache = { at: Date.now(), models }
      fallbackSince = undefined
      return { models, fallback: false }
    } catch {
      // The last good list beats the built-in one. Ask again in a few minutes.
      if (cache) {
        cache.at = Date.now() - TTL_MS + FALLBACK_TTL_MS
        return { models: cache.models, fallback: false }
      }
      fallbackSince = Date.now()
      return { models: FALLBACK_SPEECH_MODELS, fallback: true }
    } finally {
      inFlight = undefined
    }
  })()
  return inFlight
}
