/** @vitest-environment jsdom */
// Whatever the user has connected does the page's own jobs too: never Gemini
// unless Gemini is what they chose.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chosenAi } from './chosenAi.js'

const models = (id: string) => Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`phase${n}Model`, `${id}-${n}`]))
let saved: unknown[]

function connect(configured: string[], routing: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') saved.push(url)
    if (url === '/api/providers') return Response.json({ configured, hasFallback: { gemini: false } })
    if (url === '/api/profiles') {
      return Response.json({ version: 1, profiles: { gemini: models('gemini'), openrouter: models('openrouter'), claudeCode: models('claudeCode'), codex: models('codex') } })
    }
    if (url === '/api/routing') return Response.json({ version: 3, lastSelectedProvider: null, ...routing })
    return Response.json({})
  }))
}

beforeEach(() => {
  saved = []
  localStorage.clear()
})
afterEach(() => void vi.unstubAllGlobals())

describe('chosenAi', () => {
  it.each(['openrouter', 'claudeCode', 'codex', 'gemini'])('is %s when that is the only one connected, and saves nothing', async (id) => {
    connect([id])
    const ai = await chosenAi()
    expect(ai).toMatchObject({ provider: { name: id }, cloudProvider: id, model: `${id}-3`, isLocal: false })
    expect(saved).toEqual([])
  })

  it('is the one chosen for writing the chronicle when several are connected', async () => {
    connect(['gemini', 'openrouter', 'claudeCode'], {
      lastSelectedProvider: 'gemini',
      perPhase: { phase3: { target: 'cloud', cloudProvider: 'claudeCode', modelId: 'opus' } },
    })
    expect(await chosenAi()).toMatchObject({ provider: { name: 'claudeCode' }, model: 'opus' })
  })

  it('is the model on this computer when that writes the chronicle', async () => {
    connect(['openrouter'], { perPhase: { phase3: { target: 'local', modelId: 'local-model-alpha' } } })
    expect(await chosenAi()).toMatchObject({ provider: { name: 'local' }, model: 'local-model-alpha', isLocal: true })
  })

  it('says in plain words that none is connected', async () => {
    connect([])
    await expect(chosenAi()).rejects.toThrow('No AI is connected yet')
  })
})
