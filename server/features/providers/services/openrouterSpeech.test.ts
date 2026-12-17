import { describe, expect, it } from 'vitest'
import { normaliseSpeechModels, normaliseSpeechRates } from './openrouterSpeech.js'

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

describe('normaliseSpeechModels', () => {
  it('keeps transcription models and drops free variants', () => {
    expect(
      normaliseSpeechModels({
        data: [
          { id: 'openai/whisper-large-v3', name: 'Whisper', architecture: { output_modalities: ['transcription'] } },
          { id: 'fish-audio/transcribe-2-pro:free', name: 'Free', architecture: { output_modalities: ['transcription'] } },
          { id: 'openai/gpt-audio', name: 'Chat', architecture: { output_modalities: ['text', 'audio'] } },
        ],
      }),
    ).toEqual([{ id: 'openai/whisper-large-v3', name: 'Whisper' }])
  })
})
