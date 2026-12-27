// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackButton } from './useBackButton'

const start = () =>
  renderHook(() => {
    const [place, setPlace] = useState({ tab: 'home' })
    const isGone = useBackButton(place, setPlace)
    return { place, setPlace, isGone }
  })

const move = (by: () => void) =>
  act(async () => {
    const moved = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    by()
    await moved
  })

describe('useBackButton', () => {
  beforeEach(() => window.history.pushState(null, ''))

  it('goes back and forward through the pages that were opened', async () => {
    const { result, unmount } = start()
    act(() => result.current.setPlace({ tab: 'library' }))
    act(() => result.current.setPlace({ tab: 'help' }))
    await move(() => window.history.back())
    expect(result.current.place.tab).toBe('library')
    await move(() => window.history.back())
    expect(result.current.place.tab).toBe('home')
    await move(() => window.history.forward())
    expect(result.current.place.tab).toBe('library')
    unmount()
  })

  it('comes back to a page left through a link to one of its headings', async () => {
    const { result, unmount } = start()
    act(() => result.current.setPlace({ tab: 'help' }))
    await move(() => void (window.location.hash = '#a-heading'))
    act(() => result.current.setPlace({ tab: 'library' }))
    await move(() => window.history.back())
    expect(result.current.place.tab).toBe('help')
    unmount()
  })

  it('adds nothing for the page already shown', () => {
    const { result, unmount } = start()
    const before = window.history.length
    act(() => result.current.setPlace({ tab: 'home' }))
    expect(window.history.length).toBe(before)
    unmount()
  })

  it('goes past a page that is gone, in either direction', async () => {
    const { result, unmount } = start()
    act(() => result.current.setPlace({ tab: 'library' }))
    act(() => result.current.setPlace({ tab: 'session' }))
    act(() => {
      result.current.isGone()
      result.current.setPlace({ tab: 'library' })
    })
    await move(() => window.history.back())
    // jsdom's own second step, past the list that is there twice.
    await vi.waitFor(() => expect(result.current.place.tab).toBe('home'))
    await move(() => window.history.forward())
    expect(result.current.place.tab).toBe('library')
    act(() => result.current.setPlace({ tab: 'help' }))
    await move(() => window.history.back())
    expect(result.current.place.tab).toBe('library')
    unmount()
  })
})
