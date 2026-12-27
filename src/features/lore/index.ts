// Tome of Lore: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { FoldersCard } from './components/FoldersCard'
export { NotesFolderNotice } from './components/NotesFolderNotice'
export { useNotesFolder } from './hooks/useNotesFolder'
export { PairedVaultLine, VaultLinkAddOn, VaultPairCard } from './components/VaultPairCard'
export { readLoreAfresh, readLoreForRun, useLoreDocuments } from './hooks/useLoreDocuments'
export { getLoreStatus, saveChronicleToLore } from './lib/lore'
export { pickInputFolder } from './lib/browserFolder'
export { getInputFolder, inputFolderLabel, outputFolderLabel, setInputFolder } from './lib/inputFolder'
export type { LoreStatus } from './lib/lore'
export { usePairedVault } from './hooks/usePairedVault'
export { exportChronicleToVault } from './lib/vault'
export { DEFAULT_RETRIEVAL_MAX_CHARS } from '@shared/engine/lore/vaultRetrieval'
