// One turn: what was said, beside the dice and the hit points, and the one
// question, which damage counted.

import { useState } from 'react'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import type { Roll } from '@shared/rolls/rollFile'
import type { SettledTurn } from '@shared/rolls/settledTurns'
import type { DamageThrow } from '@shared/rolls/turns'
import type { TurnAnswer } from '../hooks/useEvening'
import { factsOf, guessOf, inWords, ownerName, WHY } from '../lib/turnWords'
import { timeAt } from '../lib/words'

export function TurnReview({ turn, playerNames, rollOf, startedAt, position, onAnswer, onSkip }: {
  turn: SettledTurn
  playerNames: boolean
  rollOf: ReadonlyMap<string, Roll>
  startedAt: string | null
  position: string
  onAnswer: (answer: TurnAnswer) => Promise<void>
  onSkip: () => void
}) {
  const facts = factsOf(turn, rollOf)
  const guess = guessOf(turn)
  const counts = (d: DamageThrow) => turn.status === 'counted' && d.rolls.every((r) => turn.damageRolls?.includes(r.id))
  const [picked, setPicked] = useState(() => new Set(facts.damage.flatMap((d, i) => (counts(d) ? [i] : []))))
  // An amount no choice of these dice gives was typed, or said by the DM.
  const [typing, setTyping] = useState(() => !facts.damage.length || (turn.status === 'counted' && !turn.damageRolls))
  const [typed, setTyped] = useState(() => (typing && turn.status === 'counted' ? String(turn.rolled) : !facts.damage.length && guess.amount !== null ? String(guess.amount) : ''))
  const [saving, setSaving] = useState(false)

  const hits = facts.damage.filter((_, i) => picked.has(i))
  const total = typing ? (/^\d{1,4}$/.test(typed.trim()) ? Number(typed) : 0) : hits.reduce((n, d) => n + d.total, 0)
  const send = async (answer: TurnAnswer) => {
    setSaving(true)
    await onAnswer(answer)
    setSaving(false)
  }
  const count = () => send(typing ? { damageRolls: null, rolled: total } : { damageRolls: hits.flatMap((d) => d.rolls.map((r) => r.id)), rolled: total })
  const flip = (i: number) =>
    setPicked((before) => {
      const next = new Set(before)
      if (!next.delete(i)) next.add(i)
      return next
    })

  return (
    <section className="space-y-4" data-dice-turn={turn.id}>
      <div>
        <h4 tabIndex={-1} data-dice-heading className="text-lg font-semibold outline-none">
          {facts.title}
        </h4>
        <p className="text-xs text-muted-foreground">{[facts.against && `Against ${facts.against}`, timeAt(startedAt, turn.seconds), position].filter(Boolean).join(' · ')}</p>
        <p className={`mt-1 text-sm font-medium ${turn.status === 'review' ? 'text-amber-700 dark:text-amber-400' : ''}`}>{turn.byHand ? 'Set by you.' : WHY[turn.reason]}</p>
      </div>

      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="space-y-2">
          <h5 className="font-semibold">Said at the table</h5>
          {facts.said.length === 0 && <p className="text-muted-foreground">Nothing was heard for this turn.</p>}
          {facts.said.map((q, i) => (
            <blockquote key={i}>
              {q.by && <span className="block text-xs text-muted-foreground">{ownerName(q.by, playerNames)}</span>}“{q.text}”
            </blockquote>
          ))}
        </div>
        <div className="space-y-1">
          <h5 className="font-semibold">Seen in Foundry</h5>
          <p>To hit: {facts.toHit || 'no roll to hit'}</p>
          {turn.reason !== 'dm-said' && <p>Damage: {inWords(facts.damage.map((d) => d.total)) || 'no damage roll'}</p>}
          <p>{facts.lost || 'No hit points came off.'}</p>
        </div>
      </div>

      <div className="space-y-3 border-t border-border pt-4">
        {typing ? (
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">How much damage was it?</span>
            <Input className="w-28 text-lg" inputMode="numeric" autoComplete="off" value={typed} disabled={saving} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && total) void count() }} />
            {!facts.damage.length && <span className="block text-xs text-muted-foreground">{guess.from}</span>}
          </label>
        ) : (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Which damage counted?</legend>
            <div className="flex flex-wrap gap-2">
              {facts.damage.map((d, i) => (
                <Button key={d.rolls[0].id} variant={picked.has(i) ? 'default' : 'outline'} aria-pressed={picked.has(i)} disabled={saving} className="h-auto min-w-24 flex-col py-2" onClick={() => flip(i)}>
                  <span className="text-2xl font-bold">{d.total}</span>
                  <span className="text-xs">{picked.has(i) ? 'Counts' : 'Left out'}</span>
                </Button>
              ))}
            </div>
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={saving || !total} onClick={() => void count()}>
            {total ? `Count ${total}` : typing ? 'Type a number' : 'Pick the damage'}
          </Button>
          <Button variant="outline" disabled={saving} onClick={() => void send({ damageRolls: [], rolled: 0 })}>
            No damage counted
          </Button>
          {turn.status === 'review' && (
            <Button variant="ghost" disabled={saving} onClick={onSkip}>
              Not sure, skip it
            </Button>
          )}
          {turn.byHand && (
            <Button variant="ghost" disabled={saving} onClick={() => void send(null)}>
              Take my answer back
            </Button>
          )}
        </div>
        {facts.damage.length > 0 && (
          <button type="button" className="text-xs underline" disabled={saving} onClick={() => setTyping((t) => !t)}>
            {typing ? 'Pick from the dice' : 'It was another number'}
          </button>
        )}
      </div>
    </section>
  )
}
