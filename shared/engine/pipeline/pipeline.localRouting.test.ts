/** @vitest-environment jsdom */
//
// Each phase's instructions follow the model routed to THAT phase. A run mixes
// cloud and local phases, so "is this local?" is answered per phase and never
// by an app-wide setting.

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Req = { userPrompt: string; cacheablePrefix?: string; model: string }
const fake = vi.hoisted(() => ({
  local: [] as Req[],
  cloud: [] as Req[],
}))

vi.mock('../providers/providers/index.js', async () => {
  const actual = await vi.importActual<typeof import('../providers/providers/index.js')>('../providers/providers/index.js')
  const recording = (name: string, into: Req[]) => ({
    name,
    generate: async (req: Req) => {
      into.push(req)
      return { text: name === 'local' ? 'Local prose.' : 'Cloud prose.', usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 } }
    },
  })
  return {
    ...actual,
    ensureProvidersInitialized: async () => undefined,
    getCloudProvider: () => recording('gemini', fake.cloud),
    localInstanceProvider: () => recording('local', fake.local),
  }
})

import { runPhase2, runPhase3, runPhase5Polish } from './pipeline.js'
import { isLocalTarget } from './phaseModel.js'

const LOCAL = { target: 'local' as const, modelId: 'mistral:latest' }
const CLOUD = { target: 'cloud' as const }
const callbacks = { onEvent: () => {} }
const GROUNDED = '(PC-Alpha) We ride for Ashenvale at first light.'
const RAW = '(PC-Alpha) We ride for Ashen Vail at first light.'
const local = { phaseTarget: LOCAL, model: LOCAL.modelId }
const cloud = { phaseTarget: CLOUD, model: 'gemini-2.5-pro', cloudProvider: 'gemini' as const, geminiTier: 'paid' as const }

const audit = (route: typeof local | typeof cloud) =>
  runPhase2({ rawTranscript: RAW, groundedTranscript: GROUNDED, kb: [], callbacks, ...route })
const chronicle = (route: typeof local | typeof cloud) =>
  runPhase3({
    groundedTranscript: GROUNDED,
    dmQuestions: [],
    dmAnswers: {},
    kb: [],
    callbacks,
    personaTemplates: { cloud: 'CLOUD PERSONA {groundedChunk}', local: 'LOCAL PERSONA {groundedChunk}' },
    ...route,
  })

beforeEach(() => {
  localStorage.clear()
  fake.local.length = 0
  fake.cloud.length = 0
})

describe('a phase routed to a local model', () => {
  it('audits with the local instructions', async () => {
    await audit(local)
    expect(fake.cloud).toHaveLength(0)
    expect(fake.local[0].userPrompt).toContain('smaller, less-confident model')
  })

  it('writes the chronicle with the local persona template', async () => {
    await chronicle(local)
    expect(fake.cloud).toHaveLength(0)
    expect(fake.local[0].userPrompt).toContain('LOCAL PERSONA')
  })

  it('polishes the chronicle on that same model', async () => {
    const out = await runPhase5Polish({ chronicle: 'Rough prose.', kb: [], callbacks, ...local })
    expect(out).toBe('Local prose.')
    expect(fake.cloud).toHaveLength(0)
    expect(fake.local.map((r) => r.model)).toEqual([LOCAL.modelId])
  })
})

describe('a stored legacy local provider with no routed target', () => {
  it('keeps the local instructions, as the call still goes to that local model', async () => {
    localStorage.setItem('provider_settings', JSON.stringify({ providerId: 'ollama', proModel: 'm', flashModel: 'm' }))
    expect(isLocalTarget(undefined)).toBe(true)
    expect(isLocalTarget(CLOUD)).toBe(false)
    expect(isLocalTarget(undefined, 'gemini')).toBe(false)
  })
})

describe('a phase routed to the cloud', () => {
  it('audits with the cloud instructions', async () => {
    await audit(cloud)
    expect(fake.local).toHaveLength(0)
    expect(fake.cloud[0].userPrompt).not.toContain('smaller, less-confident model')
  })

  it('writes the chronicle with the cloud persona template', async () => {
    await chronicle(cloud)
    expect(fake.local).toHaveLength(0)
    expect(`${fake.cloud[0].cacheablePrefix ?? ''}${fake.cloud[0].userPrompt}`).toContain('CLOUD PERSONA')
  })

  it('leaves the chronicle unpolished, with no call', async () => {
    const out = await runPhase5Polish({ chronicle: 'Rough prose.', kb: [], callbacks, ...cloud })
    expect(out).toBe('Rough prose.')
    expect(fake.local).toHaveLength(0)
    expect(fake.cloud).toHaveLength(0)
  })
})
