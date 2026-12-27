// The saved sessions, and the one that is open: what both looks of the
// library read and change.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { PlayedChange } from '@shared/contracts/playedSession'
import {
  CHRONICLE_LIBRARY_EVENT,
  deleteChronicle,
  getChronicle,
  listChronicles,
  updateChronicle,
  type ChronicleSummary,
  type SavedChronicle,
} from '../lib/chronicleLibrary'
import { changeSavedExtras, type ExtrasChange } from '../lib/removing'
import { canBeRead } from '../lib/summary'

/** `items` is null until the list has been read once. */
export function useSavedSessions() {
  const [items, setItems] = useState<ChronicleSummary[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      setItems((await listChronicles()).filter(canBeRead))
      setFailed(false)
    } catch (err) {
      setFailed(true)
      toast.error(`Couldn't load saved chronicles: ${(err as Error).message}`)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    const read = () => void refresh()
    read()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, read)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, read)
  }, [refresh])
  return { items, loading, failed, refresh }
}

/** The one session being read. `record` is null while it is fetched. */
export function useOpenSession() {
  const [openId, setOpenId] = useState<string | null>(null)
  const [record, setRecord] = useState<SavedChronicle | null>(null)
  /** The session just closed was deleted or can't be read. */
  const gone = useRef(false)
  /** What was asked for last: an answer to anything before it is dropped. */
  const asked = useRef<string | null>(null)

  const show = useCallback((id: string | null, isGone = false) => {
    gone.current = isGone
    asked.current = id
    setOpenId(id)
    setRecord(null)
  }, [])
  const close = useCallback(() => show(null), [show])
  const open = useCallback(
    async (id: string) => {
      show(id)
      try {
        const read = await getChronicle(id)
        if (asked.current === id) setRecord(read)
      } catch (err) {
        if (asked.current !== id) return
        toast.error(`Couldn't open chronicle: ${(err as Error).message}`)
        show(null, true)
      }
    },
    [show],
  )
  /** The record as saved, unless another was opened meanwhile. */
  const take = (saved: SavedChronicle) => setRecord((now) => (now?.id === saved.id ? saved : now))

  /** Both of these reject when it wasn't saved, once the user has been told. */
  const savePlayed = async (id: string, change: PlayedChange) => {
    try {
      take(await updateChronicle(id, change))
    } catch (err) {
      toast.error(`Couldn't save when it was played: ${(err as Error).message}`)
      throw err
    }
  }
  const saveText = async (id: string, chronicle: string) => {
    try {
      take(await updateChronicle(id, { chronicle }))
      toast.success('Chronicle edit saved.')
    } catch (err) {
      toast.error(`Couldn't save the edit: ${(err as Error).message}`)
      throw err
    }
  }
  /** Whether it was saved. */
  const changeExtras = async (id: string, change: ExtrasChange): Promise<boolean> => {
    const saved = await changeSavedExtras(id, change)
    if (saved) take(saved)
    return !!saved
  }
  /** Whether it is gone. */
  const remove = async (id: string): Promise<boolean> => {
    try {
      await deleteChronicle(id)
    } catch (err) {
      toast.error(`Couldn't delete chronicle: ${(err as Error).message}`)
      return false
    }
    if (asked.current === id) show(null, true)
    toast.success('Chronicle deleted.')
    return true
  }
  return { openId, gone, record, open, close, savePlayed, saveText, changeExtras, remove }
}
