/** @vitest-environment jsdom */
// RunSpendCard contract:
//   - Renders nothing until the current run has made a call.
//   - Shows API spend in dollars, with an estimate beside it when one exists.
//   - Labels subscription and free-tier lines by what they are, never as $0.

// Today's look; the Desk look's is in RunInPage.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { RunSpendCard } from './RunSpendCard'

vi.hoisted(() => localStorage.setItem('look', 'today'))

function seed(lines: unknown[], estimate: number | null = null, phases?: unknown[]) {
  localStorage.setItem(
    'run_spend',
    JSON.stringify({
      current: { id: 'r1', startedAt: '2026-12-15T00:00:00Z', estimateUsd: estimate, lines, phases },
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

  it('has room for what was spent on the session once its run was over', () => {
    seed([line({})])
    render(<RunSpendCard afterwards={<p>Read for Wrapped afterwards: $0.04.</p>} />)
    expect(screen.getByTestId('run-spend').textContent).toContain('Read for Wrapped afterwards: $0.04.')
  })

  it('shows where the tokens and time went, phase by phase', () => {
    seed([line({ provider: 'claudeCode', model: 'sonnet', basis: 'subscription', dollars: 0 })], null, [
      { phase: 'grounding', calls: 3, inputTokens: 120_000, cachedInputTokens: 0, outputTokens: 30_000, thinkingTokens: 0, ms: 95_000, dollars: 0 },
      { phase: 'chronicle', calls: 3, inputTokens: 240_000, cachedInputTokens: 180_000, outputTokens: 12_000, thinkingTokens: 0, ms: 4_000_000, dollars: 0 },
    ])
    render(<RunSpendCard />)
    const rows = screen.getByTestId('run-spend-phases').querySelectorAll('li')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('Ground')
    expect(rows[0].textContent).toContain('120k in')
    expect(rows[0].textContent).toContain('1m 35s')
    expect(rows[1].textContent).toContain('240k in (180k reused)')
    expect(rows[1].textContent).toContain('1h 06m')
  })

  it('shows no phase list for a run recorded before phases were counted', () => {
    seed([line({})])
    render(<RunSpendCard />)
    expect(screen.queryByTestId('run-spend-phases')).toBeNull()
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
