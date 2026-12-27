// The quotes of a session one at a time, in the order they were said: dragged
// or pressed to the left to leave one out, up for a favourite, right for one
// that is liked. Every decision is saved, so it can be left at any quote.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { Star } from 'lucide-react'
import { Button } from '@/platform/desk'
import { LEFT_OUT, quoteToPlainText, shownQuote, withGaps, type ExtrasOutput, type Quote } from '@/features/pipeline'
import { shortForm } from '@shared/engine/pipeline/mainQuotes'
import { asOneQuote, changeLines, choose, countChoices, joinQuotes, linesBack, quoteId, splitQuote } from '@shared/engine/pipeline/quoteChoices'
import { quoteLines } from '@shared/engine/pipeline/quoteLines'
import { readyToShare } from '@shared/engine/pipeline/readyToShare'
import type { QuoteChoice, QuoteTurn } from '@shared/engine/pipeline/types'
import { usePlayerNames } from '../hooks/useReadyToShare'
import type { SavingLater } from '../hooks/useSaveLater'
import type { ExtrasChange } from '../lib/removing'
import { quipFor } from '../lib/quips'
import { KINDS, SaidLine } from './ExtrasViews'
import { Sparks, Tally } from './ChooseFinale'
import { QuoteLinesEditor } from './QuoteLinesEditor'

const WAYS = [
  { choice: 'out', label: 'Leave out', now: 'Left out', key: 'A' },
  { choice: 'favourite', label: 'Favourite', now: 'Favourite', key: 'S' },
  { choice: 'like', label: 'Like', now: 'Liked', key: 'D' },
] as const satisfies readonly { choice: QuoteChoice; label: string; now: string; key: string }[]
const KEYS: Record<string, QuoteChoice> = { a: 'out', arrowleft: 'out', s: 'favourite', arrowup: 'favourite', d: 'like', arrowright: 'like' }

/** How far, in pixels, a card is dragged before it counts. */
const FAR_ENOUGH = 90
/** Less than this is a press with an unsteady hand. */
const A_DRAG = 8
/** More lines than a small screen holds. */
const LONG = 8

interface Props {
  /** The quotes as the page shows them, and as the session has them. */
  shown: ExtrasOutput
  own: ExtrasOutput
  ids: readonly string[]
  source: string | undefined
  /** A choice shows at once and is saved behind it. */
  saving: Pick<SavingLater, 'change' | 'tryChange' | 'isFailed'>
  /** Only this one is decided again. */
  only?: string
  /** That one goes by another name once it is joined or split. */
  onOnly: (id: string) => void
  /** `isEarly`: before every quote was seen. */
  onFinish: (isEarly: boolean) => void
  onClose: () => void
}

