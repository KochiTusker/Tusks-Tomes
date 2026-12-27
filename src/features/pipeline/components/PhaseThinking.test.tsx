/** @vitest-environment jsdom */
// Gemini thinks unless it is told not to, so a box nobody has touched is ticked.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const saved = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, changes: [] as unknown[] }))
vi.mock('@shared/engine/platform/apiClient', () => ({ apiJson: async () => saved.settings }))
vi.mock('@/platform/lib/saveSettings', () => ({
  saveSettings: async (change: Record<string, unknown>) => {
    saved.changes.push(change)
    return { ...saved.settings, ...change }
  },
}))

import { PhaseThinking } from './PhaseThinking'

afterEach(cleanup)

const box = (name: RegExp) => screen.findByRole<HTMLInputElement>('checkbox', { name })

describe('thinking, per step', () => {
  it('shows it as on until it is turned off', async () => {
    saved.settings = { disableThinkingOnGrounding: false, perPhaseThinking: {} }
    render(<PhaseThinking />)
    const quotes = await box(/Sharper quotes/)
    expect(quotes.checked).toBe(true)
    expect((await box(/target length/)).checked).toBe(true)
    fireEvent.click(quotes)
    await waitFor(() => expect(quotes.checked).toBe(false))
    expect(saved.changes).toEqual([{ perPhaseThinking: { phase4: false } }])
  })
})
