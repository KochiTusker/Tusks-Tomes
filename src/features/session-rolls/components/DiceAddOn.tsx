// The switch for Dice from Foundry, among the add-ons of the Desk look.

import { AddOn } from '@/platform/components/AddOn'
import { useSwitch } from '@/platform/hooks/useSwitch'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { useSessionRollsOn } from '../hooks/useSessionRollsOn'
import { FoundryLink } from './FoundryLink'

export function DiceAddOn() {
  const { on, busy, set } = useSwitch('sessionRolls', useSessionRollsOn())
  return (
    <AddOn
      title="Dice from Foundry"
      about="Works out what was rolled and how much damage counted, from your Foundry game. Your chronicles are never changed. It needs a Foundry module that is planned for Tomes 3.1."
      on={on}
      busy={busy}
      onSwitch={(next) => void set(next)}
    >
      <ExperimentalChip />
      <p>
        You&apos;ll see it in your Library: <strong>Add dice from Foundry</strong> under Other jobs, and a Dice tab on each
        session that has them. Turns only you can settle wait on Home.
      </p>
      <p className="text-muted-foreground">
        It needs the Tusk dice recorder, a module for Foundry that <strong>isn&apos;t out yet</strong> and is planned for Tomes 3.1.
        Until then there is no file to add and nothing to link. Only the parts of the transcript where dice were rolled are sent, to the AI
        you choose. It has been tried on invented evenings only, and what it can&apos;t confirm twice over is kept for you to
        look at, never guessed.
      </p>
      <FoundryLink />
    </AddOn>
  )
}
