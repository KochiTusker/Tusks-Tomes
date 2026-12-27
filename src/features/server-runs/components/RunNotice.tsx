import type { ReactNode } from 'react'
import { sessionName } from '@/features/library'
import { useCurrentRun } from '@/features/pipeline'
import { DESK } from '@/platform/lib/look'
import { Button } from '@/platform/ui/button'
import { useServerRuns } from '../hooks/useServerRuns'
import { wasLookedAt } from '../lib/runsStore'
import { needsSomeone, runTitle, standing } from '../lib/runWords'

/** Over every page but the one with the runs: a run that goes no further until
 *  somebody comes back to it, or a finished one with something to check that
 *  nobody has looked at yet. */
export function RunNotice({ onOpen }: { onOpen: (id?: string) => void }) {
  const { jobs, followUps, reforges } = useServerRuns()
  const waiting = [...jobs, ...followUps, ...reforges].filter((j) => needsSomeone(j) || (j.state === 'done' && j.toCheck && !wasLookedAt(j.id)))
  const here = useCurrentRun()
  if (waiting.length === 0) {
    // Today's look opens the page's own questions over whatever is on screen.
    if (!DESK || here.stage !== 'questions') return null
    return (
      <Notice action="Answer" onOpen={() => onOpen()}>
        <span className="font-medium">Your chronicle is waiting for you.</span> {sessionName(here)}
      </Notice>
    )
  }
  const [first] = waiting
  return (
    <Notice action={first.state === 'waiting-for-answers' ? 'Answer' : 'Show'} onOpen={() => onOpen(first.id)}>
      <span className="font-medium">{standing(first)}.</span> {runTitle(first)}
      {waiting.length > 1 && `, and ${waiting.length - 1} more`}
    </Notice>
  )
}

const Notice = ({ action, onOpen, children }: { action: string; onOpen: () => void; children: ReactNode }) => (
  <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
    <span>{children}</span>
    <Button size="sm" variant="outline" onClick={onOpen}>
      {action}
    </Button>
  </div>
)
