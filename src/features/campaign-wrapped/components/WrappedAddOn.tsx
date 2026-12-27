// The switch for Campaign Wrapped, among the add-ons of the Desk look.

import { useState } from 'react'
import { AddOn } from '@/platform/components/AddOn'
import { useSwitch } from '@/platform/hooks/useSwitch'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { useCampaignWrappedOn } from '../hooks/useCampaignWrappedOn'
import { ReadEachSession } from './ReadEachSession'
import { WrappedOff } from './WrappedOff'

export function WrappedAddOn() {
  const { on, busy, set } = useSwitch('campaignWrapped', useCampaignWrappedOn())
  const [asking, setAsking] = useState(false)
  return (
    <>
      <AddOn
        title="Campaign Wrapped"
        about="Adds up your saved sessions: who turned up, hours, quotes, damage and your running jokes. Then makes cards of it to flick through with your table."
        on={on}
        busy={busy}
        onSwitch={(next) => (next ? void set(true) : setAsking(true))}
      >
        <ExperimentalChip />
        <p>
          It has its own place in the menu: <strong>Wrapped</strong>. The counting and the cards cost nothing: Tomes makes them on your own
          computer. An AI reads your sessions, or writes jokes for the cards, only with your yes, and you see first what that costs.
        </p>
        <ReadEachSession />
        <p className="text-muted-foreground">
          Damage, natural 20s and times down need the dice from Foundry, whose module is planned for Tomes 3.1. This has been tried on
          invented sessions only, so check a number before you quote it. Switched off, what you set up is kept.
        </p>
      </AddOn>
      <WrappedOff
        asking={asking}
        onKeep={() => setAsking(false)}
        onOff={(also) => {
          setAsking(false)
          void set(false, also)
        }}
      />
    </>
  )
}