export function ChooseQuotes({ shown, own, ids, source, saving, only, onOnly, onFinish, onClose }: Props) {
  const { quotes } = shown
  // Once through, all of them are gone over again; else the open ones.
  const [isAgain] = useState(() => !only && !quotes.some((q) => !q.choice))
  // Known by what it says: one found or removed meanwhile moves the others.
  const [here, setHere] = useState(() => only ?? ids[isAgain ? 0 : quotes.findIndex((q) => !q.choice)])
  const [undo, setUndo] = useState<{ id: string; back: ExtrasChange; now?: QuoteChoice }[]>([])
  const [gone, setGone] = useState<{ quote: Quote; choice: QuoteChoice; from: CSSProperties; n: number } | null>(null)
  const [said, setSaid] = useState('')
  const [isStopping, setStopping] = useState(false)
  /** Whose lines are changed. */
  const [editing, setEditing] = useState<string | null>(null)
  const isEditing = editing !== null
  const [isWhole, setWhole] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const at = ids.includes(here) ? ids.indexOf(here) : Math.max(0, quotes.findIndex((q) => !q.choice))
  const quote = quotes[at]
  const count = countChoices(quotes)
  const all = quotes.length

  useEffect(() => {
    root.current?.scrollIntoView?.({ block: 'start' })
  }, [])
  // After the lines too, so the keys go on.
  useEffect(() => {
    if (!isEditing) card.current?.focus({ preventScroll: true })
  }, [isEditing])

  function goTo(id: string) {
    if (only) onOnly(id)
    // After reading down a long one, the next starts at its first line.
    if (root.current && root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView?.({ block: 'start' })
    setHere(id)
    setWhole(false)
    setStopping(false)
    card.current?.focus({ preventScroll: true })
  }

  function decide(choice: QuoteChoice, from: CSSProperties = {}) {
    if (!quote) return
    const id = ids[at]
    void saving.change((extras) => choose(extras, id, choice))
    if (only) return onClose()
    // Two that say the same are decided as one.
    const next = ids.findIndex((other, i) => other !== id && (isAgain ? i > at && ids.indexOf(other) === i : !quotes[i].choice))
    if (next < 0) return onFinish(false)
    const was = quote.choice
    setUndo((earlier) => [...earlier, { id, back: (extras) => choose(extras, id, was), now: choice }])
    setGone({ quote, choice, from, n: (gone?.n ?? 0) + 1 })
    setSaid(`${WAYS.find((w) => w.choice === choice)!.now}.`)
    goTo(ids[next])
  }

  function takeBack() {
    const last = undo.at(-1)
    if (!last) return
    void saving.change(last.back)
    setUndo(undo.slice(0, -1))
    setGone(null)
    setSaid('Undone.')
    goTo(last.id)
  }

  const read = useMemo(() => quoteLines(source), [source])
  /** The quote after this one, when it is from the same encounter. */
  const next = useMemo(() => (read.isNextNear(own.quotes, at) ? quotes[at + 1] : undefined), [read, own, quotes, at])

  /** Shows at once, like a choice. */
  function remake(change: ExtrasChange, back: ExtrasChange, id: string, now: string) {
    void saving.change(change)
    setUndo((earlier) => [...earlier, { id: ids[at], back }])
    setGone(null)
    setSaid(now)
    goTo(id)
  }
  function joinNext() {
    if (!next) return
    const one = asOneQuote(own.quotes[at], own.quotes[at + 1], read.linesWithNext(own.quotes, at))
    const id = quoteId(one)
    remake((extras) => joinQuotes(extras, one), (extras) => splitQuote(extras, id), id, 'Joined.')
  }
  function split() {
    const one = own.quotes[at]
    if (one.pieces) remake((extras) => splitQuote(extras, ids[at]), (extras) => joinQuotes(extras, one), quoteId(one.pieces[0]), 'Split again.')
  }

  const stop = () => (only || isAgain ? onClose() : setStopping(!isStopping))

  const onKey = useRef<(e: KeyboardEvent) => void>(undefined)
  useEffect(() => {
    onKey.current = (e) => {
      const target = e.target instanceof Element ? e.target : null
      // Kept on a page that is not the one shown, it must not answer.
      const isElsewhere = root.current?.checkVisibility?.() === false || !!target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="tablist"]')
      if (isEditing || isElsewhere || e.repeat || e.altKey || e.defaultPrevented) return
      const key = e.key.toLowerCase()
      const isUndo = key === 'z' && !e.shiftKey
      if ((e.ctrlKey || e.metaKey) && !isUndo) return
      const choice = KEYS[key]
      const act = isUndo ? takeBack : choice ? () => decide(choice) : key === 'e' ? () => setEditing(ids[at]) : key === 'j' && next ? joinNext : key === 'escape' ? stop : null
      if (!act) return
      e.preventDefault()
      act()
    }
  })
  useEffect(() => {
    const press = (e: KeyboardEvent) => onKey.current?.(e)
    document.addEventListener('keydown', press)
    return () => document.removeEventListener('keydown', press)
  }, [])

  const drag = useDrag(card, decide)
  const nameless = useNameless(source, own)

  if (!quote) return null
  if (isEditing)
    return (
      <div ref={root} className="choose">
        <QuoteLinesEditor
          found={read.rowsOf(own.quotes, at)}
          hasTranscript={!!source?.trim()}
          isChanged={!!quote.was}
          nameless={nameless}
          onSave={async (turns) => {
            const before = own.quotes[at]
            if (!(await saving.tryChange((extras) => changeLines(extras, editing, turns)))) return
            setUndo((earlier) => [...earlier, { id: editing, back: (extras) => linesBack(extras, before) }])
            setEditing(null)
          }}
          onCancel={() => setEditing(null)}
        />
      </div>
    )

  const kept = count.favourite + count.like
  const short = shortForm(quote)
  const hidden = shownQuote(quote).length - shownQuote(short).length
  const isLong = shownQuote(isWhole ? quote : short).length > LONG
  const done = isAgain ? at : all - count.open
  return (
    <div ref={root} className="choose" data-testid="choose-quotes">
      <div className="choose-top">
        <h2>
          Quote {at + 1} of {all}
        </h2>
        <Button onClick={stop}>{only || isAgain ? 'Back' : 'Stop here'}</Button>
      </div>
      {!only && (
        <>
          <div className="choose-progress" role="progressbar" aria-label={isAgain ? 'Quotes gone over' : 'Quotes decided'} aria-valuemin={0} aria-valuemax={all} aria-valuenow={done}>
            <i style={{ width: `${(done / all) * 100}%` }} />
          </div>
          <div role="list" className="choose-tally" aria-label="So far">
            <Tally kind="favourite" n={count.favourite} what={count.favourite === 1 ? 'favourite' : 'favourites'} />
            <Tally kind="like" n={count.like} what="liked" />
            <Tally kind="out" n={count.out} what="left out" />
            {!isAgain && <Tally kind="open" n={count.open} what="to go" />}
          </div>
        </>
      )}
      <p role="status" className="sr-only">
        {said && `${said} Quote ${at + 1} of ${all}: ${quoteToPlainText(short)}`}
      </p>
      {isStopping && (
        <div className="choose-ask">
          <p>{saving.isFailed ? 'Your last choices are not saved yet. Press Try again above before you go.' : 'Your choices are saved either way.'}</p>
          <div className="flex flex-wrap gap-3">
            <Button go autoFocus onClick={onClose}>
              Carry on another time
            </Button>
            {kept > 0 && <Button onClick={() => onFinish(true)}>{`Finish now and leave out the other ${count.open}`}</Button>}
            <Button
              onClick={() => {
                setStopping(false)
                card.current?.focus()
              }}
            >
              Keep going
            </Button>
          </div>
        </div>
      )}
      <div className="choose-pile">
        <div ref={card} tabIndex={-1} role="group" aria-label={`Quote ${at + 1} of ${all}`} className="choose-card" data-long={isLong || undefined} {...drag}>
          {WAYS.map(({ choice, label }) => (
            <span key={choice} aria-hidden className="choose-stamp" data-choice={choice}>
              {label}
            </span>
          ))}
          <div key={at} className="choose-words">
            <QuoteOnCard quote={isWhole ? quote : short} />
            <div className="choose-links">
              {short !== quote && (
                <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)}>
                  {isWhole ? 'Show the short form' : `Show the whole exchange${hidden > 0 ? ` (${hidden} more ${hidden === 1 ? 'line' : 'lines'})` : ''}`}
                </button>
              )}
              <button type="button" onClick={() => setEditing(ids[at])}>
                {quote.was ? 'You changed this one. Change the lines' : 'Cut off or misheard? Change the lines'}
              </button>
              {quote.pieces && (
                <button type="button" onClick={split}>
                  Joined by you. Split again
                </button>
              )}
            </div>
          </div>
        </div>
        {gone && (
          <div key={gone.n} aria-hidden className="choose-card choose-gone" data-choice={gone.choice} style={gone.from} onAnimationEnd={(e) => e.target === e.currentTarget && setGone(null)}>
            <span className="choose-stamp" data-choice={gone.choice}>
              {WAYS.find((w) => w.choice === gone.choice)!.label}
            </span>
            <div className="choose-words">
              <QuoteOnCard quote={shortForm(gone.quote)} />
            </div>
          </div>
        )}
        {gone?.choice === 'favourite' && <Sparks key={`sparks ${gone.n}`} />}
      </div>
      <div className="choose-foot">
        {next && (
          <div className="choose-next">
            <p>
              <b>Same encounter, next quote:</b> <span>{quoteToPlainText({ ...shortForm(next), context: undefined })}</span>
            </p>
            <Button onClick={joinNext} aria-keyshortcuts="J">
              <kbd aria-hidden>J</kbd> Join
            </Button>
          </div>
        )}
        <div className="choose-ways">
          {WAYS.map(({ choice, label, key }) => (
            <button key={choice} type="button" data-choice={choice} aria-pressed={quote.choice === choice} aria-keyshortcuts={key} onClick={() => decide(choice)}>
              <kbd aria-hidden>{key}</kbd>
              {choice === 'favourite' && <Star className="h-5 w-5" fill="currentColor" aria-hidden />}
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="choose-under">
        {undo.length > 0 ? (
          <button type="button" onClick={takeBack}>
            Undo the last one
          </button>
        ) : (
          <span />
        )}
        <span className="choose-quip">{quipFor(undo.length, undo.at(-1)?.now)}</span>
        <span className="choose-keys">
          Or drag the card left, up or right. <kbd>Z</kbd> undo, <kbd>E</kbd> change the lines
        </span>
      </div>
    </div>
  )
}

function QuoteOnCard({ quote }: { quote: Quote }) {
  const lines = shownQuote(quote)
  return (
    <>
      <div className="choose-about">
        <span className="choose-kind">{KINDS[quote.kind ?? 'funny']}</span>
        {quote.context}
      </div>
      {withGaps<ReactNode>(lines, (line) => <SaidLine line={line} />, <span aria-label="Some lines left out">{LEFT_OUT}</span>).map((line, i) => (
        <div key={i} className="choose-line">
          {line}
        </div>
      ))}
    </>
  )
}

/** The lines as the page may show them: the transcript's tags hold who plays
 *  whom. */
function useNameless(transcript: string | undefined, own: ExtrasOutput): (turns: QuoteTurn[]) => QuoteTurn[] {
  const playerNames = usePlayerNames() === true
  return useMemo(() => {
    // Told from the whole transcript and every quote, so once for each person is enough.
    const known = new Map<string, string>()
    const nameOf = (speaker: string): string => {
      const extras: ExtrasOutput = { jests: [], gore: [], quotes: [{ speaker, line: '-' }, ...own.quotes] }
      const name = known.get(speaker) ?? readyToShare({ chronicle: '', extras, condensed: null }, { playerNames, transcript }).extras!.quotes[0].speaker
      known.set(speaker, name)
      return name
    }
    return (turns) => turns.map((t) => ({ ...t, speaker: nameOf(t.speaker) }))
  }, [playerNames, transcript, own])
}

/** Dragging the card, straight on its style: a render for every pixel would lag
 *  behind the hand. */
function useDrag(card: RefObject<HTMLDivElement | null>, decide: (choice: QuoteChoice, from: CSSProperties) => void) {
  const from = useRef<{ x: number; y: number; isHeld: boolean } | null>(null)
  const wasDragged = useRef(false)

  /** Where the card is, which way that is, and how nearly it is far enough. */
  function place(e: PointerEvent) {
    const x = e.clientX - from.current!.x
    const y = Math.min(0, e.clientY - from.current!.y)
    const isUp = -y > Math.abs(x)
    const choice: QuoteChoice = isUp ? 'favourite' : x > 0 ? 'like' : 'out'
    const far = isUp ? -y : Math.abs(x)
    const style = { '--x': `${x}px`, '--y': `${isUp ? y : y / 3}px`, '--lean': `${isUp ? 0 : x / 24}deg`, '--sure': String(Math.min(1, far / FAR_ENOUGH)) }
    return { far, choice, style }
  }
  function letGo() {
    from.current = null
    const el = card.current
    if (!el) return
    delete el.dataset.held
    delete el.dataset.choice
    for (const name of ['--x', '--y', '--lean', '--sure']) el.style.removeProperty(name)
  }

  return {
    onPointerDown: (e: PointerEvent) => {
      wasDragged.current = false
      if (e.button === 0) from.current = { x: e.clientX, y: e.clientY, isHeld: false }
    },
    onPointerMove: (e: PointerEvent) => {
      const el = card.current
      if (!from.current || !el) return
      const { far, choice, style } = place(e)
      if (!from.current.isHeld) {
        if (far < A_DRAG) return
        from.current.isHeld = true
        wasDragged.current = true
        el.setPointerCapture?.(e.pointerId)
        el.dataset.held = ''
      }
      el.dataset.choice = choice
      for (const [name, value] of Object.entries(style)) el.style.setProperty(name, value)
    },
    onPointerUp: (e: PointerEvent) => {
      if (!from.current) return
      const { far, choice, style } = place(e)
      const isDecided = from.current.isHeld && far >= FAR_ENOUGH
      letGo()
      if (isDecided) decide(choice, style as CSSProperties)
    },
    onPointerCancel: letGo,
    // Let go over a link after a drag: that is no press.
    onClickCapture: (e: MouseEvent) => {
      if (wasDragged.current) e.stopPropagation()
      wasDragged.current = false
    },
  }
}
