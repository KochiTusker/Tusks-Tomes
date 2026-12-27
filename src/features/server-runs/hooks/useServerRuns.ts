import { useSyncExternalStore } from 'react'
import { getView, subscribe, type ServerRunsView } from '../lib/runsStore'

/** The runs on the server, kept up to date while anything shows them. */
export function useServerRuns(): ServerRunsView {
  return useSyncExternalStore(subscribe, getView)
}
