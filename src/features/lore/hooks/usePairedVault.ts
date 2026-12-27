// The Vault finished chronicles can be sent to, kept current: a switch thrown
// in Settings shows on every page that is already open.

import { useCallback, useEffect, useRef, useState } from 'react'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { getVaultPairStatus, type VaultPairStatus } from '../lib/vault'

/** `status` is null until it is known, and where it can't be. Read again
 *  whenever `reread` changes. */
export function usePairedVault(reread?: unknown) {
  const [status, setStatus] = useState<VaultPairStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const asked = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++asked.current
    setLoading(true)
    const [found, problem] = await getVaultPairStatus().then(
      (s) => [s, null] as const,
      (err: Error) => [null, err.message] as const,
    )
    if (mine !== asked.current) return
    setStatus(found)
    setError(problem)
    setLoading(false)
  }, [])
  useEffect(() => {
    const read = () => void refresh()
    read()
    window.addEventListener(SETTINGS_CHANGED_EVENT, read)
    return () => {
      asked.current++
      window.removeEventListener(SETTINGS_CHANGED_EVENT, read)
    }
  }, [refresh, reread])
  return { status, error, loading, refresh }
}
