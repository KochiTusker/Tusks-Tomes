// Chronicle library: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { ChronicleView } from './components/ChronicleView'
export { DeskLibrary, type DeskLibraryProps, type LibraryJob } from './components/DeskLibrary'
export { useChronicleLength, type ChronicleLength } from './hooks/useChronicleLength'
export { usePlayerNames } from './hooks/useReadyToShare'
export { ObsidianNotesCard, PlayerNamesCard } from './components/SessionChoiceCards'
export { SavedChroniclesPanel } from './components/SavedChroniclesPanel'
export {
  CHRONICLE_LIBRARY_EVENT,
  emitChronicleLibraryChanged,
  type LibraryChange,
  getChronicle,
  listChronicles,
  listEveryChronicle,
  saveChronicle,
  updateChronicle,
} from './lib/chronicleLibrary'
export type { ChronicleSummary, SavedChronicle } from './lib/chronicleLibrary'
export { changeSavedExtras, type ExtrasChange } from './lib/removing'
export { REWRITE_JOB } from './lib/reforgeLaunch'
export { canBeRead, sessionName } from './lib/summary'
export type { LibraryPlace, OpenAt } from './lib/summary'
export { buildPartialMarkdown, downloadMarkdownFile } from './lib/exportMarkdown'
export { dayWords, sessionDay } from './lib/playedWords'
