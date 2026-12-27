import { useEffect, useState } from 'react'
import {
  fetchConfiguredCloudKeyOptions,
  hasApiKey,
  isLocalProvider,
  subscribeProviders,
} from '@/features/providers'
import { getRouting, ROUTABLE_PHASES, type RoutingDocument } from '@/features/routing'
import {
  ACTIVE_PROVIDER_CHANGED_EVENT,
  CONNECTION_STATUS_CHANGED_EVENT,
} from '@/platform/lib/appEvents'

/** True when every phase runs on a local runner, which needs no connection.
 *  A Claude Code or Codex phase is not counted here: an installed CLI is
 *  already listed among the configured connections, and one that is missing
 *  is exactly what the card should say. */
function routingIsAllLocal(routing: RoutingDocument | null): boolean {
  if (!routing) return false
  return ROUTABLE_PHASES.every((phase) => routing.perPhase?.[phase]?.target === 'local')
}

/** Whether a cloud run has no connection at all to use, and whether a Paid
 *  Gemini key is configured (which the rate-limit dialog offers as a
 *  fallback). Re-read whenever the provider changes, a key is saved or a
 *  connection's status changes, so the "nothing connected" card does not
 *  outlive the setup that fixed it. */
export function useCloudKeyStatus(): { apiKeyMissing: boolean; paidKeyAvailable: boolean } {
  const [options, setOptions] = useState<Array<{ id: string }> | null>(null)
  const [routing, setRouting] = useState<RoutingDocument | null>(null)

  useEffect(() => {
    let cancelled = false
    // Only the newest read may land: an older one that answers late would
    // otherwise bring the card back.
    let latest = 0
    function refresh() {
      const seq = ++latest
      Promise.all([
        fetchConfiguredCloudKeyOptions().catch(() => []),
        getRouting().catch(() => null),
      ]).then(([opts, r]) => {
        if (cancelled || seq !== latest) return
        setOptions(opts)
        setRouting(r)
      })
    }
    refresh()
    const unsub = subscribeProviders(refresh)
    window.addEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, refresh)
    window.addEventListener(CONNECTION_STATUS_CHANGED_EVENT, refresh)
    return () => {
      cancelled = true
      unsub()
      window.removeEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, refresh)
      window.removeEventListener(CONNECTION_STATUS_CHANGED_EVENT, refresh)
    }
  }, [])

  const apiKeyMissing =
    !isLocalProvider() &&
    options !== null &&
    options.length === 0 &&
    !hasApiKey() &&
    !routingIsAllLocal(routing)
  const paidKeyAvailable = options?.some((o) => o.id === 'gemini-paid') ?? false
  return { apiKeyMissing, paidKeyAvailable }
}
