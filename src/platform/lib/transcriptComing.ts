// A transcript somebody pressed "Use this transcript" for, on its way to the
// chronicle page. A long session's can take minutes, and until it lands the
// page still holds the one before it: Begin waits, or it would write that up.
import { useSyncExternalStore } from 'react'

let coming = 0
const watchers = new Set<() => void>()

function change(by: 1 | -1) {
  coming += by
  watchers.forEach((tell) => tell())
}

/** Runs the hand-over, from the press until the transcript is on the page. */
export async function whileTranscriptComes<T>(handOver: () => Promise<T>): Promise<T> {
  change(1)
  try {
    return await handOver()
  } finally {
    change(-1)
  }
}

function watch(tell: () => void) {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}

export const useTranscriptComing = () => useSyncExternalStore(watch, () => coming > 0)
