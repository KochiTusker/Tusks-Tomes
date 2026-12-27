// What the Folders card shows about the Input folder: what the AI reads for
// grounding. The server answers it (server/features/lore/services/source/
// inputStatus.ts); the card draws it. The Output folder's own status is the
// lore folder's (LoreStatus, GET /api/lore/status).

import type { NotesChanges } from './notesChanges.js'

export type InputFolderStatus = {
  /** An Input folder is chosen. When not, Tomes reads the Output folder. */
  set: boolean
  path: string
  /** The folder's name, kept when the folder itself cannot be read, so the
   *  card can say which folder to read again. */
  name: string
  /** A folder is chosen but its notes cannot be found right now: it moved, a
   *  drive is not connected, a browser copy has not been read again, or it is
   *  empty when it held notes before. Chronicles are written without them. Nothing is read
   *  from it until it is. */
  missing: boolean
  /** What reading it means: the vault readers or the document reader. Null
   *  when unset or missing. */
  kind: 'obsidian-vault' | 'folder' | null
  /** Read in the browser and kept by Tomes as a copy, not read in place. */
  browserCopy: boolean
  /** Notes (a vault) or documents (any other folder). Null when unknown. */
  count: number | null
  /** The count is still being made (a big folder on a slow mount); `count`
   *  and `changes` are the last ones known, or null, until it is done. Ask again for them. */
  counting: boolean
  /** When the vault map was last built, when one exists. */
  mapBuiltAt: string | null
  /** When the folder was last read (chosen or refreshed). */
  readAt: string | null
  /** What changed in the folder since it was last read. Null while that is not
   *  known, and for a browser copy: only the browser can see the folder it came
   *  from. */
  changes: NotesChanges | null
  /** The Output folder is this folder or inside it, so each chronicle Tomes
   *  saves would be read back as lore. The card warns; nothing is blocked. */
  outputInsideInput: boolean
  /** Where the Output folder is on the owner's computer, when Tomes runs
   *  somewhere that sees it under another name (the Docker version, whose
   *  launchers pass the host path). Empty when the path Tomes sees is the real
   *  one. Never used to open or write anything; compared with `inputHostLabel`
   *  when both are set to compute `outputInsideInput`. */
  outputHostLabel: string
  /** Where the Input folder is on the owner's computer, when the folder is the
   *  one the computer mounts into Tomes (the Docker version) and the launcher
   *  that started it said where that is. Empty for any other folder.
   *  Never used to open anything; compared with `outputHostLabel` when both
   *  are set to compute `outputInsideInput`. */
  inputHostLabel: string
  /** The folder the computer mounts into Tomes, while another is read or none:
   *  one press reads it. `label` is where it is on the owner's computer, empty
   *  when the launcher didn't say. Null when it is the one in use, or there is
   *  none. */
  mountNotInUse: { path: string; label: string } | null
}
