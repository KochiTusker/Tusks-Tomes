// The dice of one session: totals first, and from there the turns to check
// and every turn. All three open in the same place. Off the record of the
// chronicle, which nothing here changes.

import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { usePlayerNames } from '@/features/library'
import { Button } from '@/platform/ui/button'
import type { SettledTurn } from '@shared/rolls/settledTurns'
import type { SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { useEvening, type TurnAnswer } from '../hooks/useEvening'
import { ownerName } from '../lib/turnWords'
import { plural } from '../lib/words'
import { DiceTotals } from './DiceTotals'
import { EveryTurn } from './EveryTurn'
import { TurnReview } from './TurnReview'

type View = { on: 'totals' } | { on: 'all' } | { on: 'turn'; id: string; from: 'totals' | 'all' }

export function DiceTab({ evening }: { evening: SessionRollsSummary }) {
  const open = useEvening(evening.id, evening.savedAt)
  const playerNames = usePlayerNames() === true
  const [asked, setView] = useState<View>({ on: 'totals' })
  const [undo, setUndo] = useState<{ turn: SettledTurn; before: TurnAnswer; note: string } | null>(null)
  const top = useRef<HTMLDivElement>(null)
  const turns = open && 'turns' in open ? open.turns : []
  const turn = asked.on === 'turn' ? turns.find((t) => t.id === asked.id) : undefined
  // Read again elsewhere, a turn may be gone.
  const view: View = asked.on === 'turn' && !turn ? { on: 'totals' } : asked
  const place = view.on === 'turn' ? view.id : view.on
  const shown = useRef(`${place} 0`)
  /** Goes up when the button just pressed is gone and the page stays. */
  const [settledHere, setSettledHere] = useState(0)

  // Another turn or page is read from its start, also by keyboard and by a
  // screen reader.
  useEffect(() => {
    const now = `${place} ${settledHere}`
    if (shown.current === now) return
    shown.current = now
    top.current?.querySelector<HTMLElement>('[data-dice-heading]')?.focus()
    top.current?.scrollIntoView?.({ block: 'nearest' })
  }, [place, settledHere])

  if (!open) return <p className="text-sm text-muted-foreground">Opening…</p>
  if ('failed' in open) return <p className="text-sm text-destructive">{open.failed}</p>

  const { rollOf, settle } = open
  const left = turns.filter((t) => t.status === 'review')

  const go = (next: View) => {
    setUndo(null)
    setView(next)
  }
  /** The next turn still open, or back to where the user came from. */
  const onward = (after: SettledTurn) => {
    if (view.on !== 'turn' || view.from === 'all') return setView({ on: view.on === 'turn' ? view.from : 'totals' })
    const others = left.filter((t) => t.id !== after.id)
    const next = others.find((t) => t.seconds >= after.seconds)
    setView(next ? { on: 'turn', id: next.id, from: 'totals' } : { on: 'totals' })
  }
  const answer = async (t: SettledTurn, given: TurnAnswer) => {
    const kept = t.byHand ? { damageRolls: t.damageRolls, rolled: t.rolled } : null
    if (!(await settle(t, given))) return
    const note = !given ? 'goes by what Tomes made of it again' : given.rolled ? `${given.rolled} damage counts` : 'no damage counts'
    setUndo({ turn: t, before: kept, note: `${ownerName(t.who, playerNames)}: ${note}.` })
    if (given) onward(t)
    else setSettledHere((n) => n + 1)
  }
  const takeBack = async () => {
    if (!undo || !(await settle(undo.turn, undo.before))) return
    setUndo(null)
    setView({ on: 'turn', id: undo.turn.id, from: view.on === 'all' || (view.on === 'turn' && view.from === 'all') ? 'all' : 'totals' })
  }

  return (
    <div ref={top} className="space-y-4" data-dice-tab>
      {view.on !== 'totals' && (
        <Button variant="ghost" size="sm" onClick={() => go(view.on === 'turn' ? { on: view.from } : { on: 'totals' })}>
          <ArrowLeft className="mr-1 h-4 w-4" />
          {view.on === 'turn' && view.from === 'all' ? 'Back to every turn' : 'Back to the totals'}
        </Button>
      )}
      <p role="status" className="text-sm">
        {undo && (
          <>
            {undo.note}{' '}
            <button type="button" className="font-medium underline" onClick={() => void takeBack()}>
              Undo
            </button>
          </>
        )}
      </p>
      {view.on === 'totals' && (
        <DiceTotals
          evening={evening}
          open={open}
          playerNames={playerNames}
          toCheck={left.length}
          onCheck={() => go({ on: 'turn', id: left[0].id, from: 'totals' })}
          onAll={() => go({ on: 'all' })}
        />
      )}
      {view.on === 'all' && <EveryTurn playerNames={playerNames} turns={turns} rollOf={rollOf} startedAt={open.record.startedAt} onOpen={(id) => go({ on: 'turn', id, from: 'all' })} />}
      {turn && view.on === 'turn' && (
        <TurnReview
          key={turn.id}
          turn={turn}
          playerNames={playerNames}
          rollOf={rollOf}
          startedAt={open.record.startedAt}
          position={turn.status === 'review' ? `${plural(left.length, 'turn')} to check` : ''}
          onAnswer={(given) => answer(turn, given)}
          onSkip={() => {
            setUndo(null)
            onward(turn)
          }}
        />
      )}
    </div>
  )
}
