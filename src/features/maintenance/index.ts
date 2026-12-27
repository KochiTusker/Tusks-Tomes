// Maintenance: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { DevTestModeCard } from './components/DevTestModeCard'
export { DiagnosticsCard } from './components/DiagnosticsCard'
export { SavedFilesNotice } from './components/SavedFilesNotice'
export { UpdaterCard } from './components/UpdaterCard'
export { extractSymbolFromError, requestBundle, shouldAutoCheckpointOnError } from './lib/diagnose'
export { useSettingsReplaced } from './hooks/useSettingsReplaced'
export { getSystemInfo } from './lib/system'
export type { SystemInfo } from './lib/system'
export { vlog } from './lib/verboseLog'
