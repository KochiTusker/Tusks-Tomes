// Which sessions to add up.

import { useState } from 'react'
import { Input } from '@/platform/ui/input'
import type { TallyRange } from '@shared/contracts/campaignTally'

const CHOICES = [
  ['all', 'All of them'],
  ['last-1', 'The last one'],
  ['last-10', 'The last 10'],
  ['numbers', 'From session to session'],
  ['dates', 'Between two dates'],
] as const
type Choice = (typeof CHOICES)[number][0]

/** What the boxes say, or null while they are not filled in yet. */
export function rangeOf(choice: Choice, from: string, to: string): TallyRange | null {
  if (choice === 'all') return { kind: 'all' }
  if (choice === 'last-1' || choice === 'last-10') return { kind: 'last', count: choice === 'last-1' ? 1 : 10 }
  if (!from || !to) return null
  if (choice === 'dates') return from <= to ? { kind: 'dates', from, to } : null
  const [a, b] = [Number(from), Number(to)]
  return Number.isInteger(a) && Number.isInteger(b) && a >= 1 && a <= b ? { kind: 'numbers', from: a, to: b } : null
}

/** `onRange` hears of every session until the boxes make sense, so the numbers
 *  are never those of the choice before. */
export function RangePicker({ onRange }: { onRange: (range: TallyRange) => void }) {
  const [choice, setChoice] = useState<Choice>('all')
  const [ends, setEnds] = useState({ from: '', to: '' })
  const set = (nextChoice: Choice, next: typeof ends) => {
    setChoice(nextChoice)
    setEnds(next)
    onRange(rangeOf(nextChoice, next.from, next.to) ?? { kind: 'all' })
  }
  const box = (end: 'from' | 'to') => (
    <label className="flex min-w-0 items-center gap-2">
      {end}
      <Input className="w-36" type={choice === 'dates' ? 'date' : 'number'} min={choice === 'dates' ? undefined : 1} value={ends[end]} onChange={(e) => set(choice, { ...ends, [end]: e.target.value })} />
    </label>
  )
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <label className="flex min-w-0 items-center gap-2">
        Sessions
        <select className="min-w-0 rounded-md border border-input bg-background px-2 py-1 desk:min-h-11" value={choice} onChange={(e) => set(e.target.value as Choice, { from: '', to: '' })}>
          {CHOICES.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      {(choice === 'numbers' || choice === 'dates') && (
        <>
          {box('from')} {box('to')}
          {!rangeOf(choice, ends.from, ends.to) && (
            <p role="status" className="text-muted-foreground">
              {!ends.from || !ends.to ? 'Fill in both.' : choice === 'dates' ? 'The first day has to come before the second.' : 'Use whole numbers from 1, the lower one first.'} Until then, all sessions are counted.
            </p>
          )}
        </>
      )}
    </div>
  )
}
