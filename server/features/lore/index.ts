// Tome of Lore (server): the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { loreRouter } from './routes/lore.js'
export { registerInputFolderRoutes } from './routes/inputFolder.js'
export { vaultRouter } from './routes/vault.js'
export { notesInVault } from './services/vaultNotes.js'
export { browserCopyDirs, derivedDirFor, tidyBrowserCopies } from './services/browserCopy.js'
export { initAliasIndexManager } from './services/aliasIndexManager.js'
export { canOpenFolderWindow, pickFolder } from './services/folderDialog.js'
export { forgetInputStatusCache } from './services/source/inputStatus.js'
export { inputFolderProblem, notesFolders, notesOfEverySession, notesReadable, placeOf, readCampaignNotes, readSharedInputFolder } from './services/source/inputFolder.js'
export { carryChoices, folderRecordFile } from './services/source/folderRecord.js'
export { realFolderPath, sameOrInside, caseInsensitiveFolders } from './services/source/outputOverlap.js'
export { walkFiles } from './services/documents.js'
export { detectLore } from './services/detection.js'
export { docxBufferToMarkdown } from './services/docxToMarkdown.js'
export { autoApplyFrontmatter } from './services/entityExtraction.js'
