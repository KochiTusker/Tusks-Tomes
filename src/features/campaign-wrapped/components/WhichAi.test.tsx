// @vitest-environment jsdom
// The AI for Wrapped, changed on its own page: what is saved, and that nothing
// else of Plan & routing changes with it.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const toasts = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
import { ACTIVE_PROVIDER_CHANGED_EVENT } from '@/platform/lib/appEvents'

const KEYS = vi.hoisted(() => ({
  now: [] as object[],
  models: [] as object[],
  quotes: {} as object,
  all: [
    { id: 'gemini-paid', provider: 'gemini', geminiTier: 'paid', label: 'Gemini (Paid)', short: 'Gemini Paid' },
    { id: 'claude-code', provider: 'claudeCode', label: 'Claude Code (your subscription)', short: 'Claude Code' },
    { id: 'openrouter', provider: 'openrouter', label: 'OpenRouter', short: 'OpenRouter' },
  ],
}))
vi.mock('@/features/providers', async (real) => ({
  ...(await real<object>()),
  fetchConfiguredCloudKeyOptions: async () => KEYS.now,
  isLocalProvider: () => false,
  useAvailabilityCache: () => ({ cache: {} }),
  availableModelsFor: () => [{ id: 'opus' }, { id: 'haiku' }],
  getOpenRouterCatalogue: async () => ({ models: KEYS.models }),
}))
vi.mock('@/features/routing', async (real) => ({
  ...(await real<object>()),
  autoResolveSession: async () => ({ phases: { phase4: { phaseTarget: { target: 'cloud' }, ...KEYS.quotes } } }),
  sessionOn: async ({ provider }: { provider: string }) => ({ phases: { phase4: { model: `${provider}-usual` } } }),
}))
import { WhichAi } from './WhichAi'

const SAVED = { version: 3, lastSelectedProvider: 'gemini', geminiTier: 'paid', perPhase: { phase4: { target: 'cloud', cloudProvider: 'gemini' } } }
let routing: Record<string, unknown>
let puts: unknown[]
const changed = vi.fn()
beforeEach(() => {
  routing = { ...SAVED }
  puts = []
  KEYS.now = KEYS.all
  KEYS.models = []
  KEYS.quotes = { cloudProvider: 'gemini', geminiTier: 'paid', model: 'g' }
  changed.mockClear()
  toasts.warning.mockClear()
  window.addEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, changed)
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') puts.push((routing = JSON.parse(String(init.body))))
    return Response.json(init?.method === 'PUT' ? { ...routing, warnings: ['not in the known-models list'] } : routing)
  }))
})
afterEach(() => {
  window.removeEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, changed)
  cleanup()
  vi.unstubAllGlobals()
})
const ai = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'AI for Wrapped' })

it('starts as the same as the quotes, and names what that is', async () => {
  render(<WhichAi looks={0} />)
  expect((await ai()).selectedOptions[0].textContent).toBe('Same as quotes (Gemini Paid)')
  expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull()
  expect(puts).toEqual([])
})

it('changes it at once, model and all, leaves the rest alone, and goes back', async () => {
  render(<WhichAi looks={0} />)
  fireEvent.change(await ai(), { target: { value: 'claude-code' } })
  const model = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Model' })
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(puts).toEqual([{ ...SAVED, wrapped: { target: 'cloud', cloudProvider: 'claudeCode' } }])
  await waitFor(() => expect(model.selectedOptions[0].textContent).toBe('The usual one (claudeCode-usual)'))
  fireEvent.change(model, { target: { value: 'opus' } })
  await waitFor(() => expect(puts.at(-1)).toEqual({ ...SAVED, wrapped: { target: 'cloud', cloudProvider: 'claudeCode', modelId: 'opus' } }))
  fireEvent.change(await ai(), { target: { value: 'quotes' } })
  await waitFor(() => expect(puts.at(-1)).toEqual(SAVED))
})

