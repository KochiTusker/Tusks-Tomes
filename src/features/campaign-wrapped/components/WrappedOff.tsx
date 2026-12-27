// Asked before Campaign Wrapped is switched off, wherever that is.

import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import { NOT_TRACKED, ReallyOff } from './ReallyOff'

/** `onOff` gets what is saved with it: the offer does not come back. A yes
 *  to the extra AI ends with it, and is asked for again when it is switched on. */
export function WrappedOff({ asking, onKeep, onOff }: { asking: boolean; onKeep: () => void; onOff: (also: Record<string, unknown>) => void }) {
  const reads = useSavedSettings()?.wrappedReads === true
  return (
    <ReallyOff
      asking={asking}
      title="Switch off Campaign Wrapped?"
      off="Switch it off"
      onKeep={onKeep}
      onOff={() => onOff({ wrappedOffer: 'answered' })}
    >
      <p>
        Its page goes away.{reads && ` In new sessions these will no longer be tracked: ${NOT_TRACKED}.`} A reading under way stops.
      </p>
      <p>
        Nothing is deleted. What was found, your list and the ones you made come back when you switch it on again. The free counts then take in the
        sessions you saved meanwhile, and you can have those read too.
      </p>
    </ReallyOff>
  )
}
