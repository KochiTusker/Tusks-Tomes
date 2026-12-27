// When a saved session was played and how long it ran, with a way to put it
// right. A session that doesn't know says so with one quiet button.

import { useId, useState } from 'react'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'
import { dayOf, type Played, type PlayedChange } from '@shared/contracts/playedSession'
import { dayWords, playedWords } from '../lib/playedWords'

export function PlayedLine({ played, onSave }: {
  played: Played
  /** A rejection keeps the form open; the caller says what went wrong. */
  onSave: (change: PlayedChange) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  /** The button the form took the place of: focus goes back to it. */
  const [closed, setClosed] = useState(false)
  const words = playedWords(played)
  if (open) return <PlayedForm played={played} onSave={onSave} onClose={() => { setOpen(false); setClosed(true) }} />
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      {words && <span>Played {words}</span>}
      {!played.playedOn && played.transcribedOn && <span>Transcribed {dayWords(played.transcribedOn)}</span>}
      <Button autoFocus={closed} variant="link" size="sm" className="h-auto p-0" onClick={() => setOpen(true)}>
        {words ? 'Change' : 'Add when this was played'}
      </Button>
    </p>
  )
}

function PlayedForm({ played, onSave, onClose }: { played: Played; onSave: (change: PlayedChange) => Promise<void>; onClose: () => void }) {
  const id = useId()
  const [day, setDay] = useState(played.playedOn ?? '')
  const [from, setFrom] = useState(played.playedFrom ?? '')
  const [hours, setHours] = useState(played.playedMinutes ? String(Math.floor(played.playedMinutes / 60)) : '')
  const [minutes, setMinutes] = useState(played.playedMinutes ? String(played.playedMinutes % 60) : '')
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      await onSave({ playedOn: day || null, playedFrom: from || null, playedMinutes: Number(hours) * 60 + Number(minutes) || null })
      onClose()
    } catch {
      setSaving(false)
    }
  }

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div>
        <Label htmlFor={`${id}-day`}>Played on</Label>
        <Input id={`${id}-day`} type="date" autoFocus max={dayOf(new Date())} className="w-40" value={day} onChange={(e) => setDay(e.target.value)} />
      </div>
      <div>
        <Label htmlFor={`${id}-from`}>Started at</Label>
        <Input id={`${id}-from`} type="time" className="w-36" value={from} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <fieldset className="flex items-center gap-1 text-sm">
        <legend className="text-sm font-medium">How long, breaks included</legend>
        <Input aria-label="Hours" type="number" min={0} max={23} step={1} className="w-16" value={hours} onChange={(e) => setHours(e.target.value)} />
        h
        <Input aria-label="Minutes" type="number" min={0} max={59} step={1} className="w-16" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        min
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving}>Save</Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
      </div>
    </form>
  )
}
