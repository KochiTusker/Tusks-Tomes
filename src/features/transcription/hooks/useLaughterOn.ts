// Whether Listen for laughter is switched on. Kept with the transcription
// engine's settings, not the app's.

import { useEffect, useState } from 'react'
import { TRANSCRIPTION_ENGINE_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { getEngineStatus } from '../lib/transcriptionEngineClient'

/** `ask` is false where there is no transcription, so nothing to switch on. */
export function useLaughterOn(ask = true): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!ask) return
    let gone = false
    const read = () =>
      void getEngineStatus()
        .then((s) => !gone && setOn(s.config.laughter))
        .catch(() => {})
    read()
    window.addEventListener(TRANSCRIPTION_ENGINE_CHANGED_EVENT, read)
    return () => {
      gone = true
      window.removeEventListener(TRANSCRIPTION_ENGINE_CHANGED_EVENT, read)
    }
  }, [ask])
  return ask && on
}
