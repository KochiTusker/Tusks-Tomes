// One switch kept in settings.json: it moves at once, and back again when it
// couldn't be saved.

import { useState } from 'react'
import { toast } from 'sonner'
import { saveSettings } from '../lib/saveSettings'

/** `onSaved`: for a caller that holds the saved value itself. */
export function useSwitch(field: string, saved: boolean, onSaved?: (on: boolean) => void) {
  const [moving, setMoving] = useState<boolean | null>(null)
  /** `also`: other settings that change with it. */
  const set = async (on: boolean, also: Record<string, unknown> = {}) => {
    setMoving(on)
    try {
      await saveSettings({ ...also, [field]: on })
      onSaved?.(on)
    } catch (err) {
      setMoving(null)
      toast.error(`Couldn't save that setting: ${(err as Error).message}`)
    }
  }
  // What was asked for stands until the saved value has caught up with it.
  if (moving !== null && moving === saved) setMoving(null)
  return { on: moving ?? saved, busy: moving !== null, set }
}
