// Every evening of dice that was read, kept current: a list for the saved
// chronicles and for the line that says something is waiting.

import { useEffect, useState } from 'react'
import type { SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import { DICE_CHANGED_EVENT, listEvenings } from '../lib/sessionRollsClient'

/** Asks for nothing while the feature is off. */
export function useEvenings(on: boolean): SessionRollsSummary[] {
  const [evenings, setEvenings] = useState<SessionRollsSummary[]>([])
  useEffect(() => {
    if (!on) {
      setEvenings([])
      return
    }
    let asked = 0
    const load = () => {
      const mine = ++asked
      void listEvenings().then((found) => mine === asked && setEvenings(found)).catch(() => {})
    }
    load()
    window.addEventListener(DICE_CHANGED_EVENT, load)
    // A session that moves to another campaign takes its dice along.
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, load)
    return () => {
      asked = -1
      window.removeEventListener(DICE_CHANGED_EVENT, load)
      window.removeEventListener(CHRONICLE_LIBRARY_EVENT, load)
    }
  }, [on])
  return evenings
}
