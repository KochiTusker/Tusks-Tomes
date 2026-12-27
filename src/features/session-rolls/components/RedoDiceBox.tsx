// "Dice and damage" among the things Reforge can redo, with an AI of its own.

import { Dices } from 'lucide-react'
import type { RedoDice } from '../hooks/useRedoDice'
import { SELECT } from './selectStyle'

export function RedoDiceBox({ dice, disabled }: { dice: RedoDice; disabled: boolean }) {
  return (
    <div className="rounded-md border border-border p-3" data-redo-dice>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={dice.ticked} disabled={disabled || !!dice.problem} onChange={(e) => dice.tick(e.target.checked)} />
        <Dices className="h-3.5 w-3.5" /> Dice and damage
      </label>
      <p className="mt-2 pl-6 text-xs text-muted-foreground">
        {dice.problem ?? 'Reads again which rolls counted. Turns you settled yourself stay as you left them, and the chronicle is not changed.'}
      </p>
      {dice.ticked && (
        <label className="mt-2 flex flex-wrap items-center gap-2 pl-6 text-xs">
          Read by
          <select className={SELECT} value={dice.reader?.key} disabled={disabled} onChange={(e) => dice.choose(e.target.value)}>
            {dice.readers.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
