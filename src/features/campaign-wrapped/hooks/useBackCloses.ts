import { useCallback, useEffect, useRef } from 'react'

/** The browser's Back button closes what covers the whole page, and the page
 *  under it stays where it was: an entry of the same place is put on top. Close
 *  it with what this returns, which takes that entry away again. */
export function useBackCloses(close: () => void): () => void {
  const now = useRef(close)
  useEffect(() => {
    now.current = close
  })
  useEffect(() => {
    window.history.pushState(window.history.state, '')
    const onBack = () => now.current()
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  return useCallback(() => {
    now.current()
    window.history.back()
  }, [])
}
