// Campaign Wrapped beside a finished chronicle: offered once, and while it is
// on, how far the reading of its session is.

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button, Card } from '@/platform/desk'
import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import { isStatus } from '@shared/engine/platform/apiClient'
import { saveSettings } from '@/platform/lib/saveSettings'
import { useYes } from '../hooks/useYes'
import { NeedsAnAi } from './NotReadYet'
import { NOW_ON, SessionRead, WHERE_IT_IS } from './SessionRead'

/** `onOpen`: `question`, when the page has one to answer. */
export function WrappedOffer({ chronicleId, onOpen }: { chronicleId: string; onOpen: (question: boolean) => void }) {
  const saved = useSavedSettings()
  const [started, setStarted] = useState<{ reads: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  /** Settings can't be changed here, such as on another device. */
  const [refused, setRefused] = useState(false)
  // What it says holds until the user switches it off again, elsewhere.
  const wasOn = useRef(false)
  useEffect(() => {
    if (!started || !saved) return
    const on = saved.campaignWrapped === true && (!started.reads || saved.wrappedReads === true)
    if (wasOn.current && !on) setStarted(null)
    wasOn.current = on
  }, [started, saved])
  const beside = saved?.wrappedOffer ?? null
  const offers = !!saved && !refused && saved.campaignWrapped !== true && (beside === null || beside === chronicleId)
  const first = offers && beside === null
  const seen = () => {
    // Beside this one, so no later chronicle brings it up again.
    if (first) void saveSettings({ wrappedOffer: chronicleId }).catch(() => setRefused(true))
  }

  const answer = async (choice: Record<string, unknown>) => {
    setBusy(true)
    try {
      await saveSettings({ ...choice, wrappedOffer: 'answered' })
      return true
    } catch (err) {
      toast.error(`Couldn't save that: ${(err as Error).message}`)
      setRefused(isStatus(err, 403))
      return false
    } finally {
      setBusy(false)
    }
  }
  const start = async (choice: { wrappedReads: boolean }) => {
    if (await answer({ campaignWrapped: true, ...choice })) setStarted({ reads: choice.wrappedReads })
  }

  if (started && !started.reads) {
    return (
      <Card title={NOW_ON}>
        <div className="space-y-3">
          <p>{WHERE_IT_IS}</p>
          <Button onClick={() => onOpen(false)}>Open Wrapped</Button>
        </div>
      </Card>
    )
  }
  if (saved && (started || saved.campaignWrapped === true)) return <SessionRead justOn={!!started} chronicleId={chronicleId} saved={saved} onOpen={onOpen} />
  return offers ? <Offer busy={busy} onSeen={seen} onStart={start} onNo={() => void answer({})} /> : null
}

function Offer({ busy, onSeen, onStart, onNo }: {
  busy: boolean
  /** It came on screen: its page may be hidden behind another. */
  onSeen: () => void
  onStart: (choice: { wrappedReads: boolean }) => Promise<void>
  onNo: () => void
}) {
  const { cost, yes } = useYes()
  const [checking, setChecking] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const tell = useRef(onSeen)
  tell.current = onSeen
  useEffect(() => {
    const watch = new IntersectionObserver((all) => {
      if (!all.some((one) => one.isIntersecting)) return
      watch.disconnect()
      tell.current()
    })
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const start = async () => {
    setChecking(true)
    await yes(onStart)
    setChecking(false)
  }
  return (
    <Card title="Want a Campaign Wrapped one day?">
      <div className="space-y-3" data-wrapped-offer ref={box}>
        <p>
          Tomes can keep a tally as you play, and after ten or a hundred sessions turn it into cards for your table: the best quotes, the running
          jokes, the crimes.
        </p>
        <p className="desk-quiet">
          For crimes, romances and promises it uses a little extra AI after each session. {cost?.ready && cost.said} Without that it only counts, which is free. You can
          change it at any time in Settings, under Add-ons.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy || checking || !cost?.ready} onClick={() => void start()}>Start tracking</Button>
          <Button disabled={busy} onClick={() => void onStart({ wrappedReads: false })}>Only the free counts</Button>
          <Button disabled={busy} onClick={onNo}>No thanks</Button>
        </div>
        {cost && !cost.ready && <NeedsAnAi gone={cost.gone} />}
      </div>
    </Card>
  )
}
