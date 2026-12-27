// A subscription tool's status as its panel shows it, read again together with
// the row it sits in, whichever of the two is asked to check.

import { useCallback, useEffect, useState } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import { CONNECTION_STATUS_CHANGED_EVENT, emitConnectionStatusChanged } from '@/platform/lib/appEvents'

export type CliStatus = {
  installed: boolean
  version: string | null
  authenticated: boolean
  /** Set when the probe could not run at all (server routes/claudeCode.ts). */
  probeFailed?: string
  /** Docker: Sign in downloads the tool when it is missing. */
  installsOnSignIn?: true
  tokenFromEnvironment?: true
}

export function useCliStatus(api: string, connection: string) {
  const [status, setStatus] = useState<CliStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Read now, and again whenever anyone announces a change. Only the latest
  // read counts, so a slow one cannot bring back what it found before.
  useEffect(() => {
    let latest = 0
    const load = async () => {
      const mine = ++latest
      setLoading(true)
      setError(null)
      try {
        const fresh = await apiJson<CliStatus>(`${api}/status`, { errorMode: 'json' })
        if (mine === latest) setStatus(fresh)
      } catch (err) {
        if (mine === latest) setError((err as Error).message)
      } finally {
        if (mine === latest) setLoading(false)
      }
    }
    const onChanged = (e: Event) => {
      if ((e as CustomEvent<{ connection?: string }>).detail?.connection === connection) void load()
    }
    void load()
    window.addEventListener(CONNECTION_STATUS_CHANGED_EVENT, onChanged)
    return () => {
      latest = -1
      window.removeEventListener(CONNECTION_STATUS_CHANGED_EVENT, onChanged)
    }
  }, [api, connection])

  /** Everything on the page that shows this connection reads it again. */
  const recheck = useCallback(() => emitConnectionStatusChanged(connection), [connection])
  return { status, loading, error, recheck }
}
