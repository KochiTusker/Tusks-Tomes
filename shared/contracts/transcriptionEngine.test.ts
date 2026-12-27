import { describe, expect, it } from 'vitest'
import { rankSpeechModels } from './transcriptionEngine.js'

const model = (id: string, usdPerHour: number | null) => ({ id, name: id, rates: [{ provider: 'P', usdPerHour, minBilledSeconds: 0 }] })
const usable = [
  model('v/dear', 0.09),
  model('v/same', 0.027),
  model('v/unpriced', null),
  model('v/cheap', 0.012),
  model('openai/whisper-large-v3', 0.027),
]
const ids = (list: Array<{ id: string }>) => list.map((m) => m.id)

describe('rankSpeechModels', () => {
  it('shows the default, then only what is cheaper', () => {
    expect(ids(rankSpeechModels(usable, 'openai/whisper-large-v3').picks)).toEqual(['openai/whisper-large-v3', 'v/cheap'])
  })

  it('keeps every usable model behind Show all, so a newer dearer one is never lost', () => {
    expect(ids(rankSpeechModels(usable, '').all)).toEqual(['openai/whisper-large-v3', 'v/cheap', 'v/same', 'v/dear', 'v/unpriced'])
  })

  it('keeps the saved choice in view', () => {
    expect(ids(rankSpeechModels(usable, 'v/dear').picks)).toEqual(['openai/whisper-large-v3', 'v/cheap', 'v/dear'])
  })

  it('shows everything when the default is missing, having no price to compare with', () => {
    const without = usable.filter((m) => m.id !== 'openai/whisper-large-v3')
    expect(rankSpeechModels(without, '').picks).toHaveLength(without.length)
  })

  it('keeps a model with a known fault behind Show all, unless it is the saved choice', () => {
    const faulty = model('qwen/qwen3-asr-0.6b', 0.012)
    const list = [...usable, faulty]
    expect(ids(rankSpeechModels(list, '').picks)).not.toContain(faulty.id)
    expect(ids(rankSpeechModels(list, '').all)).toContain(faulty.id)
    expect(ids(rankSpeechModels(list, faulty.id).picks)).toContain(faulty.id)
  })
})
