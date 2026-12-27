import { useServerRuns } from '../hooks/useServerRuns'

/** Tomes has stopped answering, so what is said of its runs may be old. */
export function OutOfReach() {
  const { on, jobs, followUps, reforges, outOfReach } = useServerRuns()
  if (!outOfReach || (!on && jobs.length + followUps.length + reforges.length === 0)) return null
  return (
    <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      Can't reach Tusk's Tomes. Your run carries on if Tomes is still open, and this page catches up by itself.
    </p>
  )
}
