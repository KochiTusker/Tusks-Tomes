import { useEffect, useState } from 'react'
import { listRuns } from '@shared/engine/pipeline/runStorage'
import type { RunCheckpointSummary } from '@shared/engine/pipeline/runCheckpoint'

/** The runs saved part way, read again whenever `reread` changes. Empty when
 *  they can't be read: the page that carries them on says why. */
export function usePausedRuns(reread: unknown): readonly RunCheckpointSummary[] {
  const [runs, setRuns] = useState<readonly RunCheckpointSummary[]>([])
  useEffect(() => {
    let gone = false
    listRuns().then(
      (all) => !gone && setRuns(all),
      () => !gone && setRuns([]),
    )
    return () => {
      gone = true
    }
  }, [reread])
  return runs
}
