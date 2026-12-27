// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Backdrop } from './Backdrop'

const wisp = { playState: 'running', currentTime: 4000 as number | null, pause: vi.fn(() => void (wisp.playState = 'paused')) }

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(wisp, { playState: 'running', currentTime: 4000 })
  Object.assign(HTMLElement.prototype, { getAnimations: () => [wisp] })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('moves the background on ten times a second, at the pace it was drawn for', () => {
  render(<Backdrop />)
  vi.advanceTimersByTime(1000)
  expect(wisp.pause).toHaveBeenCalledOnce()
  expect(wisp.currentTime).toBe(5000)
})

it('stands still while the page is hidden, and stops with the page', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const { unmount } = render(<Backdrop />)
  vi.advanceTimersByTime(1000)
  expect(wisp.currentTime).toBe(4000)
  hidden.mockReturnValue(false)
  unmount()
  vi.advanceTimersByTime(1000)
  expect(wisp.currentTime).toBe(4000)
})
