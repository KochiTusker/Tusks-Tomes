// @vitest-environment jsdom
// Campaign Wrapped's own AI in Plan & routing: the same as the quotes until one
// is picked, and what is saved then.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CloudKeyOption } from '@/features/providers'
import type { PhaseRouteEntry } from '@shared/engine/routing/routing'
import type { PhaseOption } from '../lib/phaseOptions'
import { WrappedRoutingRow } from './WrappedRoutingRow'

const settings = vi.hoisted(() => ({ campaignWrapped: true }))
vi.mock('@/platform/hooks/useSettingOn', () => ({ useSavedSettings: () => settings }))

const KEYS = [
  { id: 'gemini-paid', provider: 'gemini', geminiTier: 'paid', short: 'Gemini Paid' },
  { id: 'gemini-free', provider: 'gemini', geminiTier: 'free', short: 'Gemini Free' },
  { id: 'claude-code', provider: 'claudeCode', short: 'Claude Code' },
] as CloudKeyOption[]
const option = (key: string, provider: PhaseOption['provider'], modelId: string, more = {}): PhaseOption => ({ key, provider, modelId, providerLabel: provider, connection: provider, vendor: provider, grade: 'untested', cost: null, pickRank: 0, tested: false, mature: false, ...more }) as PhaseOption
const OPTIONS = [
  option('cloud:gemini-paid:gemini-3.8-flash', 'gemini', 'gemini-3.8-flash'),
  option('cloud:gemini-free:gemini-3.8-flash', 'gemini', 'gemini-3.8-flash', { providerLabel: 'free key' }),
  option('cloud:claude-code:opus', 'claudeCode', 'opus'),
  option('local:http://here:writer', 'local', 'writer', { baseUrl: 'http://here' }),
]
const onChange = vi.fn()
const row = (entry?: PhaseRouteEntry, open = false) => (
  <WrappedRoutingRow entry={entry} quotes="OpenRouter" options={OPTIONS} cloudKeyOptions={KEYS} cannotWrite={() => false} open={open} onToggle={() => {}} onChange={onChange} />
)
beforeEach(() => {
  settings.campaignWrapped = true
  onChange.mockClear()
})
afterEach(cleanup)

it('starts as the same as the quotes, and says which AI that is', () => {
  const { container } = render(row())
  expect(container.textContent).toMatch(/Campaign Wrapped.*Same as quotes.*Same as quotesOpenRouter/)
  expect(container.textContent).toContain('The price is on the Wrapped page')
})

it.each([
  ['opus', 0, { target: 'cloud', cloudProvider: 'claudeCode', geminiTier: undefined, modelId: 'opus' }],
  ['gemini-3.8-flash', 0, { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'paid', modelId: 'gemini-3.8-flash' }],
  // The free key's, not the first key there is.
  ['gemini-3.8-flash', 1, { target: 'cloud', cloudProvider: 'gemini', geminiTier: 'free', modelId: 'gemini-3.8-flash' }],
  ['writer', 0, { target: 'local', modelId: 'writer', baseUrl: 'http://here' }],
])('saves what is picked, on the key it was listed under (%s, %i)', (model, at, saved) => {
  render(row(undefined, true))
  fireEvent.change(screen.getByPlaceholderText(/^Search/), { target: { value: model } })
  fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${model}`) })[at])
  expect(onChange).toHaveBeenCalledWith(saved)
})

it('says which key or plan a choice is on, that it is gone, and goes back to the quotes', () => {
  const { container, rerender } = render(row({ target: 'cloud', cloudProvider: 'gemini', geminiTier: 'free', modelId: 'gemini-3.8-flash' }))
  expect(container.textContent).toContain('gemini-3.8-flashGemini Free')
  rerender(row({ target: 'cloud', cloudProvider: 'openrouter', modelId: 'maker/writer' }))
  expect(container.textContent).toContain('maker/writernot connected')
  fireEvent.click(screen.getByRole('button', { name: 'Same as quotes' }))
  expect(onChange).toHaveBeenCalledWith(undefined)
})

it('is not there without Campaign Wrapped, unless one was chosen', () => {
  settings.campaignWrapped = false
  const { container, rerender } = render(row())
  expect(container.innerHTML).toBe('')
  rerender(row({ target: 'cloud', cloudProvider: 'claudeCode', modelId: 'opus' }))
  expect(container.innerHTML).not.toBe('')
})
