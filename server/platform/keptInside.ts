// Whether this install keeps everything in storage of its own, with no folder
// of the owner's computer behind it (docker/compose.inside.yaml). Such storage
// goes when the owner removes the program that holds it, so nothing in it
// counts as a second copy.

import type { StartedWith } from '../../shared/contracts/keptInside.js'

const text = (value = '') => value.trim().slice(0, 1024)

/** The folders and the line this install was started with. Labels are for the
 *  screen only, never used as paths. */
export function startedWith(env: NodeJS.ProcessEnv = process.env): StartedWith {
  return {
    copyFolder: text(env.TUSKS_BACKUP_DIR) && (text(env.TUSKS_BACKUP_DIR_LABEL) || text(env.TUSKS_BACKUP_DIR)),
    notesFolder: text(env.TUSKS_INPUT_DIR_LABEL),
    outputFolder: text(env.TUSKS_LORE_DIR_LABEL),
    savedFolder: text(env.TUSKS_SAVED_DIR_LABEL),
    startLine: text(env.TUSKS_START_LINE),
  }
}

/** Null for an install that saves into a folder. */
export const keptInside = (env: NodeJS.ProcessEnv = process.env): StartedWith | null => (env.TUSKS_KEPT_INSIDE === '1' ? startedWith(env) : null)

/** Saves into a folder, and was started by the pasted line. */
export const folderByLine = (env: NodeJS.ProcessEnv = process.env): StartedWith | null =>
  env.TUSKS_KEPT_INSIDE !== '1' && text(env.TUSKS_START_LINE) ? startedWith(env) : null
