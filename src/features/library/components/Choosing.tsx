// The Quotes tab where the user can go through the quotes themselves: the offer
// to, the quotes one at a time, and what they kept once they are through.

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { ExtrasOutput } from '@/features/pipeline'
import { countChoices, finishChoosing, idsWithin, openAgain, quoteId } from '@shared/engine/pipeline/quoteChoices'
import { readyToShare } from '@shared/engine/pipeline/readyToShare'
import { usePlayerNames } from '../hooks/useReadyToShare'
import type { SavingLater } from '../hooks/useSaveLater'
import { copyText } from '../lib/saveAs'
import { ChooseCard } from './ChooseCard'
import { ChooseFinale } from './ChooseFinale'
import { ChooseQuotes } from './ChooseQuotes'
import { QuoteList, QuotesView } from './ExtrasViews'
import './choose.css'

/** All of them, or one decided again. */
export type Now = 'all' | { id: string } | null

interface Props {
  /** As the page shows them: names can be left out. */
  extras: ExtrasOutput
  saving: SavingLater
  source: string | undefined
  now: Now
  onNow: (now: Now) => void
}

export function Choosing({ extras, saving, source, now, onNow }: Props) {
  const [isJustDone, setJustDone] = useState(false)
  const playerNames = usePlayerNames() === true
  // The page shows the quotes one for one as they are kept, so a choice still
  // being saved goes by the place. Two still being joined have none there yet.
  const shown = useMemo((): ExtrasOutput => {
    const { extras: kept } = saving
    if (!kept) return extras
    if (saving.isReshaped) return readyToShare({ chronicle: '', extras: kept, condensed: null }, { playerNames, transcript: source }).extras!
    return { ...extras, chosen: kept.chosen, quotes: extras.quotes.map(({ choice: _, ...q }, i) => ({ ...q, ...(kept.quotes[i].choice && { choice: kept.quotes[i].choice }) })) }
  }, [saving, extras, playerNames, source])
  const ids = useMemo(() => (saving.extras?.quotes ?? []).map(quoteId), [saving.extras])

  const finish = (isEarly: boolean) => {
    const open = isEarly ? (saving.extras?.quotes ?? []).filter((_, i) => !shown.quotes[i]?.choice) : []
    const rest = open.flatMap(idsWithin)
    const wasChosen = !!shown.chosen
    void saving.change((e) => finishChoosing(e, rest))
    setJustDone(true)
    onNow(null)
    if (open.length)
      toast.success(`Done. The other ${open.length} ${open.length === 1 ? 'is' : 'are'} left out.`, {
        duration: 10_000,
        action: { label: 'Undo', onClick: () => void saving.change((e) => openAgain(e, rest, wasChosen)) },
      })
  }

  // The keyboard goes on from the card that takes the quotes' place.
  const offer = useRef<HTMLDivElement>(null)
  const isOpen = !!now && !!saving.extras && (now === 'all' || ids.includes(now.id))
  const wasOpen = useRef(isOpen)
  useEffect(() => {
    if (wasOpen.current && !isOpen && document.activeElement === document.body) offer.current?.querySelector('button')?.focus({ preventScroll: true })
    wasOpen.current = isOpen
  }, [isOpen])
  if (isOpen)
    return <ChooseQuotes shown={shown} own={saving.extras!} ids={ids} source={source} saving={saving} only={now === 'all' ? undefined : now.id} onOnly={(id) => onNow({ id })} onFinish={finish} onClose={() => onNow(null)} />

  const again = (quote: ExtrasOutput['quotes'][number]) => {
    setJustDone(false)
    onNow({ id: ids[shown.quotes.indexOf(quote)] })
  }
  const out = shown.quotes.filter((q) => q.choice === 'out')
  const isKept = shown.quotes.some((q) => q.choice && q.choice !== 'out')
  return (
    <>
      {isJustDone && shown.chosen && <ChooseFinale quotes={shown.quotes} />}
      <div ref={offer}>
        <ChooseCard
          extras={shown}
          isJustDone={isJustDone}
          onOpen={() => {
            // The last open one was removed: nothing is left to ask.
            if (!shown.chosen && !countChoices(shown.quotes).open) return finish(false)
            setJustDone(false)
            onNow('all')
          }}
        />
      </div>
      {shown.chosen && (
        <>
          {isKept && <QuotesView extras={shown} onCopy={copyText} onChange={again} />}
          {out.length > 0 && (
            <details data-left-out>
              <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">Left out ({out.length})</summary>
              <p className="pb-2 text-sm text-muted-foreground">
                In no file you save from here, but not lost. Campaign Wrapped still counts what was said in them: swear words, laughs and running jokes.
              </p>
              <QuoteList quotes={out} part onCopy={copyText} onChange={again} />
            </details>
          )}
        </>
      )}
    </>
  )
}
