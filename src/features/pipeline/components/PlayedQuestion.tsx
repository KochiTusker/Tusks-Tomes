// "When was this played?", asked beside the transcript. Filled in when the
// recording says so, and never in the way: unanswered, the day stays blank.

import { useId, useState } from 'react'
import { Input } from '@/platform/ui/input'
import { placeName } from '@/platform/lib/look'
import { dayWords } from '@/features/library'
import { dayOf, type Played } from '@shared/contracts/playedSession'

function daysAgo(days: number): string {
  const at = new Date()
  at.setDate(at.getDate() - days)
  return dayOf(at)
}

export function PlayedQuestion({ played, onChange }: { played?: Played; onChange: (played: Played) => void }) {
  const id = useId()
  const { playedOn, playedFrom } = played ?? {}
  const recent = ['Today', 'Yesterday']
  /** "Another day" was pressed, whatever day is then picked. */
  const [another, setAnother] = useState(false)
  // With another transcript in the box there is no answer, so not that one.
  const isAnother = (another && !!played) || (!!playedOn && !recent.some((_, days) => daysAgo(days) === playedOn))
  const answer = (day: string | undefined, other: boolean) => {
    setAnother(other)
    onChange({ ...played, playedOn: day })
  }
  const radio = (label: string, checked: boolean, onPick: () => void) => (
    <label key={label} className="flex items-center gap-1.5">
      <input type="radio" name={id} checked={checked} onChange={onPick} className="accent-primary" />
      {label}
    </label>
  )

  return (
    <fieldset className="space-y-1.5 text-sm" aria-describedby={`${id}-hint`}>
      <legend className="font-medium">When was this played?</legend>
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1.5">
        {recent.map((label, days) => radio(label, !isAnother && playedOn === daysAgo(days), () => answer(daysAgo(days), false)))}
        {radio('Another day', isAnother, () => answer(undefined, true))}
        {isAnother && (
          <Input
            type="date"
            aria-label="The day it was played"
            className="w-40"
            max={daysAgo(0)}
            value={playedOn ?? ''}
            onChange={(e) => answer(e.target.value || undefined, true)}
          />
        )}
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {playedFrom
          ? `The recording began at ${playedFrom}. Change the day if it is wrong.`
          : `If it ran past midnight, pick the day it started. You can skip this and add it later in ${placeName('saved')}.`}
        {playedOn && !isAnother && ` That is ${dayWords(playedOn)}.`}
      </p>
    </fieldset>
  )
}
