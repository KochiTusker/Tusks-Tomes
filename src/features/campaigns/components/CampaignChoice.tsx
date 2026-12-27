// The campaign played now, and opening another. (Where a session is added, the
// name is typed until campaigns are kept apart:
// src/platform/components/CampaignFields.tsx.)
import type { ComponentProps, KeyboardEvent } from 'react'
import { cn } from '@/platform/lib/utils'
import { useCampaigns } from '../lib/useCampaigns'

const ADD = 'add'

/** A closed box changes its choice at each arrow key or letter in most browsers,
 *  which would open every campaign on the way. These keys open the list instead,
 *  where Enter chooses and Escape changes nothing. */
function openTheList(e: KeyboardEvent<HTMLSelectElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey || !/^(Arrow.*|Home|End|Page.*|.)$/.test(e.key)) return
  // Open already: the key moves inside the list.
  if (CSS.supports?.('selector(:open)') && e.currentTarget.matches(':open')) return
  try {
    e.currentTarget.showPicker()
  } catch {
    // Safari can't open it for us, but does so itself on these three.
    if (/^(ArrowUp|ArrowDown| )$/.test(e.key)) return
  }
  e.preventDefault()
}

function Choice({ onAdd, className, ...props }: { onAdd?: () => void } & ComponentProps<'select'>) {
  const { current, campaigns, switching, choose } = useCampaigns()
  // Its own row until the list is read, or while its name is only typed.
  const listed = campaigns.some((c) => c.id === current?.id)
  return (
    <select
      {...props}
      title={current?.name}
      className={cn('h-9 rounded-md border border-input bg-background px-3 text-sm desk:min-h-11', className)}
      value={current?.id ?? ''}
      // Not `disabled`, which would take the keyboard's place on the page away.
      aria-disabled={switching}
      onKeyDown={openTheList}
      onChange={(e) => (e.target.value === ADD ? onAdd?.() : void choose(e.target.value))}
    >
      {!listed && <option value={current?.id ?? ''}>{current?.name ?? 'No campaign yet'}</option>}
      {campaigns.map((c) => (
        <option key={c.id} value={c.id}>{c.name}</option>
      ))}
      {onAdd && <option value={ADD}>Add a campaign…</option>}
    </select>
  )
}

/** The campaign box where a session is added, or at the top of the old tabs. */
export function CampaignChoice({ id }: { id: string }) {
  return <Choice id={id} className="w-64" />
}

/** The campaign played now, on every page of the new look. */
export function CampaignSwitcher({ onAdd }: { onAdd: () => void }) {
  return <Choice onAdd={onAdd} aria-label="Open campaign" className="w-full truncate px-2 font-semibold" />
}
