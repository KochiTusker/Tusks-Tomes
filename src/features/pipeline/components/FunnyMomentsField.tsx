// "Moments I found funny": a free-text box beside every place extras are
// run (the output picker and Reforge). What is funny is personal, and a
// model reading a transcript cannot know which bits the table loved. A
// rough note in the user's own words ("the bit where the bard tried to
// bribe the goose") is enough for Phase 4 to find the exchange and keep it;
// the note's wording is never quoted.

import { useId } from 'react'

type Props = {
  value: string
  onChange: (value: string) => void
}

export function FunnyMomentsField({ value, onChange }: Props) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1 rounded border border-dashed p-3">
      <label htmlFor={id} className="text-sm font-medium">
        Moments you found funny (optional)
      </label>
      <span className="text-xs text-muted-foreground">
        One per line, in your own words. A rough idea of what happened is
        enough; the quotes still come from the transcript. These are kept
        alongside everything Tomes finds itself.
      </span>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        maxLength={4000}
        placeholder="e.g. the bit where the bard tried to bribe the goose"
        className="mt-1 w-full rounded border bg-background p-2 text-sm"
      />
    </div>
  )
}
