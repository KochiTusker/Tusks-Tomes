// One made Wrapped on screen, and the changes to it.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { MadeChange, MadeWrapped, OtherAi, Worded } from '@shared/contracts/madeWrapped'
import { changeMade, getMade, wordMade } from '../lib/campaignWrappedClient'

export type Made = {
  made: MadeWrapped | null
  failed: string | null
  /** Whether it was saved. */
  change: (change: MadeChange) => Promise<boolean>
  /** Has the user's AI word the cards, or another the ones theirs would not. */
  word: (other?: OtherAi) => Promise<void>
  wording: boolean
  /** What came of that the last time. */
  worded: Omit<Worded, 'made'> | null
}

export function useMade(id: string): Made {
  const [made, setMade] = useState<MadeWrapped | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [wording, setWording] = useState(false)
  const [worded, setWorded] = useState<Made['worded']>(null)
  const latest = useRef(0)

  /** Only the answer to what was asked last lands: an older one lacks a change. */
  const show = useCallback(async (ask: () => Promise<MadeWrapped>) => {
    const mine = ++latest.current
    const next = await ask()
    if (mine === latest.current) setMade(next)
  }, [])
  useEffect(() => {
    show(() => getMade(id)).catch((err: Error) => setFailed(err.message))
    return () => {
      latest.current += 1
    }
  }, [id, show])

  return {
    made, failed, wording, worded,
    change: async (change) => {
      if (change.kind === 'tone') setWorded(null)
      try {
        await show(() => changeMade(id, change))
        return true
      } catch (err) {
        toast.error(`Couldn't save that: ${(err as Error).message}`)
        await show(() => getMade(id)).catch(() => {})
        return false
      }
    },
    word: async (other) => {
      setWording(true)
      setWorded(null)
      try {
        const { made: _, ...result } = await wordMade(id, other)
        setWorded(result)
        // Something may have been changed while it wrote.
        await show(() => getMade(id))
      } catch (err) {
        toast.error(`Your AI wrote no words: ${(err as Error).message}`)
      }
      setWording(false)
    },
  }
}
