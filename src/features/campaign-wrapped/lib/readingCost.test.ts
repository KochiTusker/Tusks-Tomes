// Which AI it says will read, and who pays for that.

import { beforeEach, expect, it, vi } from 'vitest'

const now = vi.hoisted(() => ({ phase4: {} as object | null, own: null as object | null, connected: [] as object[], local: false, signedIn: [] as string[] }))
vi.mock('@/features/providers', () => ({ buildLiveRateResolver: () => null, getOpenRouterCatalogue: async () => ({ models: [] }), isLocalProvider: () => now.local, fetchConfiguredCloudKeyOptions: async () => now.connected }))
const on = (phase4: object | null) => phase4 && { phases: { phase4: { phaseTarget: { target: 'cloud' }, ...phase4 } } }
vi.mock('@/features/routing', () => ({ autoResolveSession: async () => on(now.phase4), wrappedSession: async () => on(now.own), sessionOn: vi.fn() }))
import { readingCost } from './readingCost'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(String(url) === '/api/providers' ? { configured: [], signedIn: now.signedIn } : {})))
  Object.assign(now, { own: null, connected: [], local: false, signedIn: ['claudeCode', 'codex'] })
})

it.each([
  [{ cloudProvider: 'claudeCode', model: 'opus' }, /^It uses your Claude plan through Claude Code \(opus\), about as much as/],
  [{ cloudProvider: 'codex', model: 'default' }, /^It uses your ChatGPT plan through Codex, about as much as/],
  [{ cloudProvider: 'gemini', geminiTier: 'paid', model: 'gemini-4-hydrogen' }, /^It uses Gemini on your paid key \(gemini-4-hydrogen\), and costs about \$\d+\.\d\d\.$/],
  [{ cloudProvider: 'openrouter', model: 'maker/writer' }, /^It uses OpenRouter on your API key \(maker\/writer\), and costs about \$\d+\.\d\d\.$/],
  [{ cloudProvider: 'gemini', geminiTier: 'free', model: 'gemini-3.8-flash' }, /^It uses your free Gemini key, which costs nothing\./],
])('names the AI and whose plan or key it is (%j)', async (phase4, said) => {
  now.phase4 = phase4
  expect((await readingCost(150_000)).said).toMatch(said)
})

it.each([
  ['claudeCode', 'Claude Code'],
  ['codex', 'Codex'],
])('does not call %s a plan when nobody is signed in to one', async (cloudProvider, name) => {
  Object.assign(now, { phase4: { cloudProvider, model: 'default' }, signedIn: [] })
  expect((await readingCost(150_000)).said).toBe(`It uses ${name}, which is not signed in with a plan, so this may stop, or be charged by use.`)
})

it('says so when there is none', async () => {
  now.phase4 = null
  expect(await readingCost(150_000)).toMatchObject({ ready: false })
})

it.each([false, true])('goes by the AI chosen for Campaign Wrapped alone, and only while it is connected (quotes on this computer: %j)', async (local) => {
  Object.assign(now, { phase4: { cloudProvider: 'openrouter', model: 'maker/writer' }, own: { cloudProvider: 'claudeCode', model: 'opus' }, connected: [{ provider: 'claudeCode' }], local })
  expect(await readingCost(150_000)).toMatchObject({ ready: true, said: expect.stringMatching(/^It uses your Claude plan through Claude Code/), price: { paidBy: [] } })
  now.connected = [{ provider: 'openrouter' }]
  expect(await readingCost(150_000)).toMatchObject({ ready: false, gone: 'Claude Code' })
})

it('takes no key of the other kind for the one that was chosen', async () => {
  Object.assign(now, { own: { cloudProvider: 'gemini', geminiTier: 'free', model: 'gemini-3.8-flash' }, connected: [{ provider: 'gemini', geminiTier: 'paid' }] })
  expect(await readingCost(150_000)).toMatchObject({ ready: false, gone: 'Gemini' })
})
