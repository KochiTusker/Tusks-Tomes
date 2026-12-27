import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { PROVIDERS_CHANGED_EVENT } from '@/features/providers'
import { ACTIVE_PROVIDER_CHANGED_EVENT } from '@/platform/lib/appEvents'
import type { OtherAi } from '@shared/contracts/madeWrapped'
import { readingCost, type PaidWork, type ReadingCost } from '../lib/readingCost'

const CHANGES = [PROVIDERS_CHANGED_EVENT, ACTIVE_PROVIDER_CHANGED_EVENT]

/** What it costs, asked again each time the page is opened (`looks`) and when
 *  the AI is changed in Settings. `other`: the same one, unless it changes.
 *
 *  Whatever spends goes through `agree`: it asks once more, and only goes on
 *  when the cost is still the one that was on the page. */
export function useCost(letters: number, work: PaidWork, looks = 0, other?: OtherAi) {
  const [cost, setCost] = useState<ReadingCost | null>(null)
  useEffect(() => {
    let asked = 0
    const ask = () => {
      const mine = ++asked
      void readingCost(letters, work, other).then((c) => mine === asked && setCost(c))
    }
    ask()
    for (const change of CHANGES) window.addEventListener(change, ask)
    return () => {
      asked = -1
      for (const change of CHANGES) window.removeEventListener(change, ask)
    }
  }, [letters, work, looks, other])
  const seen = cost?.said
  const agree = useCallback(
    async (go: (cost: ReadingCost) => Promise<void> | void) => {
      const now = await readingCost(letters, work, other)
      setCost(now)
      if (now.said !== seen) toast.message('Your AI has changed since, so look at the cost again first.')
      else if (now.ready) await go(now)
    },
    [letters, work, other, seen],
  )
  return { cost, agree }
}
