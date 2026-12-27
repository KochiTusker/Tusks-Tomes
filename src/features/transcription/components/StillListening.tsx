// Beside "Use this transcript": a chronicle made while Tomes is still listening
// for laughter goes without the laughs, so it says so before the press.

import { useLaughterAnswer } from '../hooks/useLaughterAnswer'

export function StillListening({ sessionId, keepAsking }: { sessionId: string; keepAsking: boolean }) {
  if (useLaughterAnswer(sessionId, keepAsking)?.state !== 'looking') return null
  return (
    <p role="status" className="w-full text-sm">
      Still listening for laughter. Carry on and the laughs may be left out, or wait until this line goes.
    </p>
  )
}
