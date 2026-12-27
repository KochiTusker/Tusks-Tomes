import { useCallback, useEffect, useRef, useState } from 'react'
import { safeGet, safeSet } from '@/platform/lib/storage'

/** Fired after a `useLocalStorage` write so every other copy of the same key
 *  on this page takes the new value. The browser's own `storage` event only
 *  reaches OTHER tabs, so two components reading one key in the same page
 *  (the header's campaign and Session № boxes, and the always-mounted
 *  chronicle pipeline that saves under them) would otherwise drift apart. */
const LOCAL_STORAGE_SYNC_EVENT = 'sbts:local-storage-sync'

type SyncDetail = { key: string; value: unknown }

/** Write a key from outside React; every copy of it on this page follows. */
export function putLocalStorage(key: string, value: unknown): void {
  safeSet(key, value)
  window.dispatchEvent(new CustomEvent<SyncDetail>(LOCAL_STORAGE_SYNC_EVENT, { detail: { key, value } }))
}

export function useLocalStorage<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => safeGet<T>(key, initial))
  // Set by a local write, cleared once the write has been announced. The
  // announcement waits for the commit: an updater may run during render, and
  // dispatching from there would set another component's state mid-render.
  const announceRef = useRef(false)
  // True while this copy's own announcement is going out.
  const announcingRef = useRef(false)

  const setAndPersist = useCallback(
    (updater: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const next =
          typeof updater === 'function'
            ? (updater as (p: T) => T)(prev)
            : updater
        safeSet(key, next)
        announceRef.current = true
        return next
      })
    },
    [key]
  )

  useEffect(() => {
    if (!announceRef.current) return
    announceRef.current = false
    announcingRef.current = true
    try {
      window.dispatchEvent(
        new CustomEvent<SyncDetail>(LOCAL_STORAGE_SYNC_EVENT, { detail: { key, value } })
      )
    } finally {
      announcingRef.current = false
    }
  }, [key, value])

  useEffect(() => {
    function onSync(e: Event) {
      const detail = (e as CustomEvent<SyncDetail>).detail
      if (!detail || detail.key !== key) return
      // Not the writer's own copy: the value announced is the one last drawn,
      // and a newer write may already be waiting behind it, which taking this
      // one back would undo.
      if (announcingRef.current) return
      setValue(detail.value as T)
    }
    window.addEventListener(LOCAL_STORAGE_SYNC_EVENT, onSync)
    return () => window.removeEventListener(LOCAL_STORAGE_SYNC_EVENT, onSync)
  }, [key])

  useEffect(() => {
    function handler(e: StorageEvent) {
      if (e.key !== key || e.newValue == null) return
      try {
        setValue(JSON.parse(e.newValue) as T)
      } catch {
        /* ignore */
      }
    }
    window.addEventListener('storage', handler)
    return () => window.removeEventListener('storage', handler)
  }, [key])

  return [value, setAndPersist] as const
}
