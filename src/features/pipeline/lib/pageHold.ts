// What is open on the finished chronicle on this page: an edit being typed, a
// repair or a restore under way. While any is, nothing else may take the
// chronicle's place, or that work would be lost or land in another chronicle.
import { useSyncExternalStore } from 'react'

let holds = 0
const watchers = new Set<() => void>()

function change(by: 1 | -1) {
  holds += by
  watchers.forEach((tell) => tell())
}

/** Keep the chronicle where it is until the function given back is called. */
export function holdPage(): () => void {
  let held = true
  change(1)
  return () => {
    if (!held) return
    held = false
    change(-1)
  }
}

export const pageHeld = () => holds > 0

function watch(tell: () => void) {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}

export const usePageHeld = () => useSyncExternalStore(watch, pageHeld)