it('keeps the focus while the arrow keys go through the list, and saves where they end', async () => {
  render(<WhichAi looks={0} />)
  const select = await ai()
  select.focus()
  for (const value of ['gemini-paid', 'claude-code', 'openrouter']) fireEvent.change(select, { target: { value } })
  expect(select.value).toBe('openrouter')
  await waitFor(() => expect(routing.wrapped).toEqual({ target: 'cloud', cloudProvider: 'openrouter' }))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(document.activeElement).toBe(select)
  expect(await ai()).toBe(select)
})

it('puts back what is saved when it could not be changed, and says so', async () => {
  render(<WhichAi looks={0} />)
  const select = await ai()
  const works = fetch
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (init?.method === 'PUT' ? Response.json({ error: 'The disk is full.' }, { status: 500 }) : works(url, init))))
  fireEvent.change(select, { target: { value: 'claude-code' } })
  await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining('The disk is full.')))
  await waitFor(() => expect(select.value).toBe('quotes'))
})

it('takes any OpenRouter model, once it is typed', async () => {
  routing.wrapped = { target: 'cloud', cloudProvider: 'openrouter' }
  render(<WhichAi looks={0} />)
  const model = await screen.findByLabelText<HTMLInputElement>('Model')
  await waitFor(() => expect(model.value).toBe('openrouter-usual'))
  fireEvent.change(model, { target: { value: 'maker/writer' } })
  expect(puts).toEqual([])
  fireEvent.blur(model)
  await waitFor(() => expect(puts).toEqual([{ ...SAVED, wrapped: { target: 'cloud', cloudProvider: 'openrouter', modelId: 'maker/writer' } }]))
})

it.each([
  [{ target: 'cloud', cloudProvider: 'codex' }, 'The one you chose, not connected now'],
  [{ target: 'local', modelId: 'writer:8b' }, 'writer:8b, on your own computer'],
])('keeps showing one that is not in the list (%j)', async (wrapped, said) => {
  routing.wrapped = wrapped
  render(<WhichAi looks={0} />)
  expect((await ai()).selectedOptions[0].textContent).toBe(said)
})

it('is not there while no AI is connected', async () => {
  KEYS.now = []
  const { container } = render(<WhichAi looks={0} />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  expect(container.innerHTML).toBe('')
})

const listed = (id: string) => ({ id, name: id, contextLength: 200_000, maxCompletionTokens: 32_000, supportsStructuredOutputs: true, inputPerM: 1, outputPerM: 2, inputModalities: ['text'], outputModalities: ['text'] })

it('warns about an OpenRouter model that is not known to manage it, and puts a tested one in its place at a press', async () => {
  KEYS.models = [listed('maker/unknown'), listed('z-ai/glm-5.2')]
  routing.wrapped = { target: 'cloud', cloudProvider: 'openrouter', modelId: 'maker/unknown' }
  render(<WhichAi looks={0} />)
  expect((await screen.findByRole('status')).textContent).toContain('maker/unknown hasn’t been tested with Tomes')
  fireEvent.click(screen.getByRole('button', { name: 'z-ai/glm-5.2' }))
  await waitFor(() => expect(routing.wrapped).toEqual({ target: 'cloud', cloudProvider: 'openrouter', modelId: 'z-ai/glm-5.2' }))
  await waitFor(() => expect(changed).toHaveBeenCalled())
  expect(screen.queryByRole('status')).toBeNull()
  expect(toasts.warning).not.toHaveBeenCalled()
})

it('warns while it is the same as the quotes too, and changes only Wrapped', async () => {
  KEYS.models = [listed('maker/unknown'), listed('z-ai/glm-5.2')]
  KEYS.quotes = { cloudProvider: 'openrouter', model: 'maker/unknown' }
  render(<WhichAi looks={0} />)
  await screen.findByRole('status')
  fireEvent.click(screen.getByRole('button', { name: 'z-ai/glm-5.2' }))
  await waitFor(() => expect(routing).toEqual({ ...SAVED, wrapped: { target: 'cloud', cloudProvider: 'openrouter', modelId: 'z-ai/glm-5.2' } }))
})
