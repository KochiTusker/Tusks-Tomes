import { useEffect, useState } from 'react'
import { SETTINGS_REPLACED_EVENT } from '@/platform/lib/appEvents'

/** A React key for the settings cards: it moves when the settings they read are
 *  no longer in force, so they read again. */
export function useSettingsReplaced(): number {
  const [times, setTimes] = useState(0)
  useEffect(() => {
    const bump = () => setTimes((n) => n + 1)
    window.addEventListener(SETTINGS_REPLACED_EVENT, bump)
    return () => window.removeEventListener(SETTINGS_REPLACED_EVENT, bump)
  }, [])
  return times
}
