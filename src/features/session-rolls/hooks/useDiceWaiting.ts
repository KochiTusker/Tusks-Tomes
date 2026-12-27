// What waits in Dice from Foundry: how many sessions came over by themselves,
// and the sessions with dice turns nobody has checked. A reminder can be sent
// away for good; the Dice tab still shows them.

import { useEffect, useState } from 'react'
import { listChronicles, type ChronicleSummary } from '@/features/library'
import { safeGet, safeSet } from '@/platform/lib/storage'
import { useEvenings } from './useEvenings'
import { useReceived } from './useReceived'
import { useSessionRollsOn } from './useSessionRollsOn'

const LS_SENT_AWAY = 'dice_reminders_sent_away'

function sentAwayBefore(): string[] {
  const ids = safeGet<unknown>(LS_SENT_AWAY, [])
  return Array.isArray(ids) ? ids : []
}

export function useDiceWaiting() {
  const on = useSessionRollsOn()
  const arrived = useReceived(on).filter((s) => s.state === 'waiting' && !s.test).length
  const evenings = useEvenings(on).filter((e) => e.review > 0)
  const [sentAway, setSentAway] = useState(sentAwayBefore)
  const [chronicles, setChronicles] = useState<ChronicleSummary[]>([])
  const wanted = evenings.map((e) => e.id).join()
  useEffect(() => {
    if (wanted) void listChronicles().then(setChronicles).catch(() => {})
  }, [wanted])

  const waiting = evenings.flatMap((e) => {
    const chronicle = sentAway.includes(e.id) ? undefined : chronicles.find((c) => e.chronicleIds.includes(c.id))
    return chronicle ? [{ id: e.id, turns: e.review, chronicle }] : []
  })
  const sendAway = (ids: readonly string[]) => {
    const next = [...sentAway, ...ids]
    setSentAway(next)
    safeSet(LS_SENT_AWAY, next)
  }
  return { arrived, waiting, sendAway }
}
