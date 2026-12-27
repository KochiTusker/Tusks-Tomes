// The connection the next run will use, kept up with changes to the keys, the
// sign-ins and the choice in Settings. Every screen that names it reads it here.
import { useEffect, useState } from 'react'
import { connectionInUse, listConfiguredCloudKeyOptions, type CloudKeyOption } from '@shared/engine/providers/cloudKeys'
import { getProvidersSummary, subscribeProviders } from '@shared/engine/providers/providerSettings'
import { getRouting } from '@shared/engine/routing/routing'
import { ACTIVE_PROVIDER_CHANGED_EVENT, CONNECTION_STATUS_CHANGED_EVENT } from '@/platform/lib/appEvents'

export type ActiveConnection = {
  /** False until the first answer: nothing can be said about keys yet. */
  hasLoaded: boolean
  options: CloudKeyOption[]
  active: CloudKeyOption | null
  /** `active` was chosen, and this computer has no key or tool for it. */
  notConnected: boolean
  /** The plans signed in to on this computer. */
  plans: CloudKeyOption[]
}

const NONE = { options: [], active: null, notConnected: false, plans: [] }

export function useActiveConnection(): ActiveConnection {
  const [now, setNow] = useState<ActiveConnection>({ hasLoaded: false, ...NONE })

  useEffect(() => {
    // Only the newest read may land: a slow one would bring back what it
    // found before a sign-in or a key.
    let latest = 0
    function load() {
      const mine = ++latest
      Promise.all([getProvidersSummary(), getRouting()])
        .then(([summary, routing]) => {
          if (mine !== latest) return
          const options = listConfiguredCloudKeyOptions(summary)
          const inUse = connectionInUse(summary, routing)
          setNow({
            hasLoaded: true,
            options,
            active: inUse?.option ?? null,
            notConnected: inUse?.connected === false,
            plans: options.filter((o) => summary.signedIn?.some((slot) => slot === o.slot)),
          })
        })
        .catch(() => {
          // Nothing to show is loaded too: the card about no connection says
          // more than an empty page for as long as the server is down.
          if (mine === latest) setNow({ hasLoaded: true, ...NONE })
        })
    }
    load()
    const unsubscribe = subscribeProviders(load)
    const events = [ACTIVE_PROVIDER_CHANGED_EVENT, CONNECTION_STATUS_CHANGED_EVENT]
    for (const e of events) window.addEventListener(e, load)
    return () => {
      latest = -1
      unsubscribe()
      for (const e of events) window.removeEventListener(e, load)
    }
  }, [])

  return now
}
