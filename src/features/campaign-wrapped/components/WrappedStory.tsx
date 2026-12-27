// A Wrapped to flick through, on the whole screen: by its buttons, the arrow
// keys or a swipe.

import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { Told } from '@shared/wrapped/tell'
import { useBackCloses } from '../hooks/useBackCloses'
import { GROUNDS } from '../lib/grounds'
import { CardFace } from './CardFace'
import { RoughEdges } from './RoughEdges'

/** Shorter is a tap, or somebody scrolling down. */
const SWIPE = 60

/** The card, or the exchange in it, where some of it is under the edge. */
const longer = (stage: HTMLElement | null) =>
  [...(stage?.querySelectorAll('.wrapped-card, .wrapped-sheet') ?? [])].find((e) => e.scrollHeight - e.clientHeight - e.scrollTop > 8)

/** Swiping sideways turns the card. Left to it, the browser takes the swipe for
 *  scrolling and swallows the next tap while that runs out. */
function keepSwipes(story: HTMLElement | null) {
  if (!story) return
  let from: Touch
  story.addEventListener('touchstart', (e) => { from = e.touches[0] }, { passive: true })
  story.addEventListener('touchmove', (e) => {
    const { clientX, clientY } = e.touches[0]
    if (e.touches.length === 1 && e.cancelable && Math.abs(clientX - from.clientX) > Math.abs(clientY - from.clientY)) e.preventDefault()
  }, { passive: false })
}

export function WrappedStory({ title, cards, close }: { title: string; cards: readonly Told[]; close: () => void }) {
  const [at, setAt] = useState(0)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const from = useRef<{ x: number; y: number } | null>(null)
  const told = cards[at]
  const leave = useBackCloses(close)
  const stage = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  /** Whether some of the card lies under the edge of the screen. */
  const look = useCallback(() => setMore(!!longer(stage.current)), [])
  // The dialog comes onto the page a moment after this does.
  const onStage = useCallback((e: HTMLDivElement | null) => {
    stage.current = e
    look()
  }, [look])
  useLayoutEffect(() => {
    look()
    window.addEventListener('resize', look)
    return () => window.removeEventListener('resize', look)
  }, [at, picked, look])
  const go = (to: number) => setAt(Math.max(0, Math.min(cards.length - 1, to)))
  const onKeyDown = ({ key, target, currentTarget }: KeyboardEvent) => {
    // On a button the space bar presses that.
    if (key === 'ArrowRight' || key === 'PageDown' || (key === ' ' && target === currentTarget)) go(at + 1)
    if (key === 'ArrowLeft' || key === 'PageUp') go(at - 1)
    if (key === 'Home') go(0)
    if (key === 'End') go(cards.length - 1)
  }
  const onPointerUp = ({ clientX, clientY }: PointerEvent) => {
    const start = from.current
    from.current = null
    if (!start || Math.abs(clientX - start.x) < SWIPE || Math.abs(clientX - start.x) < 2 * Math.abs(clientY - start.y)) return
    go(at + (clientX < start.x ? 1 : -1))
  }
  const { ink, ground } = GROUNDS[at % GROUNDS.length]
  return (
    <Dialog.Root open onOpenChange={(open) => !open && leave()}>
      <Dialog.Portal>
        <Dialog.Content
          ref={keepSwipes} className="wrapped-story" aria-describedby={undefined} style={{ '--ink': ink, '--ground': ground } as CSSProperties}
          // Not on Close, which the space bar would press in front of everybody.
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus() }}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => { from.current = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY } }}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { from.current = null }}
        >
          <RoughEdges />
          <header>
            <div className="wrapped-segments" aria-hidden="true">
              {cards.map((c, i) => <i key={c.card.id} data-on={i <= at || undefined} />)}
            </div>
            <Dialog.Title>{title}</Dialog.Title>
            <span role="status">{at + 1} of {cards.length}</span>
            <Dialog.Close>Close</Dialog.Close>
          </header>
          <div ref={onStage} className="wrapped-stage" aria-live="polite" onScrollCapture={look}>
            <CardFace key={told.card.id} told={told} at={at} picked={picked[told.card.id] ?? null} pick={(which) => setPicked({ ...picked, [told.card.id]: which })} />
          </div>
          <nav aria-label="Cards">
            {at > 0 && <button type="button" onClick={() => go(at - 1)}>Back</button>}
            {more && <button type="button" className="wrapped-more" onClick={() => { const e = longer(stage.current); e?.scrollBy({ top: e.clientHeight * 0.7, behavior: 'smooth' }) }}>More below</button>}
            <button type="button" className="wrapped-next" onClick={() => go(at === cards.length - 1 ? 0 : at + 1)}>{at === cards.length - 1 ? 'Start again' : 'Next'}</button>
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
