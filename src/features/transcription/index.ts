// Audio transcription: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { AddonsManager } from './components/AddonsManager'
export { CloudTranscriptionPanel } from './components/CloudTranscriptionPanel'
export { LaughterAddOn } from './components/LaughterAddOn'
export { SessionsList } from './components/SessionsList'
export type { UploadStage } from './components/UploadPanel'
export { WhisperCppPanel } from './components/WhisperCppPanel'
export { CpuWhisperWarning, OldDriverWarning, PythonBlockedNotice } from './components/WhisperPrereqs'
export { WhisperSettings } from './components/WhisperSettings'
export { useLaughterOn } from './hooks/useLaughterOn'
export { listSessions, sbvDownloadUrl } from './lib/sessionsClient'
export type { SessionManifest } from './lib/sessionsClient'
export { streamAddonInstall } from './lib/addonInstallStream'
export type { InstallLogEntry } from './lib/addonInstallStream'
