// The end of going through a session's quotes, and the running count that
// leads up to it.

import { useEffect, useRef, type CSSProperties } from 'react'
import { Star } from 'lucide-react'
import type { ExtrasOutput } from '@/features/pipeline'
import { countChoices } from '@shared/engine/pipeline/quoteChoices'
import type { QuoteChoice } from '@shared/engine/pipeline/types'
import { lastWord } from '../lib/quips'

/** The number jumps when it goes up: a new key starts it again. */
export const Tally = ({ kind, n, what }: { kind: QuoteChoice | 'open'; n: number; what: string }) => (
  <div role="listitem" data-choice={kind}>
    {kind === 'favourite' && <Star className="h-4 w-4" fill="currentColor" aria-hidden />}
    <b key={n}>{n}</b> {what}
  </div>
)

export const Sparks = () => (
  <span aria-hidden className="choose-sparks">
    {Array.from({ length: 12 }, (_, i) => (
      <i key={i} style={{ '--turn': `${i * 30}deg` } as CSSProperties} />
    ))}
  </span>
)

export function ChooseFinale({ quotes }: { quotes: ExtrasOutput['quotes'] }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.scrollIntoView?.({ block: 'center' })
  }, [])
  const { favourite, like, out } = countChoices(quotes)
  return (
    <div ref={root} className="choose-finale" role="status">
      <strong className="text-xl">That&apos;s the lot</strong>
      <div role="list" className="choose-tally">
        <Tally kind="favourite" n={favourite} what={favourite === 1 ? 'favourite' : 'favourites'} />
        <Tally kind="like" n={like} what="liked" />
        <Tally kind="out" n={out} what="left out" />
      </div>
      <span className="choose-quip">{lastWord({ favourite, like, out })}</span>
      {favourite > 0 && <Sparks />}
    </div>
  )
}
