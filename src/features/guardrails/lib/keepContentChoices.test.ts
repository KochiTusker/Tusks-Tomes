// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coerceContentChoices, contentChoices, type ContentChoices } from '@shared/engine/guardrails/contentChoices'
import { FAILSAFE_TARGETS } from '@shared/engine/guardrails/failsafeTargets'
import '@/platform/lib/pageRunPorts'
import { takeUpContentChoices } from './keepContentChoices'

const NONE = { harassment: false, hateSpeech: false, sexuallyExplicit: false, dangerousContent: false, strictFraming: false }
const saved: ContentChoices = { guardrails: { ...NONE, strictFraming: true }, redoRefused: true, redoWith: FAILSAFE_TARGETS[1].modelId }

let settings: Record<string, unknown>
let posted: unknown[]
beforeEach(() => {
  localStorage.clear()
  posted = []
  settings = { contentChoices: null }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(JSON.parse(String(init.body)))
    return Response.json(settings)
  }))
})
afterEach(() => vi.unstubAllGlobals())

const choseHere = () => localStorage.setItem('claude_failsafe_enabled', 'true')

describe('what the AI may write, when a page opens', () => {
  it('goes by what Tomes keeps, over what this browser had', async () => {
    choseHere()
    localStorage.setItem('guardrails_settings', JSON.stringify({ ...NONE, harassment: true }))
    settings = { contentChoices: saved }
    await takeUpContentChoices()
    expect(contentChoices()).toEqual(saved)
    expect(posted).toEqual([])
  })

  it('hands over what was chosen in this browser when Tomes has nothing', async () => {
    choseHere()
    await takeUpContentChoices()
    expect(posted).toEqual([{ contentChoices: { guardrails: NONE, redoRefused: true, redoWith: FAILSAFE_TARGETS[0].modelId } }])
  })

  it('saves nothing when nothing was ever chosen', async () => {
    await takeUpContentChoices()
    expect(posted).toEqual([])
  })

  it('puts nothing over a settings file that could not be read', async () => {
    choseHere()
    settings = { contentChoices: null, settingsProblem: 'damaged' }
    await takeUpContentChoices()
    expect(posted).toEqual([])
    expect(contentChoices().redoRefused).toBe(true)
  })

  it('goes on with its own copy when Tomes does not answer', async () => {
    choseHere()
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await takeUpContentChoices()
    expect(contentChoices().redoRefused).toBe(true)
  })

  it('takes a hand-edited file only for what it can mean', () => {
    expect(coerceContentChoices('yes')).toBeNull()
    expect(coerceContentChoices({ guardrails: { harassment: 'yes', hateSpeech: true }, redoRefused: 1, redoWith: 'no-such-model' })).toEqual({
      guardrails: { ...NONE, hateSpeech: true }, redoRefused: false, redoWith: FAILSAFE_TARGETS[0].modelId,
    })
  })
})
