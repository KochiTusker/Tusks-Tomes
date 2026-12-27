import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { SessionLength } from '@shared/contracts/chronicleLibrary'
import { estimateChronicleWords, spokenWords } from '@shared/engine/platform/wordCount'
import { CHRONICLE_LIBRARY_EVENT, sessionLengths } from '../lib/chronicleLibrary'

/** About how long the chronicle of a transcript should be, and how many
 *  finished sessions that goes by. */
export type ChronicleLength = { words: number; learntFrom: number }

export function useChronicleLength(transcript: string): ChronicleLength {
  const [finished, setFinished] = useState<SessionLength[]>([])
  useEffect(() => {
    // Without them the estimate goes by the usual length.
    const read = () => void sessionLengths().then((lengths) => setFinished(lengths ?? [])).catch(() => {})
    read()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, read)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, read)
  }, [])
  // A long transcript takes a moment to count: typing in it comes first.
  const settled = useDeferredValue(transcript)
  const spoken = useMemo(() => spokenWords(settled), [settled])
  return { words: estimateChronicleWords(spoken, finished), learntFrom: finished.length }
}
