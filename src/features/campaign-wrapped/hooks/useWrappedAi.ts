// Which AI Campaign Wrapped uses: the one that collects the quotes, until the
// user picks another. It is saved with the rest of Plan & routing.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { fetchConfiguredCloudKeyOptions, isLocalProvider, PROVIDERS_CHANGED_EVENT, type CloudKeyOption } from '@/features/providers'
import { autoResolveSession, connectionOf, sessionOn } from '@/features/routing'
import { ACTIVE_PROVIDER_CHANGED_EVENT, emitActiveProviderChanged } from '@/platform/lib/appEvents'
import { getRouting, putRouting, type PhaseRouteEntry } from '@shared/engine/routing/routing'

const CHANGES = [PROVIDERS_CHANGED_EVENT, ACTIVE_PROVIDER_CHANGED_EVENT]

export type WrappedAi = {
  entry: PhaseRouteEntry | undefined
  options: CloudKeyOption[]
  /** The one of `options` it is on. */
  option: CloudKeyOption | undefined
  /** What collects the quotes, or null when nothing does. */
  quotes: string | null
  /** The model it has there when none is picked. */
  usual: string
  /** What collects the quotes, on a key or plan. */
  quotesOn: { option: CloudKeyOption; model: string } | undefined
}

async function look(): Promise<WrappedAi> {
  const [{ wrapped }, options, session] = await Promise.all([getRouting(), fetchConfiguredCloudKeyOptions(), autoResolveSession({ dryRun: true }).catch(() => null)])
  const option = wrapped && connectionOf(wrapped, options)
  const phase4 = session?.phases.phase4
  const local = isLocalProvider() || phase4?.phaseTarget.target === 'local'
  const byQuotes = phase4 && connectionOf({ target: 'cloud', ...phase4 }, options)
  return {
    entry: wrapped,
    options,
    option,
    quotes: local ? 'on your own computer' : (byQuotes?.short ?? null),
    usual: option ? (await sessionOn(option)).phases.phase4.model : '',
    quotesOn: !local && byQuotes ? { option: byQuotes, model: phase4.model } : undefined,
  }
}

/** Null until it is known. `looks`: how often the page was opened. */
export function useWrappedAi(looks: number) {
  const [ai, setAi] = useState<WrappedAi | null>(null)
  const picks = useRef(0)
  const last = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    let asked = 0
    const ask = () => {
      const mine = ++asked
      void look().then((now) => mine === asked && setAi(now), () => {})
    }
    ask()
    for (const change of CHANGES) window.addEventListener(change, ask)
    return () => {
      asked = -1
      for (const change of CHANGES) window.removeEventListener(change, ask)
    }
  }, [looks])
  // Shown at once, and only the last one is saved: the arrow keys go through a
  // list one by one.
  const choose = useCallback((wrapped: PhaseRouteEntry | undefined) => {
    const mine = ++picks.current
    setAi((was) => was && { ...was, entry: wrapped, option: wrapped && connectionOf(wrapped, was.options), usual: '' })
    last.current = last.current.then(async () => {
      if (mine !== picks.current) return
      try {
        const { warnings } = await putRouting({ ...(await getRouting()), version: 3, wrapped })
        // The page itself says what is wrong with a model of OpenRouter's, from
        // the full list; these know only a few of them.
        if (warnings?.length && !(wrapped?.target === 'cloud' && wrapped.cloudProvider === 'openrouter')) toast.warning(warnings.join(' '))
        if (mine === picks.current) emitActiveProviderChanged()
      } catch (err) {
        toast.error(`Couldn't change the AI for Wrapped: ${(err as Error).message}`)
        setAi(await look().catch(() => null))
      }
    })
  }, [])
  return { ai, choose }
}
