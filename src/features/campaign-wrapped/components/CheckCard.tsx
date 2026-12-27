// One card on the page where the GM looks them over.

import { useState, type FormEvent } from 'react'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import { howNote } from '@shared/contracts/lineHow'
import { MAX_HEADLINE, MAX_UNDER, type CardBody } from '@shared/contracts/madeWrapped'
import type { Told } from '@shared/wrapped/tell'
import type { Made } from '../hooks/useMade'
import { voiceName } from '../lib/words'

const BY = { tomes: '', ai: "Written by your AI. Check it's true.", you: 'In your words.' }

export function CheckCard({ told, change }: { told: Told; change: Made['change'] }) {
  const { card, kicker, headline, under, by, asks, shown } = told
  const [editing, setEditing] = useState(false)
  const show = (on: boolean) => void change({ kind: 'show', card: card.id, on }).then(() => setTimeout(() => findAgain(card.id)))
  const words = (
    <>
      <span className="block text-sm text-muted-foreground">{kicker}</span>
      <span className="block font-medium">{headline}</span>
      {under && <span className="block text-sm">{under}</span>}
    </>
  )
  return (
    <li className="space-y-2 py-3" data-check-card={card.kind} data-card-id={card.id}>
      {asks ? (
        <div>{words}</div>
      ) : (
        <label className="flex cursor-pointer items-start gap-3">
          <input type="checkbox" className="mt-1 size-5 shrink-0" checked={shown} onChange={(e) => show(e.target.checked)} />
          <span className="min-w-0">{words}</span>
        </label>
      )}
      <div className={`space-y-2 text-sm ${asks ? '' : 'pl-8'}`}>
        {asks && <p>{card.ask}</p>}
        {asks && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" aria-label={`Yes, show it: ${headline}`} onClick={() => show(true)}>Yes, show it</Button>
            <Button size="sm" variant="outline" aria-label={`No, leave it out: ${headline}`} onClick={() => show(false)}>No, leave it out</Button>
          </div>
        )}
        <p className="text-muted-foreground">{card.source}. {BY[by]}</p>
        <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
          {card.behind.length > 0 && <Behind card={card} />}
          {told.pieces.length > 0 && <Pieces told={told} change={change} />}
          {!editing && <button type="button" className="underline underline-offset-2" aria-label={`Change the words: ${headline}`} onClick={() => setEditing(true)}>Change the words</button>}
        </div>
        {editing && <Words told={told} change={change} done={() => setEditing(false)} />}
      </div>
    </li>
  )
}

/** A card that is ticked moves to another list. The keyboard goes with it, or
 *  to the fold it went into. */
function findAgain(id: string) {
  if (document.activeElement !== document.body) return
  const row = document.querySelector(`[data-card-id="${id}"]`)
  const fold = row?.closest('details:not([open])')
  ;(fold?.querySelector('summary') ?? row?.querySelector<HTMLElement>('input, button'))?.focus()
}

function Behind({ card: { behind } }: Pick<Told, 'card'>) {
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer underline underline-offset-2">Where this came from</summary>
      <ul className="mt-2 space-y-2">
        {behind.map((b, i) => (
          <li key={i} className="space-y-1 rounded-md border border-border bg-background/50 p-3">
            {b.lines.map((l, j) => (
              <p key={j} className={l.counted ? '' : 'text-muted-foreground'}><span className="font-semibold">{voiceName(l.voice)}{howNote(l.how)}:</span> {l.text}</p>
            ))}
            <p className="text-muted-foreground">{b.session}</p>
          </li>
        ))}
      </ul>
    </details>
  )
}

const CHOOSE: Partial<Record<CardBody['is'], string>> = { exchange: 'Choose the lines', rows: 'Choose what counts', vote: 'Choose what they vote on', heroes: 'Choose the quotes' }

/** One line, one kill or one hero's quote at a time. */
function Pieces({ told: { card, headline, pieces }, change }: { told: Told; change: Made['change'] }) {
  return (
    <details className="min-w-0" data-pieces>
      <summary className="cursor-pointer underline underline-offset-2" aria-label={`${CHOOSE[card.body.is]}: ${headline}`}>{CHOOSE[card.body.is]}</summary>
      <p className="mt-2 text-muted-foreground">Untick what the table shouldn&apos;t see.{pieces.some((p) => p.last) && ' The rest has to stay: untick the whole card instead.'}</p>
      <ul className="mt-1">
        {pieces.map((p) => (
          <li key={p.at}>
            <label className="flex min-h-9 cursor-pointer items-start gap-3 py-1.5 desk:min-h-11">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={p.on} disabled={p.last} onChange={(e) => void change({ kind: 'piece', card: card.id, piece: p.at, on: e.target.checked })} />
              <span className="min-w-0">{p.who && <span className="font-semibold">{p.who}: </span>}{p.text}</span>
            </label>
          </li>
        ))}
      </ul>
    </details>
  )
}

function Words({ told: { card, headline, under, by }, change, done }: { told: Told; change: Made['change']; done: () => void }) {
  const [typed, setTyped] = useState({ headline, under })
  const save = (e: FormEvent) => {
    e.preventDefault()
    void change({ kind: 'words', card: card.id, words: typed }).then((saved) => saved && done())
  }
  return (
    <form className="space-y-2" onSubmit={save}>
      <label className="block">Headline<Input value={typed.headline} maxLength={MAX_HEADLINE} onChange={(e) => setTyped({ ...typed, headline: e.target.value })} /></label>
      <label className="block">Line under it<Input value={typed.under} maxLength={MAX_UNDER} onChange={(e) => setTyped({ ...typed, under: e.target.value })} /></label>
      <p className="text-muted-foreground">These words are for the tone it is in now. Each tone keeps its own.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!typed.headline.trim()}>Save</Button>
        <Button size="sm" variant="ghost" type="button" onClick={done}>Cancel</Button>
        {by !== 'tomes' && <Button size="sm" variant="outline" type="button" onClick={() => void change({ kind: 'words', card: card.id, words: null }).then((saved) => saved && done())}>Use Tomes&apos; words</Button>}
      </div>
    </form>
  )
}
