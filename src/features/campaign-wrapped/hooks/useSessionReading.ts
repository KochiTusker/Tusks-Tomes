// Whether an AI has read one saved session for Campaign Wrapped, asked after
// until that is settled.

import { useEffect, useState } from 'react'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import type { SessionReading } from '@shared/contracts/foundMoments'
import { isStatus } from '@shared/engine/platform/apiClient'
import { getSessionReading } from '../lib/campaignWrappedClient'

const ASK_EVERY_MS = 5000
/** A chronicle can be on screen just before its reading begins. */
const LOOKS_FOR_IT = 5
const LOOK_FOR_IT_EVERY_MS = 1500

/** `settled`: false while it may still be about to begin. */
export function useSessionReading(chronicleId: string, on: boolean) {
  const [now, setNow] = useState<{ reading: SessionReading; settled: boolean } | null>(null)
  useEffect(() => {
    if (!on) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let looks = 0
    const look = async () => {
      clearTimeout(timer)
      let never = false
      const reading = await getSessionReading(chronicleId).catch((err: unknown) => {
        // Deleted, or this isn't the computer Tomes is on.
        never = isStatus(err, 404) || isStatus(err, 403)
        return null
      })
      if (gone) return
      looks += 1
      const nothingYet = reading?.state === 'unread' && reading.why === null
      if (reading) setNow((was) => ({ reading, settled: was?.settled || !nothingYet || looks >= LOOKS_FOR_IT }))
      if (nothingYet ? looks < LOOKS_FOR_IT : reading ? reading.state === 'waiting' || reading.state === 'reading' : !never) {
        timer = setTimeout(() => void look(), nothingYet ? LOOK_FOR_IT_EVERY_MS : ASK_EVERY_MS)
      }
    }
    const again = () => {
      looks = 0
      void look()
    }
    again()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, again)
    return () => {
      gone = true
      clearTimeout(timer)
      window.removeEventListener(CHRONICLE_LIBRARY_EVENT, again)
    }
  }, [chronicleId, on])
  return now
}
