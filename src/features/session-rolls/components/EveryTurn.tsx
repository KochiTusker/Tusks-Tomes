// Every turn of the session, with what counted and why. Any can be opened.

import { useState } from 'react'
import { Button } from '@/platform/ui/button'
import type { Roll } from '@shared/rolls/rollFile'
import type { SettledTurn } from '@shared/rolls/settledTurns'
import { factsOf, ownerName, WHY } from '../lib/turnWords'
import { timeAt } from '../lib/words'

export function EveryTurn({ playerNames, turns, rollOf, startedAt, onOpen }: {
  playerNames: boolean
  turns: readonly SettledTurn[]
  rollOf: ReadonlyMap<string, Roll>
  startedAt: string | null
  onOpen: (id: string) => void
}) {
  const [filter, setFilter] = useState('all')
  const ownerOf = (t: SettledTurn) => t.owner ?? t.who
  const left = turns.filter((t) => t.status === 'review').length
  const filters: [string, string][] = [
    ['all', 'All'],
    ['check', `To check (${left})`],
    ...[...new Set(turns.map(ownerOf))].map((o): [string, string] => [`by ${o}`, ownerName(o, playerNames)]),
  ]
  const shown = turns.filter((t) => filter === 'all' || (filter === 'check' ? t.status === 'review' : `by ${ownerOf(t)}` === filter))
  return (
    <section className="space-y-3" data-every-turn>
      <h4 tabIndex={-1} data-dice-heading className="text-base font-semibold outline-none">
        Every turn
      </h4>
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
        {filters.map(([key, label]) => (
          <Button key={key} size="sm" variant={filter === key ? 'default' : 'outline'} aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </Button>
        ))}
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {shown.map((t) => (
          <li key={t.id}>
            <button type="button" className="flex w-full flex-wrap items-baseline gap-x-4 gap-y-1 p-3 text-left text-sm hover:bg-muted/40" onClick={() => onOpen(t.id)}>
              <span className="min-w-0 flex-1 basis-52">
                <span className="block font-medium">{factsOf(t, rollOf).title}</span>
                <span className={t.status === 'review' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}>{t.byHand ? 'Set by you.' : WHY[t.reason]}</span>
              </span>
              <span className="text-xs text-muted-foreground">{timeAt(startedAt, t.seconds)}</span>
              <strong className="w-20 text-right">{t.status === 'review' ? 'To check' : t.rolled || 'None'}</strong>
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="text-sm">Nothing left to check.</p>}
      <p className="text-xs text-muted-foreground">Press a turn to see why it counted, or to change it.</p>
    </section>
  )
}
