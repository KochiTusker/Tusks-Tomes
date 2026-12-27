// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { askBeforeLeaving, useAskBeforeLeaving } from './leaveGuard'

afterEach(cleanup)

/** Whether the browser would ask before closing the tab now. */
const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

it('asks only while something is unsaved at the moment of closing', () => {
  let typed = false
  const letGo = askBeforeLeaving(() => typed)
  expect(asks()).toBe(false)
  typed = true
  expect(asks()).toBe(true)
  letGo()
  expect(asks()).toBe(false)
})

it('keeps asking while one of two things is still unsaved', () => {
  const first = askBeforeLeaving(() => true)
  const second = askBeforeLeaving(() => true)
  first()
  expect(asks()).toBe(true)
  second()
  expect(asks()).toBe(false)
})

it('follows a component, and lets go with it', () => {
  const Box = ({ unsaved }: { unsaved: boolean }) => {
    useAskBeforeLeaving(unsaved)
    return null
  }
  const { rerender, unmount } = render(<Box unsaved={false} />)
  expect(asks()).toBe(false)
  rerender(<Box unsaved />)
  expect(asks()).toBe(true)
  rerender(<Box unsaved={false} />)
  expect(asks()).toBe(false)
  rerender(<Box unsaved />)
  unmount()
  expect(asks()).toBe(false)
})
