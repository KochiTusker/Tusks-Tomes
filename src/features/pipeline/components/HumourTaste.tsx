// "What do you find funny?": a lasting taste that steers which moments Extras
// prefers. One editor, shown as a card on the Tome of Lore tab and behind a
// one-line link wherever Extras is run. Every change saves itself.

import { useCallback, useEffect, useId, useState } from 'react'
import { toast } from 'sonner'
import { Laugh } from 'lucide-react'
import { apiJson } from '@shared/engine/platform/apiClient'
import {
  EDGY_NOTE,
  HUMOUR_IDEAS,
  HUMOUR_LEVELS,
  HUMOUR_NOTES_MAX,
  NO_HUMOUR_TASTE,
  coerceHumourTaste,
  isEdgy,
  type HumourTaste,
} from '@shared/contracts/humourTaste'
import { saveSettings } from '@/platform/lib/saveSettings'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'

/** The saved taste, kept current with other copies of the editor. */
function useHumourTaste() {
  // null until the saved one has been read, so a save can never replace it
  // with a blank.
  const [taste, setTaste] = useState<HumourTaste | null>(null)
  const [wrapped, setWrapped] = useState(false)

  useEffect(() => {
    let live = true
    const load = () => {
      apiJson<{ humour?: unknown; campaignWrapped?: boolean; settingsProblem?: string }>('/api/settings', { errorMode: 'json' })
        .then((s) => {
          if (!live || s.settingsProblem) return
          setTaste(coerceHumourTaste(s.humour))
          setWrapped(s.campaignWrapped === true)
        })
        .catch(() => {})
    }
    load()
    window.addEventListener(SETTINGS_CHANGED_EVENT, load)
    return () => {
      live = false
      window.removeEventListener(SETTINGS_CHANGED_EVENT, load)
    }
  }, [])

  const save = useCallback((next: HumourTaste) => {
    setTaste(next)
    return saveSettings({ humour: next }).then(() => {}, (err: Error) => void toast.error(err.message))
  }, [])

  return { taste, wrapped, save }
}

const CHOICE =
  'cursor-pointer rounded-full border px-3 py-1 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/15 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring'

function HumourTasteFields({ taste, save }: { taste: HumourTaste; save: (next: HumourTaste) => void }) {
  const id = useId()
  const [notes, setNotes] = useState(taste.notes)
  useEffect(() => setNotes(taste.notes), [taste.notes])
  const saveNotes = () => {
    if (notes !== taste.notes) save({ ...taste, notes })
  }
  // Saved a moment after typing stops, so a run started straight from the box
  // still reads it.
  useEffect(() => {
    if (notes === taste.notes) return
    const timer = setTimeout(() => save({ ...taste, notes }), 800)
    return () => clearTimeout(timer)
  }, [notes, taste, save])

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How far does your table go?</legend>
        <div className="flex flex-wrap gap-2">
          {[{ id: '', label: 'No preference' } as const, ...HUMOUR_LEVELS].map((level) => (
            <label key={level.id} className={CHOICE}>
              <input
                type="radio"
                name={`${id}-level`}
                className="sr-only"
                checked={taste.level === level.id}
                onChange={() => save({ ...taste, notes, level: level.id })}
              />
              {level.label}
            </label>
          ))}
        </div>
        {isEdgy(taste.level) && (
          <p role="note" className="mt-2 text-xs text-muted-foreground">
            {EDGY_NOTE}
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Some ideas, pick any</legend>
        <div className="flex flex-wrap gap-2">
          {HUMOUR_IDEAS.map((idea) => (
            <label key={idea.id} className={CHOICE}>
              <input
                type="checkbox"
                className="sr-only"
                checked={taste.ideas.includes(idea.id)}
                onChange={(e) =>
                  save({
                    ...taste,
                    notes,
                    ideas: e.target.checked ? [...taste.ideas, idea.id] : taste.ideas.filter((i) => i !== idea.id),
                  })
                }
              />
              {idea.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${id}-notes`} className="text-sm font-medium">
          In your own words (optional)
        </label>
        <textarea
          id={`${id}-notes`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={saveNotes}
          rows={3}
          maxLength={HUMOUR_NOTES_MAX}
          placeholder="e.g. terrible puns, and the ranger's long feud with a goose"
          className="mt-1 w-full rounded border bg-background p-2 text-sm"
        />
      </div>
    </div>
  )
}

const whatItDoes = (wrapped: boolean) =>
  'Extras leans towards moments like these when it picks quotes, jests and gore. A great moment of any other ' +
  'kind still gets in, quotes stay word for word, and the chronicle is not changed. ' +
  (wrapped ? 'A Campaign Wrapped starts in this tone and tells its jokes this way. ' : '') +
  'One setting for every campaign for now.'

export function HumourTasteCard() {
  const { taste, wrapped, save } = useHumourTaste()
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Laugh className="h-5 w-5" /> What do you find funny?
        </CardTitle>
        <CardDescription>{whatItDoes(wrapped)}</CardDescription>
      </CardHeader>
      <CardContent>{taste && <HumourTasteFields taste={taste} save={save} />}</CardContent>
    </Card>
  )
}

function summary(taste: HumourTaste): string {
  const parts = [
    HUMOUR_LEVELS.find((l) => l.id === taste.level)?.label,
    ...HUMOUR_IDEAS.filter((i) => taste.ideas.includes(i.id)).map((i) => i.label.toLowerCase()),
    taste.notes.trim() && 'your own words',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : 'no preference'
}

/** The one line beside Extras: what is set, and the editor in place. `onSaving`
 *  is for a button beside it that has to wait for what was just typed. */
export function HumourTasteLine({ onSaving }: { onSaving?: (saved: Promise<void>) => void }) {
  const { taste, wrapped, save: keep } = useHumourTaste()
  const save = useCallback((next: HumourTaste) => {
    const saved = keep(next)
    onSaving?.(saved)
  }, [keep, onSaving])
  const [open, setOpen] = useState(false)
  const current = taste ?? NO_HUMOUR_TASTE
  return (
    <div className="space-y-3 text-sm">
      <p>
        <span className="text-muted-foreground">What you find funny: {summary(current)}. </span>
        <button type="button" className="underline underline-offset-2" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Done' : 'Change'}
        </button>
      </p>
      {open && taste && (
        <div className="rounded border border-dashed p-3">
          <p className="mb-3 text-xs text-muted-foreground">{whatItDoes(wrapped)}</p>
          <HumourTasteFields taste={taste} save={save} />
        </div>
      )}
    </div>
  )
}
