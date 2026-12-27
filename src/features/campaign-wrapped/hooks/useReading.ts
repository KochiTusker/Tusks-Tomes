// The AI reading saved sessions, which goes on in Tomes itself whether or not
// this page is open: asked after while one is under way.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { ReadingState } from '@shared/contracts/foundMoments'
import type { OtherAi } from '@shared/contracts/madeWrapped'
import { getReading, startReading, stopReading } from '../lib/campaignWrappedClient'

const ASK_EVERY_MS = 1500

export type Reading = {
  state: ReadingState | null
  busy: boolean
  starting: boolean
  /** `again`: once more for what the AI declined. `other`: by another of the
   *  user's AIs, this once. */
  start: (campaign: string, sessions: string[], again?: boolean, other?: OtherAi) => Promise<void>
  stop: () => Promise<void>
}

/** `onRead`: another session counts now. `looks`: how often the page was opened,
 *  since a session may have been read by itself meanwhile. */
export function useReading(on: boolean, onRead: () => void, looks: number): Reading {
  const [state, setState] = useState<ReadingState | null>(null)
  const [starting, setStarting] = useState(false)
  const busy = state?.state === 'reading' || state?.state === 'waiting' || state?.state === 'starting'

  const ask = useCallback(() => getReading().then(setState, () => {}), [])
  useEffect(() => {
    if (on) void ask()
  }, [on, ask, looks])
  useEffect(() => {
    if (!on || !busy) return
    const timer = setInterval(() => void ask(), ASK_EVERY_MS)
    return () => clearInterval(timer)
  }, [on, busy, ask])

  const done = state?.sessions.done
  const counted = useRef<number | undefined>(undefined)
  const tell = useRef(onRead)
  tell.current = onRead
  useEffect(() => {
    // What was read before the page looked is in its numbers already.
    if (counted.current !== undefined && done !== undefined && done > counted.current) tell.current()
    counted.current = done
  }, [done])

  const act = async (work: () => Promise<ReadingState | null>, failed: string) => {
    try {
      setState(await work())
    } catch (err) {
      toast.error(`${failed}: ${(err as Error).message}`)
    }
  }
  return {
    state,
    busy,
    starting,
    start: async (campaign, sessions, again, other) => {
      setStarting(true)
      await act(() => startReading(campaign, sessions, again, other), "Couldn't start reading")
      setStarting(false)
    },
    stop: () => act(stopReading, "Couldn't stop it"),
  }
}
