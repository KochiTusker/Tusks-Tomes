// @vitest-environment jsdom
// The old look's list of switches: one that must ask first is saved only once
// the answer is yes.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/platform/lib/look', async (load) => ({ ...(await load<object>()), DESK: false }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
import { PipelineTuningCard } from './PipelineTuningCard'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('switches off what asks first only after a yes', async () => {
  const settings: Record<string, unknown> = { campaignWrapped: true, sessionRolls: true }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.body) Object.assign(settings, JSON.parse(String(init.body)))
    return Response.json(settings)
  }))
  render(
    <PipelineTuningCard
      beforeOff={{
        campaignWrapped: ({ asking, onKeep }) =>
          asking && (
            <p>
              Really? <button onClick={onKeep}>Keep it</button>
            </p>
          ),
      }}
    />,
  )
  const box = await screen.findByRole<HTMLInputElement>('checkbox', { name: /^Campaign Wrapped/ })
  fireEvent.click(box)
  await screen.findByText(/Really/)
  expect(settings.campaignWrapped).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
  await waitFor(() => expect(screen.queryByText(/Really/)).toBeNull())
  expect(box.checked).toBe(true)

  // The others go off at a press.
  fireEvent.click(screen.getByRole('checkbox', { name: /^Dice/ }))
  await waitFor(() => expect(settings.sessionRolls).toBe(false))
})
