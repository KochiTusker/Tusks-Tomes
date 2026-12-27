// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { StillListening } from './StillListening'

let state: 'off' | 'none' | 'looking' | 'ready'
const LINE = /Still listening for laughter\. Carry on and the laughs may be left out/

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ state, report: null }))))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('says so while Tomes is listening, and goes when it has finished', async () => {
  state = 'looking'
  render(<StillListening sessionId="s" keepAsking={false} />)
  expect(await screen.findByText(LINE)).toBeTruthy()
  state = 'ready'
  await vi.advanceTimersByTimeAsync(6_000)
  await waitFor(() => expect(screen.queryByText(LINE)).toBeNull())
  await vi.advanceTimersByTimeAsync(20_000)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('shows up when sending the transcript on is what starts the listening', async () => {
  state = 'none'
  const { rerender } = render(<StillListening sessionId="s" keepAsking={false} />)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(fetch).toHaveBeenCalledTimes(1)
  rerender(<StillListening sessionId="s" keepAsking />)
  state = 'looking'
  await vi.advanceTimersByTimeAsync(6_000)
  expect(await screen.findByText(LINE)).toBeTruthy()
})

it('says nothing, and asks once, while the switch is off', async () => {
  state = 'off'
  const { container } = render(<StillListening sessionId="s" keepAsking />)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(container.textContent).toBe('')
  expect(fetch).toHaveBeenCalledTimes(1)
})
