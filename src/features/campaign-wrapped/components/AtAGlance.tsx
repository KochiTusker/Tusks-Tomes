// The campaign in a few big numbers, and what Tomes can't count yet. A number
// nothing is known about is left out, never shown as nought.

import type { CampaignTally } from '@shared/contracts/campaignTally'
import { plural } from '../lib/words'

const sum = (numbers: readonly number[]) => numbers.reduce((n, x) => n + x, 0)

function bigNumbers({ sessions, hours, heroes, gmWords, quotes, highlights, laughs, downs }: CampaignTally): [label: string, total: number][] {
  const dealt = heroes.flatMap((h) => h.dealt ?? [])
  const d20s = heroes.flatMap((h) => h.naturals ?? [])
  const wentDown = downs.filter((d) => !d.check).length
  return [
    [sessions.length === 1 ? 'session' : 'sessions', sessions.length],
    ['hours played', Math.round(hours.minutes / 60)],
    ['words said', sum(heroes.map((h) => h.words)) + gmWords],
    ['quotes kept', quotes.total],
    ['jests and gory moments', highlights.jests + highlights.gore],
    ['laughs round the table', laughs.total],
    ['damage dealt', sum(dealt)],
    ['natural 20s', sum(d20s.map((n) => n.twenties))],
    ['times a hero went down', wentDown],
  ]
}

export function AtAGlance({ tally }: { tally: CampaignTally }) {
  const { sessions, hours, heroes, dice, unlisted } = tally
  const unknown = sessions.length - hours.known
  const fromDice = heroes.some((h) => h.dealt || h.naturals)
  const notes = [
    hours.known > 0 && unknown > 0 && `Hours are of ${hours.known} of ${plural(sessions.length, 'session')}: the others don't say how long they were.`,
    fromDice && dice.sessions < sessions.length && `Damage and dice are of ${dice.sessions} of ${plural(sessions.length, 'session')}.`,
    fromDice && (dice.atLeast || dice.toReview > 0) && 'They may be higher: some rolls were not recorded, or are still to check.',
    unlisted.length > 0 && 'Words leave out voices that are not in your Speakers list: Who turned up asks who they are.',
  ].filter(Boolean)
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-wrapped-glance>
        {bigNumbers(tally).filter(([, total]) => total > 0).map(([label, total]) => (
          <div key={label} className="flex flex-col-reverse justify-end rounded-lg border border-border p-3">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold">{total.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 && <p className="text-sm text-muted-foreground">{notes.join(' ')}</p>}
    </div>
  )
}

export function NotYet() {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">Not available yet</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
        <li>Your cards saved as pictures. You can play them, or make a video of them.</li>
      </ul>
    </details>
  )
}
