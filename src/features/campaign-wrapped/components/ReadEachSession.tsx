// Whether an AI reads each new session for Campaign Wrapped automatically: asked
// once, then a switch, the same one in Settings and on the page.

import { useId, useState } from 'react'
import { DESK } from '@/platform/lib/look'
import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import { useSwitch } from '@/platform/hooks/useSwitch'
import { Button } from '@/platform/ui/button'
import { useYes } from '../hooks/useYes'
import { notCovered, yesIn } from '@shared/wrapped/readingYes'
import { NeedsAnAi, NotReadYet, useNotRead } from './NotReadYet'
import { NOT_TRACKED, ReallyOff } from './ReallyOff'

/** `looks`: how often the page was opened. `inWrapped`: on its own page, which
 *  asks who the heroes are itself. */
export function ReadEachSession({ looks = 0, inWrapped = false }: { looks?: number; inWrapped?: boolean }) {
  const saved = useSavedSettings()
  const { on, busy, set } = useSwitch('wrappedReads', saved?.wrappedReads === true)
  const { cost, yes } = useYes(looks)
  const [checking, setChecking] = useState(false)
  const [asking, setAsking] = useState(false)
  const id = useId()
  const notRead = useNotRead(saved, inWrapped ? undefined : null)
  if (!saved) return null
  const missing = <NotReadYet {...notRead} />
  const noAi = !!cost && !cost.ready
  // The server goes by the same: what the yes did not cover is not read.
  const again = saved.wrappedReads === true && cost ? notCovered(yesIn(saved), cost.price) : null
  const start = async () => {
    setChecking(true)
    await yes(({ wrappedReads, ...also }) => set(wrappedReads, also))
    setChecking(false)
  }
  if (typeof saved.wrappedReads !== 'boolean' || again) {
    return (
      <div className="space-y-3 rounded-lg border border-border p-3" role="group" aria-labelledby={`${id}q`} data-wrapped-question>
        <p id={`${id}q`} className="font-medium">
          {again ? `Your AI now ${again === 'charges' ? 'charges' : 'costs more'} for this. Go on reading each new session?` : 'Use a little extra AI after each session?'}
        </p>
        <p className="text-sm">
          {again ? 'You said yes when it cost less, so no new session is read until you answer. ' : 'The counts are free. '}To keep track of crimes, romances, promises, last words and the funniest scenes too, an AI reads each new
          session once its chronicle is saved. {!noAi && cost?.said}
        </p>
        {!noAi && missing}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || checking || !cost?.ready} onClick={() => void start()}>
            Yes, read each new session
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void set(false)}>
            Not now
          </Button>
        </div>
        {noAi && <NeedsAnAi gone={cost?.gone} />}
      </div>
    )
  }
  return (
    <div className="space-y-2" data-wrapped-reads>
      <label className={DESK ? 'desk-check' : 'flex cursor-pointer items-start gap-3'}>
        <input
          type="checkbox"
          role="switch"
          className={DESK ? undefined : 'mt-1 h-4 w-4 shrink-0'}
          aria-labelledby={`${id}t`}
          aria-describedby={`${id}a`}
          checked={on}
          disabled={busy || checking || (!on && !cost?.ready)}
          onChange={(e) => (e.target.checked ? void start() : setAsking(true))}
        />
        <span className="space-y-1 text-sm">
          <span id={`${id}t`} className="block font-medium">Read each new session automatically</span>
          <span id={`${id}a`} className="block text-muted-foreground">
            Once its chronicle is saved, an AI looks for crimes, romances, promises and more. {!noAi && cost?.said} You can keep the AI away from any one session when you add it.
          </span>
        </span>
      </label>
      {noAi ? <NeedsAnAi gone={cost?.gone} /> : on && missing}
      <ReallyOff
        asking={asking}
        title="Stop reading new sessions?"
        off="Stop reading them"
        onKeep={() => setAsking(false)}
        onOff={() => {
          setAsking(false)
          void set(false)
        }}
      >
        <p>In new sessions these will no longer be tracked: {NOT_TRACKED}. If one is being read now, that stops.</p>
        <p>Everything found so far is kept, and the free counts go on. You can have the sessions you miss read later, with the button in Campaign Wrapped.</p>
      </ReallyOff>
    </div>
  )
}
