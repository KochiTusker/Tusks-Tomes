// The browser's own "leave this page?" question, for what only this page
// holds: words typed and not saved, a file still being sent. Work the server
// does by itself never needs it.

import { useEffect, useRef } from 'react'

const held = new Set<() => boolean>()

function ask(event: BeforeUnloadEvent) {
  if ([...held].some((unsaved) => unsaved())) event.preventDefault()
}

/** Closing or reloading the tab asks first while `unsaved` answers true at that
 *  moment. What it gives back lets go. */
export function askBeforeLeaving(unsaved: () => boolean): () => void {
  if (held.size === 0) window.addEventListener('beforeunload', ask)
  held.add(unsaved)
  return () => {
    held.delete(unsaved)
    if (held.size === 0) window.removeEventListener('beforeunload', ask)
  }
}

/** The same, for a component, while it is on the page. */
export function useAskBeforeLeaving(unsaved: boolean) {
  const now = useRef(unsaved)
  now.current = unsaved
  useEffect(() => (unsaved ? askBeforeLeaving(() => now.current) : undefined), [unsaved])
}
