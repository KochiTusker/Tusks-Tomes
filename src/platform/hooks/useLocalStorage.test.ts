/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest'
import { useLayoutEffect } from 'react'
import { act, renderHook } from '@testing-library/react'
import { useLocalStorage } from './useLocalStorage'

afterEach(() => localStorage.clear())

describe('useLocalStorage', () => {
  it('reads the stored value on mount and persists writes', () => {
    localStorage.setItem('k', JSON.stringify(7))
    const { result } = renderHook(() => useLocalStorage<number>('k', 1))
    expect(result.current[0]).toBe(7)
    act(() => result.current[1](8))
    expect(result.current[0]).toBe(8)
    expect(JSON.parse(localStorage.getItem('k')!)).toBe(8)
  })

  it('applies functional updates in order', () => {
    const { result } = renderHook(() => useLocalStorage<number>('k', 1))
    act(() => {
      result.current[1]((n) => n + 1)
      result.current[1]((n) => n + 1)
    })
    expect(result.current[0]).toBe(3)
    expect(JSON.parse(localStorage.getItem('k')!)).toBe(3)
  })

  // The header's Session № box and the chronicle pipeline each hold their
  // own copy of the session number. The pipeline stays mounted for the whole
  // visit, and the browser's `storage` event never reaches the page that made
  // the change, so without a same-page signal the pipeline kept whatever
  // number was stored when the page loaded and saved every chronicle under it.
  it('keeps every copy of the same key in step within one page', () => {
    localStorage.setItem('sessionNumber', JSON.stringify(38))
    const header = renderHook(() => useLocalStorage<number>('sessionNumber', 1))
    const pipeline = renderHook(() => useLocalStorage<number>('sessionNumber', 1))
    expect(pipeline.result.current[0]).toBe(38)

    act(() => header.result.current[1](39))
    expect(pipeline.result.current[0]).toBe(39)

    act(() => header.result.current[1]((n) => n + 1))
    expect(pipeline.result.current[0]).toBe(40)
    expect(header.result.current[0]).toBe(40)
  })

  // A write is announced once it has been drawn. A second write can land in
  // between (a chronicle run starting its first phase right after clearing the
  // last run), and the announcement of the first must not undo it.
  it('keeps a write made before the previous one was announced', () => {
    const { result } = renderHook(() => {
      const [value, set] = useLocalStorage<string>('k', 'start')
      useLayoutEffect(() => {
        if (value === 'first') set('second')
      }, [value, set])
      return [value, set] as const
    })
    act(() => result.current[1]('first'))
    expect(result.current[0]).toBe('second')
    act(() => result.current[1]((v) => `${v}, then third`))
    expect(JSON.parse(localStorage.getItem('k')!)).toBe('second, then third')
  })

  it('leaves copies of other keys alone', () => {
    const a = renderHook(() => useLocalStorage<string>('campaign', 'x'))
    const b = renderHook(() => useLocalStorage<number>('sessionNumber', 5))
    act(() => a.result.current[1]('Campaign-Alpha'))
    expect(b.result.current[0]).toBe(5)
  })

  it('still follows a change made in another tab', () => {
    const { result } = renderHook(() => useLocalStorage<number>('sessionNumber', 1))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'sessionNumber', newValue: '12' }))
    })
    expect(result.current[0]).toBe(12)
  })
})
