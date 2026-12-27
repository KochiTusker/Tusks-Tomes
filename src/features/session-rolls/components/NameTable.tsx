// Who each Foundry name belongs to. Names that match by themselves are folded
// away; the ones only the user can settle are on top.

import { DM_OWNER } from '@shared/contracts/sessionRolls'
import type { NameChange } from '../lib/changeEvening'
import type { Matched } from '../lib/evening'
import { SELECT } from './selectStyle'

const HOW = {
  chosen: 'your choice',
  same: 'same name',
  close: 'nearly the same name',
  player: 'rolled by this player',
  dm: 'rolled by the DM',
} as const

export function NameTable({
  campaign,
  matched,
  onChange,
  disabled,
}: {
  campaign: string
  matched: Matched
  onChange: (change: NameChange) => void
  disabled?: boolean
}) {
  const { matches, speakers, dm } = matched
  const row = (m: (typeof matches)[number]) => (
    <li key={m.name} className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm">
      <span className="min-w-0 break-words">
        {m.name}{' '}
        <span className="text-xs text-muted-foreground">
          {m.rolls} roll{m.rolls === 1 ? '' : 's'}
          {m.how ? `, ${HOW[m.how]}` : ''}
        </span>
      </span>
      <select
        className={SELECT}
        aria-label={`Who is ${m.name}?`}
        value={m.owner ?? ''}
        disabled={disabled}
        onChange={(e) => onChange({ name: m.name, owner: e.target.value })}
      >
        <option value="">{m.owner ? 'Match by itself' : 'Not matched yet'}</option>
        <option value={DM_OWNER}>The DM (monsters and others)</option>
        {speakers.filter((s) => s.label !== dm).map((s) => (
          <option key={s.label} value={s.label}>
            {s.label}
          </option>
        ))}
      </select>
    </li>
  )
  const open = matches.filter((m) => !m.owner)
  const settled = matches.filter((m) => m.owner)
  return (
    <div className="space-y-2 rounded-md border border-border p-3" data-session-rolls-names>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Who is who{campaign && ` in ${campaign}`}</h4>
        <label className="flex items-center gap-2 text-sm">
          The DM is
          <select className={SELECT} value={dm ?? ''} disabled={disabled} onChange={(e) => onChange({ dm: e.target.value || undefined })}>
            <option value="">Not known</option>
            {speakers.map((s) => (
              <option key={s.label} value={s.label}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {open.length > 0 && (
        <>
          <p className="text-sm text-amber-700 dark:text-amber-400">
            {open.length === 1 ? 'One name from Foundry is' : `${open.length} names from Foundry are`} not matched. Their dice are
            still counted, under their Foundry name.
          </p>
          <ul>{open.map(row)}</ul>
        </>
      )}
      {settled.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            {settled.length} name{settled.length === 1 ? '' : 's'} matched
          </summary>
          <ul className="mt-1">{settled.map(row)}</ul>
        </details>
      )}
      <p className="text-xs text-muted-foreground">Your choices are remembered for this campaign.</p>
    </div>
  )
}
