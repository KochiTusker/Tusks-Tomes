// A finished session as the user sees and exports it: with the characters'
// names alone, unless Settings says to keep the players'.

import { useEffect, useMemo, useState } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import type { SavedChronicle } from '../lib/chronicleLibrary'
import { readable, readyToShare, type FinishedSession } from '@shared/engine/pipeline/readyToShare'

/** A tick box in Settings about finished sessions. Null until Settings has answered. */
export function useSessionChoice(name: 'sharePlayerNames' | 'sessionNotes'): boolean | null {
  const [keep, setKeep] = useState<boolean | null>(null)
  useEffect(() => {
    let gone = false
    const read = () =>
      void apiJson<Record<string, unknown>>('/api/settings', { errorMode: 'status' })
        .then((s) => s[name] === true)
        // Leaving a name out can be put right later; sending one on cannot.
        .catch(() => false)
        .then((on) => !gone && setKeep(on))
    read()
    window.addEventListener(SETTINGS_CHANGED_EVENT, read)
    return () => {
      gone = true
      window.removeEventListener(SETTINGS_CHANGED_EVENT, read)
    }
  }, [name])
  return keep
}

/** Whether players' real names stay in. */
export const usePlayerNames = (): boolean | null => useSessionChoice('sharePlayerNames')

/** `settled` once Settings has answered: a file written before may lack names
 *  the user asked to keep. */
export function useReadyToShare({ chronicle, extras, condensed }: FinishedSession, transcript: string | null | undefined) {
  const keep = usePlayerNames()
  const playerNames = keep === true
  const shared = useMemo(
    () => readyToShare({ chronicle, extras, condensed }, { playerNames, transcript }),
    [chronicle, extras, condensed, transcript, playerNames],
  )
  return { shared, settled: keep !== null }
}

/** A saved session the same way. Its own record is what an edit starts from. */
export function useRecordToShare(record: SavedChronicle | null): SavedChronicle | null {
  const { extras, condensed } = useMemo(() => (record ? readable(record) : { extras: null, condensed: null }), [record])
  const { shared } = useReadyToShare({ chronicle: record?.chronicle ?? '', extras, condensed }, record?.groundedTranscript)
  return useMemo(
    () => record && { ...record, chronicle: shared.chronicle, extras: shared.extras ?? undefined, condensed: shared.condensed ?? undefined },
    [record, shared],
  )
}
