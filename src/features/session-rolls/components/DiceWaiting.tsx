// One quiet line for sessions that came over from Foundry, and one for each
// session with dice turns nobody has checked.

import { Button } from '@/platform/ui/button'
import { useDiceWaiting } from '../hooks/useDiceWaiting'
import { plural } from '../lib/words'

export function DiceWaiting({ onOpen }: {
  /** Null: no session yet, but the ones that came over. */
  onOpen: (chronicleId: string | null) => void
}) {
  const { arrived, waiting, sendAway } = useDiceWaiting()
  if (!waiting.length && !arrived) return null
  return (
    <ul className="space-y-1" data-dice-waiting>
      {arrived > 0 && (
        <li className="text-sm">
          <button type="button" className="text-left underline" onClick={() => onOpen(null)}>
            {plural(arrived, 'session')} came over from Foundry: read the dice
          </button>
        </li>
      )}
      {waiting.map(({ id, turns, chronicle }) => (
        <li key={id} className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" className="text-left underline" onClick={() => onOpen(chronicle.id)}>
            {chronicle.campaign || 'No campaign'}, session {chronicle.sessionNumber}: {plural(turns, 'dice turn')} to check
          </button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Don't remind me about ${chronicle.campaign || 'No campaign'}, session ${chronicle.sessionNumber}`}
            onClick={() => sendAway([id])}
          >
            Don&apos;t remind me
          </Button>
        </li>
      ))}
    </ul>
  )
}
