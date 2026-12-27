// One thing that is tracked: its switch, its total, and what is behind it.

import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function TallyRow({ id, title, detail, total, on, onSwitch, children }: {
  id: string
  title: string
  detail: ReactNode
  total: string
  on: boolean
  onSwitch: (on: boolean) => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const body = useId()
  const shown = on && open
  return (
    <li className="border-t border-border first:border-t-0" data-tally-row={id}>
      <div className="flex items-center gap-3 px-4">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={on} aria-label={`Track: ${title}`} onChange={(e) => onSwitch(e.target.checked)} />
        <button
          type="button"
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 text-left disabled:opacity-60"
          aria-expanded={shown}
          aria-controls={body}
          disabled={!on}
          onClick={() => setOpen(!open)}
        >
          <span className="min-w-0 flex-1">
            <span className="block break-words font-medium">{title}</span>
            <span className="block text-sm text-muted-foreground">{on ? detail : 'Not being tracked'}</span>
          </span>
          <strong className="max-w-[45%] text-right text-lg">{on ? total : 'Off'}</strong>
          <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 transition-transform ${shown ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {shown && (
        <div id={body} className="space-y-4 px-4 pb-5 sm:pl-12">
          {children}
        </div>
      )}
    </li>
  )
}
