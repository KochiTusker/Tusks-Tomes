// Changes that show at once and are saved behind it. Somebody going through
// quotes with the keys is faster than a save, so what comes in while one runs
// goes along with the next.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import type { ExtrasChange, OwnExtras } from '../lib/removing'
import { quoteId } from '@shared/engine/pipeline/quoteChoices'
import type { ExtrasOutput } from '@shared/engine/pipeline/types'
import { readable } from '@shared/engine/pipeline/readyToShare'

const named = ({ quotes }: ExtrasOutput) => JSON.stringify(quotes.map((q) => [quoteId(q), q.line]))

/** Stays with the page, not with one tab of it: what could not be saved waits
 *  there. Nothing, for a page that can't change its session. */
export function useSaveLater(own: OwnExtras | undefined) {
  const kept = own?.kept
  const [waiting, setWaiting] = useState<readonly ExtrasChange[]>([])
  const [isFailed, setFailed] = useState(false)
  const queue = useRef<ExtrasChange[]>([])
  const running = useRef<Promise<boolean> | null>(null)
  const saveNow = useRef(own?.save)
  useEffect(() => {
    saveNow.current = own?.save
  })
  useAskBeforeLeaving(waiting.length > 0)
  // One more try when the page goes: a save that fails says so by itself.
  const lastTry = useRef<() => void>(undefined)
  useEffect(() => {
    lastTry.current = () => void run()
  })
  useEffect(() => () => lastTry.current?.(), [])

  /** Whether everything so far is saved, once it was tried. */
  function run(): Promise<boolean> {
    running.current ??= (async () => {
      while (queue.current.length) {
        const batch = [...queue.current]
        const saved = await saveNow.current?.((extras) => batch.reduce((e, change) => change(e), extras))
        setFailed(!saved)
        if (!saved) return false
        queue.current.splice(0, batch.length)
        setWaiting([...queue.current])
      }
      return true
    })().finally(() => (running.current = null))
    return running.current
  }

  const [extras, isReshaped] = useMemo(() => {
    const { extras: saved } = readable({ extras: kept })
    const extras = saved && waiting.reduce((e, change) => change(e), saved)
    return [extras, !!extras && !!saved && named(extras) !== named(saved)]
  }, [kept, waiting])
  return own && {
    /** The session's own lists, with what is still being saved. A change made
     *  twice changes nothing more, so it may be in both. */
    extras,
    /** Its quotes are no longer one for one, or word for word, those that were saved. */
    isReshaped,
    change: (change: ExtrasChange): Promise<boolean> => {
      queue.current.push(change)
      setWaiting([...queue.current])
      return run()
    },
    /** A change made in a form, which keeps it when it could not be saved. */
    tryChange: async (change: ExtrasChange): Promise<boolean> => {
      queue.current.push(change)
      setWaiting([...queue.current])
      const saved = await run()
      if (!saved) {
        queue.current = queue.current.filter((c) => c !== change)
        setWaiting([...queue.current])
      }
      return saved
    },
    isFailed: isFailed && waiting.length > 0,
    retry: () => void run(),
  }
}

export type SavingLater = NonNullable<ReturnType<typeof useSaveLater>>
