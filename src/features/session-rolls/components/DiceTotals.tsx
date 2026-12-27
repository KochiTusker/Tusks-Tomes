// What the dice of a session came to, and the way to the turns still open.

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { DM_OWNER, type SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { totalsByOwner, worthAMention } from '@shared/rolls/settledTurns'
import type { OpenEvening } from '../hooks/useEvening'
import { deleteEvening } from '../lib/sessionRollsClient'
import { inWords, ownerName } from '../lib/turnWords'
import { eveningDate, plural } from '../lib/words'
import { NameTable } from './NameTable'

export function DiceTotals({ evening, open, playerNames, toCheck, onCheck, onAll }: {
  evening: SessionRollsSummary
  open: OpenEvening
  playerNames: boolean
  toCheck: number
  onCheck: () => void
  onAll: () => void
}) {
  const { record, turns, rollOf } = open
  const [number, setNumber] = useState<'rolled' | 'dealt'>('rolled')
  const totals = totalsByOwner(turns).filter((t) => t.counted > 0 || t.review > 0)
  const most = Math.max(1, ...totals.map((t) => t[number]))
  const { biggest, twenties } = worthAMention(turns, rollOf)

  const remove = async () => {
    const answers = turns.filter((t) => t.byHand).length
    const lost = answers ? ` The ${answers === 1 ? 'turn' : `${answers} turns`} you settled yourself would have to be settled again.` : ''
    if (!window.confirm(`Remove the dice of ${eveningDate(evening.startedAt)} from Tomes? The chronicle is not touched, and you can add the file again.${lost}`)) return
    await deleteEvening(evening.id).catch((err: Error) => toast.error(`Couldn't remove these dice: ${err.message}`))
  }

  return (
    <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 tabIndex={-1} data-dice-heading className="flex items-center gap-2 text-base font-semibold outline-none">
            Damage this session <ExperimentalChip />
          </h4>
          <div role="group" aria-label="Which number" className="flex gap-1">
            <Button size="sm" variant={number === 'rolled' ? 'default' : 'outline'} aria-pressed={number === 'rolled'} onClick={() => setNumber('rolled')}>
              Rolled
            </Button>
            <Button size="sm" variant={number === 'dealt' ? 'default' : 'outline'} aria-pressed={number === 'dealt'} onClick={() => setNumber('dealt')}>
              Hit points lost
            </Button>
          </div>
        </div>
        <ul className="space-y-2" data-dice-totals>
          {totals.map((t) => (
            <li key={t.owner} className="text-sm">
              <span className="flex justify-between gap-3">
                <span className="min-w-0 break-words">{ownerName(t.owner, playerNames)}</span>
                <strong>{t[number]}</strong>
              </span>
              <span aria-hidden className={`mt-1 block h-3 rounded-sm ${t.owner === DM_OWNER ? 'bg-muted-foreground/50' : 'bg-primary'}`} style={{ width: `${Math.max(1, (100 * t[number]) / most)}%` }} />
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {number === 'rolled'
            ? 'What the dice that counted add up to. A spell that hit several creatures counts once.'
            : 'What Foundry really took off, where it shows. Damage that was halved or hit several creatures makes this differ from what was rolled.'}
        </p>
      </section>

      {(biggest || twenties.length > 0) && (
        <section className="space-y-1 text-sm">
          <h4 className="text-base font-semibold">Worth a mention</h4>
          {biggest && (
            <p>
              Biggest single hit: <strong>{biggest.total}</strong>, {[biggest.turn.who, biggest.card].filter(Boolean).join(', ')}
            </p>
          )}
          {twenties.length > 0 && <p>Natural 20s to hit: {inWords(twenties.map((t) => `${ownerName(t.owner, playerNames)} (${t.count})`))}</p>}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {toCheck > 0 ? (
          <>
            <span>
              <strong>{plural(toCheck, 'turn')} to check.</strong> {toCheck === 1 ? 'It is' : 'They are'} not in these totals.
            </span>
            <Button size="sm" onClick={onCheck}>
              Check {plural(toCheck, 'turn')}
            </Button>
          </>
        ) : (
          <span>Every turn is settled.</span>
        )}
        <Button size="sm" variant="outline" onClick={onAll}>
          Every turn
        </Button>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Names, and how these dice were read</summary>
        <div className="mt-2 space-y-3">
          {record.warnings.map((w) => (
            <p key={w} className="text-amber-700 dark:text-amber-400">
              {w}
            </p>
          ))}
          <p className="text-xs text-muted-foreground">
            Dice of {eveningDate(record.startedAt)}.{' '}
            {record.times === 'order'
              ? 'The saved transcript has no times, so the dice were matched by their order only.'
              : "The recording's own times were used."}{' '}
            {record.reading.parts > 0
              ? `Read by ${record.reading.model}.`
              : "Too few numbers were read aloud to place the dice, so no AI was asked and only Foundry's hit points count."}
            {record.reading.unread > 0 && ` ${record.reading.unread} of ${record.reading.parts} parts got no usable answer.`}
          </p>
          <NameTable campaign={record.campaign} matched={open.matched} onChange={open.rename} />
          <Button variant="outline" size="sm" onClick={() => void remove()}>
            Remove these dice
          </Button>
        </div>
      </details>
    </>
  )
}
