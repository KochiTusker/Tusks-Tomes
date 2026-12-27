// The switch for Listen for laughter, among the add-ons of the Desk look. It
// moves at once, says so while the sound model is fetched, and moves back if
// that fails.

import { useState } from 'react'
import { toast } from 'sonner'
import { AddOn } from '@/platform/components/AddOn'
import { emitTranscriptionEngineChanged } from '@/platform/lib/appEvents'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { useLaughterOn } from '../hooks/useLaughterOn'
import { saveEngineConfig } from '../lib/transcriptionEngineClient'

export function LaughterAddOn() {
  const saved = useLaughterOn()
  const [moving, setMoving] = useState<boolean | null>(null)
  // What was asked for stands until the saved value has caught up with it.
  if (moving !== null && moving === saved) setMoving(null)

  async function set(laughter: boolean) {
    setMoving(laughter)
    try {
      await saveEngineConfig({ laughter })
      emitTranscriptionEngineChanged()
    } catch (err) {
      setMoving(null)
      toast.error(`Could not ${laughter ? 'turn on' : 'turn off'} Listen for laughter: ${(err as Error).message}`)
    }
  }

  return (
    <AddOn
      title="Listen for laughter"
      about="Finds where people laughed together in a recording, so your quotes and jests miss less. Switching it on downloads a 7 MB sound model; your recording stays on this computer. Allow half an hour or more for a long evening with six people."
      on={moving ?? saved}
      busy={moving !== null}
      onSwitch={(next) => void set(next)}
    >
      <ExperimentalChip />
      {moving && <p role="status">Fetching the sound model. This happens once and takes a moment.</p>}
      <p>
        It works on recordings with one track per person, after they are turned into text. Open the transcript of a
        recording to see when the table laughed, and who.
      </p>
      <p>
        It works on your processor, not your graphics card. A line beside Use this transcript says
        while it is still listening: a chronicle made before that line goes may leave the laughs out.
      </p>
      <p className="text-muted-foreground">
        Your quotes and jests are picked as always. Then the AI that picks them takes one extra look at those moments,
        and may add something. Nothing picked is ever replaced. It misses quiet laughs, and some of its guesses will be wrong.
      </p>
    </AddOn>
  )
}
