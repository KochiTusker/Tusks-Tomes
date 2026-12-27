// The sessions that arrived from Foundry by themselves. Looked at again when
// the user comes back to Tomes, and once a minute while it is in view.

import { useCallback, useEffect, useState } from 'react'
import type { ReceivedSession } from '@shared/contracts/foundryLink'
import { listReceived } from '../lib/receivedClient'
import { DICE_CHANGED_EVENT } from '../lib/sessionRollsClient'

const EVERY_MS = 60_000

/** Asks for nothing while the feature is off. */
export function useReceived(on: boolean): ReceivedSession[] {
  const [received, setReceived] = useState<ReceivedSession[]>([])
  const refresh = useCallback(() => void listReceived().then(setReceived).catch(() => {}), [])
  useEffect(() => {
    if (!on) return
    refresh()
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(), EVERY_MS)
    window.addEventListener('focus', refresh)
    window.addEventListener(DICE_CHANGED_EVENT, refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(DICE_CHANGED_EVENT, refresh)
    }
  }, [on, refresh])
  return on ? received : []
}
