/** Why a saved file that exists could not be used. `damaged`: it opened, but
 *  its contents make no sense. `unreadable`: it could not be opened at all
 *  (permissions, another program holding it), which may pass by itself. */
export type SavedFileProblem = 'damaged' | 'unreadable'

/** The files a user would hate to lose. `resettable`: the screen that shows the
 *  file has no other way to replace a damaged one, so the notice offers to keep
 *  it aside and start fresh. */
export const SAVED_FILES = {
  settings: { what: 'settings', file: 'settings.json', resettable: false },
  keys: { what: 'API keys', file: 'providers.enc', resettable: false },
  routing: { what: 'AI choices', file: 'routing.json', resettable: true },
  profiles: { what: 'model choices', file: 'profiles.json', resettable: true },
  speakers: { what: 'speaker list', file: 'speakers.json', resettable: true },
  glossary: { what: 'glossary', file: 'glossary.json', resettable: true },
  campaigns: { what: 'list of campaigns', file: 'campaigns.json', resettable: false },
  inputFolder: { what: 'choice of Input folder', file: 'input-folder.json', resettable: false },
  folderChoices: { what: 'choice of folders to read', file: 'folder-choices.json', resettable: false },
} as const

export type SavedFileId = keyof typeof SAVED_FILES

export type SavedFileNotice = { id: SavedFileId; problem: SavedFileProblem }

/** Answer of GET /api/saved-files. */
export type SavedFilesStatus = { problems: SavedFileNotice[] }
