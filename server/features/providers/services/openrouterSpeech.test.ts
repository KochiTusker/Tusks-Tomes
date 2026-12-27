import { afterEach, describe, expect, it, vi } from 'vitest'
import { normaliseSpeechRates, speechModels, usableSpeechModels } from './openrouterSpeech.js'

describe('normaliseSpeechRates', () => {
  it('reads per-second prices as hourly, cheapest first, with Groq minimum', () => {
    const rates = normaliseSpeechRates({
      data: {
        endpoints: [
          { provider_name: 'Groq', pricing: { prompt: '0.0000308333333333', completion: '0' } },
          { provider_name: 'DeepInfra', pricing: { prompt: '0.0000075', completion: '0' } },
        ],
      },
    })
    expect(rates).toEqual([
      { provider: 'DeepInfra', usdPerHour: 0.027, minBilledSeconds: 0 },
      { provider: 'Groq', usdPerHour: 0.111, minBilledSeconds: 10 },
    ])
  })

  it('never guesses a token-priced or oddly-priced rate', () => {
    const rates = normaliseSpeechRates({
      data: {
        endpoints: [
          { provider_name: 'OpenAI', pricing: { prompt: '0.0000025', completion: '0.00001' } },
          { provider_name: 'Azure', pricing: { prompt: '0.1', completion: '0' } },
        ],
      },
    })
    expect(rates.map((r) => r.usdPerHour)).toEqual([null, null])
  })
})

const listed = (id: string, ...endpoints: Array<[string, boolean]>) => ({
  id,
  name: id,
  endpoints: endpoints.map(([provider_name, words]) => ({
    provider_name,
    output_modalities: [
      { type: 'transcription', supported_parameters: words ? { timestamp_granularities: { items: { values: ['word', 'segment'] } } } : {} },
    ],
  })),
})
const kept = (model_id: string, provider_name: string, prompt: string) => ({ model_id, provider_name, pricing: { prompt, completion: '0' } })

describe('usableSpeechModels', () => {
  const usable = usableSpeechModels(
    {
      data: [
        listed('v/words', ['Prime Intellect', true]),
        listed('v/no-words', ['P', false]),
        listed('v/keeps-audio', ['P', true]),
        listed('v/mixed', ['Keeps', true], ['Private', true]),
        listed('v/cheap-one-is-wordless', ['Morph', false], ['DeepInfra', true]),
      ],
    },
    {
      data: [
        kept('v/words', 'PrimeIntellect', '0.0000075'),
        kept('v/no-words', 'P', '0.0000075'),
        kept('v/mixed', 'Private', '0.000025'),
        kept('v/cheap-one-is-wordless', 'Morph', '0.000001'),
        kept('v/cheap-one-is-wordless', 'DeepInfra', '0.000002'),
      ],
    },
  )

  it('keeps only models that time words on a provider that keeps no data', () => {
    expect(usable.map((m) => m.id)).toEqual(['v/words', 'v/mixed'])
  })

  it('prices a model by the providers it can be sent to', () => {
    expect(usable[1].rates).toEqual([{ provider: 'Private', usdPerHour: 0.09, minBilledSeconds: 0 }])
  })
})

describe('asking again', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the last good list when OpenRouter cannot be reached', async () => {
    const answers: Record<string, unknown> = {
      transcriptions: { data: [listed('a/timed', ['One', true])] },
      zdr: { data: [{ model_id: 'a/timed', provider_name: 'One', pricing: { prompt: '0.000005', completion: '0' } }] },
    }
    vi.stubGlobal('fetch', async (url: string) =>
      new Response(JSON.stringify(answers[url.includes('zdr') ? 'zdr' : 'transcriptions'])),
    )
    const first = await speechModels(true)
    expect(first.models.map((m) => m.id)).toEqual(['a/timed'])

    vi.stubGlobal('fetch', async () => {
      throw new Error('offline')
    })
    expect(await speechModels(true)).toEqual(first)
    expect(await speechModels()).toEqual(first)
  })
})
