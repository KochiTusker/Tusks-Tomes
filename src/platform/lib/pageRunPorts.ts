// The page's side of a run: the ports in shared/engine/platform/runContext.ts
// answered by the browser, installed by importing this file (src/main.tsx
// does). This is the only file between the run engine and the browser's
// storage, window and network; engineering/tests/engineClosure.test.ts holds
// the engine to that.

import { isPersistingBlockedChunks, vlog } from '@/features/maintenance/lib/verboseLog'
import { installPagePorts, type RunPorts } from '@shared/engine/platform/runContext'
import { safeGet, safeGetRaw, safeSet, safeSetRaw } from './storage'

const pageRunPorts: RunPorts = {
  // Writes go through the quota guard, which warns the user on a full store.
  store: {
    get: (key, fallback) => safeGet(key, fallback),
    set: (key, value) => void safeSet(key, value),
    getRaw: (key) => safeGetRaw(key),
    setRaw: (key, value) => void safeSetRaw(key, value),
  },
  // Looked up on every call: a test replaces the global fetch.
  fetch: (...args) => fetch(...args),
  announce: (event, detail) => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(event, { detail }))
  },
  diagnostics: {
    log: (category, payload) => vlog(category, payload),
    keepBlockedChunks: () => isPersistingBlockedChunks(),
  },
}

installPagePorts(pageRunPorts)
