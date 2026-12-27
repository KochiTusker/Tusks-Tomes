// Older sessions were saved without their length and first transcript. Both are
// in the recording, if it is still here.

import { useState } from 'react'
import { Button } from '@/platform/ui/button'
import type { TallyActions } from '../hooks/useCampaignTally'

export function LookInRecordings({ look }: { look: TallyActions['lookInRecordings'] }) {
  const [busy, setBusy] = useState(false)
  async function start() {
    setBusy(true)
    await look()
    setBusy(false)
  }
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void start()}>
      {busy ? 'Looking…' : 'Look in my recordings'}
    </Button>
  )
}
