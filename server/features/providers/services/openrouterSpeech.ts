// OpenRouter's speech-to-text models and what each provider charges.
//
// The sibling of openrouterCatalogue.ts for audio. OpenRouter leaves its
// transcription models out of the plain /models list; they are served with
// `?output_modalities=transcription`, and the price per provider comes from
// each model's /endpoints list. Both are public: no key is needed to read
// them, so Tomes can price a session before the user has paid for anything.
//
// UNITS. For speech models the endpoint's `prompt` price is per second of
// audio on the duration-priced ones (Whisper on DeepInfra reads 0.0000075,
// which is DeepInfra's published $0.027 an hour). Some models are priced per
// token instead (they also carry a completion price), and a few use units the
// feed does not name. Only a rate that is plainly per second is turned into a
// per-hour figure; anything else is listed with `usdPerHour: null`, so the
// app never shows a cost it had to guess.

import type { SpeechModel, SpeechRate } from '../../../../shared/contracts/transcriptionEngine.js'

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

/** The transcription model list → ids and names. Pure. */
export function normaliseSpeechModels(body: unknown): Array<{ id: string; name: string }> {
  const rows = ((body as { data?: unknown })?.data ?? []) as Array<{ id?: unknown; name?: unknown; architecture?: { output_modalities?: unknown } }>
  return rows
    .filter((r) => typeof r.id === 'string' && r.id && !r.id.endsWith(':free'))
    .filter((r) => !Array.isArray(r.architecture?.output_modalities) || r.architecture!.output_modalities.includes('transcription'))
    .map((r) => ({ id: r.id as string, name: typeof r.name === 'string' ? r.name : (r.id as string) }))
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

/** Every speech model with its providers' live rates. */
export function speechModels(): Promise<{ models: SpeechModel[]; fallback: boolean }> {
  if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve({ models: cache.models, fallback: false })
  if (fallbackSince !== undefined && Date.now() - fallbackSince < FALLBACK_TTL_MS) {
    return Promise.resolve({ models: FALLBACK_SPEECH_MODELS, fallback: true })
  }
  inFlight ??= (async () => {
    try {
      const list = normaliseSpeechModels(await fetchJson(`${API}/models?output_modalities=transcription`))
      const models: SpeechModel[] = []
      // A handful at a time: forty lookups at once is rude to a public API.
      for (let i = 0; i < list.length; i += 8) {
        const batch = await Promise.all(
          list.slice(i, i + 8).map(async (m) => {
            try {
              return { ...m, rates: normaliseSpeechRates(await fetchJson(`${API}/models/${m.id}/endpoints`)) }
            } catch {
              return { ...m, rates: [] }
            }
          }),
        )
        models.push(...batch)
      }
      if (models.length === 0) throw new Error('no speech models listed')
      cache = { at: Date.now(), models }
      fallbackSince = undefined
      return { models, fallback: false }
    } catch {
      fallbackSince = Date.now()
      return { models: FALLBACK_SPEECH_MODELS, fallback: true }
    } finally {
      inFlight = undefined
    }
  })()
  return inFlight
}
