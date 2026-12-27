// What is saved in Settings, for features no chronicle run depends on; a run
// takes its own copy of the settings.

import { useEffect, useState } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'

/** Null until it is read. It follows every change saved on this page. */
export function useSavedSettings(): Record<string, unknown> | null {
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null)
  useEffect(() => {
    let gone = false
    const read = () =>
      void apiJson<Record<string, unknown>>('/api/settings', { errorMode: 'status' })
        .then((s) => !gone && setSaved(s))
        .catch(() => {})
    read()
    window.addEventListener(SETTINGS_CHANGED_EVENT, read)
    return () => {
      gone = true
      window.removeEventListener(SETTINGS_CHANGED_EVENT, read)
    }
  }, [])
  return saved
}

/** Whether an optional feature is switched on. */
export const useSettingOn = (key: 'sessionRolls' | 'campaignWrapped'): boolean => useSavedSettings()?.[key] === true
