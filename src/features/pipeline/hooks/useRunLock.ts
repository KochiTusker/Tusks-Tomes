// Which tab is driving the run. A run lives in one tab's memory while its
// status is shared by every tab through localStorage, so another tab needs a
// way to tell "running over there" from "died with its page". The driving tab
// holds a Web Lock for as long as it runs; the browser drops it when the tab
// goes, however it goes. Without Web Locks every such run counts as dead.
import { useEffect, useRef, useState } from 'react'
import { apiJson } from '@shared/engine/platform/apiClient'
import type { JobList } from '@shared/contracts/jobs'

const RUN_LOCK = 'sbts:chronicle-run'
const REFORGE_LOCK = 'sbts:reforge'

const locks = (): LockManager | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.locks

async function held(...names: string[]): Promise<boolean> {
  return ((await locks()?.query())?.held ?? []).some((l) => names.includes(l.name ?? ''))
}

/** Whether the server is writing or adding to one, which it does with no tab
 *  holding it. */
async function serverIsWriting(): Promise<boolean> {
  try {
    const { jobs } = await apiJson<JobList>('/api/jobs', { errorMode: 'json' })
    return jobs.some((j) => j.kind !== 'transcribe' && (j.state === 'running' || (j.state === 'queued' && !j.held)))
  } catch {
    // Another device is told nothing about this computer's runs.
    return false
  }
}

/** Whether a chronicle is being written or reforged, in this tab, in another
 *  or on the server. */
export const chronicleRunning = async (): Promise<boolean> => (await held(RUN_LOCK, REFORGE_LOCK)) || serverIsWriting()

/** Say that a Reforge is running, for whoever must not start beside one. */
export const useReforgeLock = (running: boolean): void => useHoldLock(REFORGE_LOCK, running)

/** Hold a lock while `running`. Shared, so no tab ever waits to start. */
function useHoldLock(name: string, running: boolean): void {
  useEffect(() => {
    const manager = locks()
    if (!running || !manager) return
    let release = () => {}
    const done = new Promise<void>((resolve) => {
      release = resolve
    })
    void manager.request(name, { mode: 'shared' }, () => done)
    return () => release()
  }, [name, running])
}

/**
 * True while the saved status says "running" and another tab holds the run.
 * `onDead` fires when no tab does: on first load after a reload, or when the
 * driving tab is closed mid-run.
 */
export function useRunElsewhere({
  running,
  statusRunning,
  isMine,
  onDead,
}: {
  running: boolean
  statusRunning: boolean
  isMine: () => boolean
  onDead: () => void
}): boolean {
  useHoldLock(RUN_LOCK, running)
  const [elsewhere, setElsewhere] = useState(false)
  /** False until this page has judged the status it loaded with. */
  const judgedLoad = useRef(false)
  const latest = useRef({ isMine, onDead })
  latest.current = { isMine, onDead }

  useEffect(() => {
    if (!statusRunning || latest.current.isMine()) {
      judgedLoad.current = true
      return
    }
    const onLoad = !judgedLoad.current
    const manager = locks()
    if (!manager) {
      judgedLoad.current = true
      if (onLoad) latest.current.onDead()
      return
    }
    const stop = new AbortController()
    void (async () => {
      const alive = await held(RUN_LOCK)
      if (stop.signal.aborted) return
      judgedLoad.current = true
      if (!alive) {
        if (onLoad) latest.current.onDead()
        return
      }
      setElsewhere(true)
      // Granted only once the driving tab lets go.
      await manager.request(RUN_LOCK, { signal: stop.signal }, () => latest.current.onDead())
    })().catch(() => {
      /* aborted: the status moved on */
    })
    return () => {
      stop.abort()
      setElsewhere(false)
    }
  }, [statusRunning])

  return elsewhere
}
