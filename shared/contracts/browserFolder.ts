// An Obsidian vault chosen in the browser's own folder window, handed to the
// server.
//
// When Tusk's Tomes runs somewhere that cannot see the user's disk (a cloud
// host, a container with no vault mounted), the browser reads the notes of
// the folder the user picked and sends them to the server, which keeps a copy
// for as long as it runs (server/features/lore/services/browserCopy.ts). Both
// sides apply the rules below: the browser so it never sends what the server
// would refuse, the server because a request body is input like any other.
//
// Tusk's Vault has the same contract (its shared/browser-folder.ts), copied
// rather than shared, like the rest of the two apps' house rules.

/** One note as the browser sends it. */
export interface BrowserCopyFile {
  /** Folder-relative POSIX path, e.g. `NPCs/Ser Alric.md`. */
  path: string
  text: string
  /** The file's last-modified time, so the vault map's 'changed since' check
   *  sees the same dates it would reading the folder itself. */
  modifiedMs: number
}

/** The same ceiling Tusk's Vault's vault reader walks to. */
export const BROWSER_COPY_MAX_FILES = 5_000
/** A note bigger than this is not prose; it is skipped. */
export const BROWSER_COPY_MAX_FILE_BYTES = 2 * 1024 * 1024
/** Everything sent for one folder. */
export const BROWSER_COPY_MAX_TOTAL_BYTES = 64 * 1024 * 1024
/** One request's worth of notes, kept well under the route's body limit. */
export const BROWSER_COPY_BATCH_BYTES = 2 * 1024 * 1024
export const BROWSER_COPY_BATCH_FILES = 400

/**
 * Is this folder-relative path one the copy accepts? Markdown notes only, no
 * hidden file or folder (`.obsidian`, `.trash`, `.git`), and nothing that
 * could step outside the copy: no empty, `.` or `..` segment, no backslash,
 * colon or NUL.
 */
export function isCopyablePath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) return false
  if (/[\\:\0]/.test(rel)) return false
  if (!rel.toLowerCase().endsWith('.md')) return false
  const segments = rel.split('/')
  return segments.every(s => s.length > 0 && s.length <= 255 && !s.startsWith('.'))
}

/** The folder's name as the copy is kept under: letters, digits, spaces,
 *  `_`, `-` and `.` only, never starting with a dot, never empty. */
export function copyFolderName(name: string): string {
  const cleaned = String(name ?? '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 80)
    .trim()
  return cleaned || 'Vault'
}
