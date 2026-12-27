// Says which parts of a session the AI wouldn't do for Extras, so that short
// or empty lists are not mistaken for a dull session.

import { Button } from '@/platform/ui/button'
import { emitSwitchTab } from '@/platform/lib/appEvents'
import { DESK } from '@/platform/lib/look'
import type { DeclinedPart, ExtrasCheck, ExtrasOutput } from '@shared/engine/pipeline/types'
import { REWRITE_JOB } from '../lib/reforgeLaunch'

/** Reforge is one of the Library's jobs in the new look, folded away under the
 *  Chronicle tab otherwise. */
function openReforge() {
  if (DESK) return emitSwitchTab('library', REWRITE_JOB)
  emitSwitchTab('refinement')
  // After the page it is on has been shown.
  setTimeout(() => {
    const panel = document.querySelector('[data-reforge-panel]')
    panel?.closest('details')?.setAttribute('open', '')
    panel?.scrollIntoView({ block: 'start' })
  }, 100)
}

/** What each missed look means for the lists it was for. */
const MISSED: Record<ExtrasCheck, (lists: string) => string> = {
  sort: (lists) => `The AI didn’t do the last sort of the ${lists}, so everything it picked is here, repeats and weaker ones too.`,
  laughs: () => 'The AI didn’t look again at every place where the table laughed, so a joke may be missing.',
}

/** Whether there is anything for ExtrasNotices to say. */
export const extrasFellShort = (extras: ExtrasOutput | null | undefined): boolean =>
  !!extras?.declined?.length || !!extras?.unchecked

export function ExtrasNotices({ extras }: { extras: ExtrasOutput | null | undefined }) {
  return (
    <>
      <DeclinedPartsNotice declined={extras?.declined} />
      {extras?.unchecked && (
        <div role="status" className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <p className="font-medium">Your quotes and moments missed a last check</p>
          {(['sort', 'laughs'] as const).map((check) => {
            const lists = extras.unchecked?.[check]
            return lists && (
              <p key={check} className="mt-1 text-xs text-muted-foreground">
                {MISSED[check](new Intl.ListFormat('en-GB').format(lists))}
              </p>
            )
          })}
          <Button size="sm" variant="outline" className="mt-2" onClick={openReforge}>
            Try another model
          </Button>
        </div>
      )}
    </>
  )
}

function DeclinedPartsNotice({ declined }: { declined: DeclinedPart[] | undefined }) {
  if (!declined?.length) return null
  return (
    <div role="status" className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      <p className="font-medium">The AI wouldn't do part of this</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {DESK ? 'Quotes and moments are missing from ' : 'Extras got nothing from '}
        {declined.length === 1 ? 'this part' : 'these parts'} of the session.{' '}
        {DESK
          ? 'Another model may write them: in your Library, choose Write a chronicle again.'
          : 'Run Extras again with another model in Reforge.'}
      </p>
      <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
        {declined.map((d) => (
          <li key={`${d.part}/${d.of}`}>
            Part {d.part} of {d.of}
            {d.lists ? ` (${d.lists.join(' and ')} only)` : ''}, which starts: “{d.opening}”
          </li>
        ))}
      </ul>
      <Button size="sm" variant="outline" className="mt-2" onClick={openReforge}>
        Try another model
      </Button>
    </div>
  )
}
