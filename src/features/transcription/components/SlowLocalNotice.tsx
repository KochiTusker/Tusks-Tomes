// Shown beside Start when local Whisper will run on the processor: says it will
// be slow, and that a paid cloud engine exists. It never chooses it; the button
// only takes the user to where the choice is made.

import { Button } from '@/platform/ui/button'
import { openPageSection } from '@/platform/components/PageSection'
import { emitSwitchTab } from '@/platform/lib/appEvents'
import { DESK } from '@/platform/lib/look'
import { useSlowLocalTranscription } from '../lib/useSlowLocal'

/** The id of the Settings card where the engine is chosen. */
export const ENGINE_CARD_ID = 'transcription-engine'

/** Settings mounts only after the tab switch has played, so wait for the card
 *  (about two seconds at most) before opening its section and scrolling. */
function showEngineCard(framesLeft = 120) {
  if (framesLeft === 120) {
    emitSwitchTab('settings')
    // Desk draws a group's cards only once it is opened.
    if (DESK) openPageSection('addons')
  }
  requestAnimationFrame(() => {
    const card = document.getElementById(ENGINE_CARD_ID)
    if (!card) {
      if (framesLeft > 0) showEngineCard(framesLeft - 1)
      return
    }
    openPageSection('addons')
    card.closest('details')?.setAttribute('open', '')
    // After the section's own scroll, which stops at its heading.
    requestAnimationFrame(() => requestAnimationFrame(() => card.scrollIntoView({ block: 'start' })))
  })
}

export function SlowLocalNotice({ cloudGpu }: { cloudGpu: boolean }) {
  const slow = useSlowLocalTranscription(cloudGpu)
  if (!slow) return null
  return (
    <div className="max-w-xl space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="font-medium">Transcribing on this computer will be slow</p>
      <p className="text-muted-foreground">
        {slow.reason === 'old-driver'
          ? `Your NVIDIA driver (${slow.driver}) is too old for Whisper to use the card. Updating it to version 525 or newer fixes this. Until then Whisper runs on your processor`
          : "Tomes can't see an NVIDIA graphics card, so Whisper will run on your processor"}
        , and a long session can take several hours.
      </p>
      <p className="text-muted-foreground">
        You can instead choose paid cloud transcription through OpenRouter. It usually takes minutes and costs well
        under a dollar a session, from your own OpenRouter credit. <strong>The speech in your recording leaves this
        computer</strong>, to providers that keep no data. It stays off unless you choose it.
      </p>
      <Button variant="outline" size="sm" onClick={() => showEngineCard()}>
        See cloud transcription in Settings
      </Button>
    </div>
  )
}
