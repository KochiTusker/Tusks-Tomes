import { useCallback, useEffect, useRef } from 'react'

/** What a history entry of ours holds. `instead` marks one written over a page
 *  that is gone, which may repeat the entry before it. */
interface Entry {
  place?: unknown
  instead?: boolean
}

/** Lets the browser's Back and Forward buttons move between the app's own
 *  pages. Without it, Back leaves Tomes. The address stays the same: a place
 *  is kept with its history entry, and a reload still opens the first page.
 *
 *  Call what it returns when the page shown is gone (deleted, can't be read):
 *  the next place takes its entry over, or Back would lead to it again. */
export function useBackButton<T>(place: T, goTo: (place: T) => void): () => void {
  const key = JSON.stringify(place)
  const go = useRef(goTo)
  const at = useRef<string | null>(null)
  /** Back was pressed and its page is not drawn yet. */
  const moving = useRef(false)
  const gone = useRef(false)
  const onInstead = useRef(false)
  useEffect(() => {
    go.current = goTo
  })

  useEffect(() => {
    // A second press can come before the first one's page is drawn: that page
    // is passed through, not opened.
    const passing = moving.current && at.current !== key
    moving.current = false
    if (passing || at.current === key) return
    const instead = gone.current
    gone.current = false
    if (at.current === null || instead) window.history.replaceState({ place: key, instead } satisfies Entry, '')
    else window.history.pushState({ place: key } satisfies Entry, '')
    onInstead.current = instead
    at.current = key
  }, [key])

  useEffect(() => {
    const onMove = (e: PopStateEvent) => {
      const { place: to, instead = false } = (e.state ?? {}) as Entry
      // A link to a heading makes an entry of its own, on the page shown now.
      if (typeof to !== 'string') return window.history.replaceState({ place: at.current }, '')
      const left = onInstead.current
      onInstead.current = instead
      if (to === at.current) {
        // The same page twice, one of them in place of a page that is gone.
        if (instead) window.history.forward()
        else if (left) window.history.back()
        return
      }
      at.current = to
      moving.current = true
      go.current(JSON.parse(to) as T)
    }
    window.addEventListener('popstate', onMove)
    return () => window.removeEventListener('popstate', onMove)
  }, [])

  return useCallback(() => {
    gone.current = true
  }, [])
}
