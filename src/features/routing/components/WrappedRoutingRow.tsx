// The AI of Campaign Wrapped, beside the steps of a chronicle. It is the one
// that collects the quotes, until the user picks another.

import { useSavedSettings } from '@/platform/hooks/useSettingOn'
import type { CloudKeyOption } from '@/features/providers'
import type { PhaseRouteEntry } from '@shared/engine/routing/routing'
import { connectionOf, entryFor, optionFor, type PhaseOption } from '@/features/routing/lib/phaseOptions'
import { PhaseModelPicker } from './PhaseModelPicker'
import { PhaseRoutingRow } from './PhaseRoutingRow'

const WORDS = {
  title: 'Campaign Wrapped',
  what: 'Reads your sessions for crimes, romances, promises and more, and writes the jokes on the cards.',
  wants: 'A sense of humour, and no objection to a rough table.',
  own: 'Its own',
  inherited: 'Same as quotes',
  cost: 'The price is on the Wrapped page',
  reset: 'Same as quotes',
}

/** `quotes`: what collects them, for as long as this is the same.
 *  `cannotWrite`: that the model is one for something else. */
export function WrappedRoutingRow({ entry, quotes, options, cloudKeyOptions, cannotWrite, open, onToggle, onChange }: {
  entry: PhaseRouteEntry | undefined
  quotes: string
  options: PhaseOption[]
  cloudKeyOptions: CloudKeyOption[]
  cannotWrite: (provider: string | undefined, modelId: string) => boolean
  open: boolean
  onToggle: () => void
  onChange: (entry: PhaseRouteEntry | undefined) => void
}) {
  const on = useSavedSettings()?.campaignWrapped === true
  if (!on && !entry) return null
  const chosen = entry && optionFor(entry, options, cloudKeyOptions)
  const provider = entry?.target === 'local' ? 'local' : entry?.cloudProvider
  return (
    <div id="wrapped-routing">
      <PhaseRoutingRow
        phase="phase4"
        words={WORDS}
        effectiveModelId={entry ? (entry.modelId ?? 'Its usual model') : 'Same as quotes'}
        effectiveProviderLabel={!entry ? quotes : entry.target === 'local' ? 'Local' : (connectionOf(entry, cloudKeyOptions)?.short ?? 'not connected')}
        effective={chosen}
        unusable={!!entry?.modelId && cannotWrite(provider, entry.modelId)}
        overridden={!!entry}
        open={open}
        onToggle={onToggle}
        onReset={() => onChange(undefined)}
      >
        <PhaseModelPicker
          phase="phase4"
          about="Grades and prices are for collecting the quotes of a 3-hour session, so take them as a guide. What Wrapped costs is on its page, beside the button."
          options={options}
          value={chosen?.key ?? null}
          onSelect={(o) => onChange(entryFor(o, cloudKeyOptions))}
          onCancel={onToggle}
        />
      </PhaseRoutingRow>
    </div>
  )
}
