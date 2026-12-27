import { useEffect, useState } from 'react'
import { PROVIDERS_CHANGED_EVENT } from '@/features/providers'
import { Gift } from 'lucide-react'
import { wrappedSession, type RunSession } from '@/features/routing'
import { ACTIVE_PROVIDER_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import { notCovered, yesIn, type ReadingPrice } from '@shared/wrapped/readingYes'
import type { OutputSelection } from '@shared/engine/pipeline/types'
import { about } from './WhoPays'

/** What would read this session for Campaign Wrapped: the AI chosen for that
 *  alone, or else the run's own. Null while that is not known. */
export function useWrappedSession(run: RunSession | null): RunSession | null {
  const [own, setOwn] = useState<RunSession | null | undefined>(undefined)
  useEffect(() => {
    let asked = 0
    const look = () => {
      const mine = ++asked
      void wrappedSession().then((s) => mine === asked && setOwn(s), () => mine === asked && setOwn(undefined))
    }
    look()
    window.addEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, look)
    window.addEventListener(PROVIDERS_CHANGED_EVENT, look)
    return () => {
      asked = -1
      window.removeEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, look)
      window.removeEventListener(PROVIDERS_CHANGED_EVENT, look)
    }
  }, [])
  return own === null ? run : (own ?? null)
}

/** Whether Campaign Wrapped reads each new session, and would this one: null, or
 *  not without another yes. */
export function useWrappedReads(price?: ReadingPrice): 'reads' | 'asksFirst' | null {
  const saved = useSavedSettings()
  if (saved?.campaignWrapped !== true || saved.wrappedReads !== true) return null
  return price && notCovered(yesIn(saved), price) ? 'asksFirst' : 'reads'
}

/** Leaves this one session out of what Campaign Wrapped has an AI read by
 *  itself. Only there for somebody who has it read each new one. `usd`: what
 *  reading this one should cost, where it is paid by use, and `price` what a
 *  yes to it is about: not without that. */
export function WrappedChoice({ value, onChange, usd = 0, price }: { value: OutputSelection; onChange: (value: OutputSelection) => void; usd?: number; price?: ReadingPrice }) {
  const reads = useWrappedReads(price)
  if (!reads) return null
  if (reads === 'asksFirst') {
    return (
      <p className="rounded border p-3 text-xs text-muted-foreground">
        Campaign Wrapped doesn&apos;t read this session: your AI now costs more than you said yes to. The question is on
        its page, under Things that happened.
      </p>
    )
  }
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded border p-3 hover:bg-muted/40">
      <input
        type="checkbox"
        checked={!value.skipWrapped}
        onChange={(e) => {
          const { skipWrapped: _, ...rest } = value
          onChange(e.target.checked ? rest : { ...rest, skipWrapped: true })
        }}
        className="mt-1 h-4 w-4"
        aria-label="Read it for Campaign Wrapped"
      />
      <span className="flex flex-1 flex-col">
        <span className="flex items-center gap-2 font-medium">
          <Gift className="h-4 w-4" /> Campaign Wrapped
        </span>
        <span className="text-xs text-muted-foreground">
          Once the chronicle is saved, an AI reads this session for crimes, romances, promises and more
          {usd > 0 && `, for ${about(usd)}`}. Untick it, and no AI reads this one for Wrapped. The free counts
          still include it, and you can have it read later.
        </span>
      </span>
    </label>
  )
}
