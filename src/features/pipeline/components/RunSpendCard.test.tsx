/** @vitest-environment jsdom */
// RunSpendCard contract:
//   - Renders nothing until the current run has made a call.
//   - Shows API spend in dollars, with an estimate beside it when one exists.
//   - Labels subscription and free-tier lines by what they are, never as $0.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { RunSpendCard } from './RunSpendCard'

function seed(lines: unknown[], estimate: number | null = null) {
  localStorage.setItem(
    'run_spend',
    JSON.stringify({
      current: { id: 'r1', startedAt: '2026-12-15T00:00:00Z', estimateUsd: estimate, lines },
      history: [],
    }),
  )
}

const line = (over: Record<string, unknown>) => ({
  provider: 'openrouter', model: 'z-ai/glm-5.2', basis: 'billed', calls: 3,
  inputTokens: 120_000, cachedInputTokens: 0, outputTokens: 9_000, thinkingTokens: 0, dollars: 0.42,
  ...over,
})

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe('RunSpendCard', () => {
  it('renders nothing before the run has made a call', () => {
    const { container } = render(<RunSpendCard />)
    expect(container.innerHTML).toBe('')
  })

  it('totals API spend and shows the estimate it started from', () => {
    seed([line({}), line({ provider: 'gemini', model: 'gemini-2.5-pro', basis: 'computed', dollars: 1.08 })], 2.5)
    render(<RunSpendCard />)
    expect(screen.getByText('$1.50')).toBeTruthy()
    expect(screen.getByText(/estimated \$2\.50 before the run/)).toBeTruthy()
    expect(screen.getByText(/billed by OpenRouter/)).toBeTruthy()
    expect(screen.getByText(/priced from Google's token counts/)).toBeTruthy()
  })

  it('labels subscription and free-tier calls instead of pricing them', () => {
    seed([
      line({ provider: 'claudeCode', model: 'sonnet', basis: 'subscription', dollars: 0 }),
      line({ provider: 'gemini', model: 'gemini-3.8-flash', basis: 'free-tier', dollars: 0 }),
    ])
    render(<RunSpendCard />)
    expect(screen.getByText('included in your subscription')).toBeTruthy()
    expect(screen.getByText('Gemini free tier, no charge')).toBeTruthy()
  })
})
