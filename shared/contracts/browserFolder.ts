// An Input folder chosen in the browser's own folder window, handed to the
// server.
//
// When Tusk's Tomes runs somewhere that cannot see the user's disk (a cloud
// host, a container with no folder mounted), the browser reads the notes of
// the folder the user picked and sends them to the server, which keeps a copy
// in its own data directory (server/features/lore/services/browserCopy.ts).
// Refreshing the folder sends only what changed: the browser lists every
// note's size and date, the server answers which it needs (planCopySync) and
// which it holds that the folder no longer has. Both sides apply the rules
// below: the browser so it never sends what the server would refuse, the
// server because a request body is input like any other.
//
// Tusk's Vault has the same contract (its shared/browser-folder.ts), copied
// rather than shared, like the rest of the two apps' house rules.

/** Dropped into a folder of working material that is not campaign canon, so
 *  a lore reader (Tomes' own and Tusk's Vault) leaves it out. A raw session
 *  transcript would otherwise be read back as lore. The browser applies it
 *  too, because the marker itself is never copied to the server. */
export const NOT_LORE_MARKER_FILENAME = '.tusks-not-lore'

/** One note as the browser sends it. */
export interface BrowserCopyFile {
  /** Folder-relative POSIX path, e.g. `NPCs/Ser Alric.md`. */
  path: string
  /** The file's text, or its bytes in base64 when `encoding` says so (a
   *  `.pdf` or `.docx`, which are not text). */
  text: string
  /** `base64` for a document that is not text (see isBinaryCopyPath); absent
   *  for text, which travels as it is. */
  encoding?: 'base64'
  /** The file's last-modified time, so the vault map's 'changed since' check
   *  sees the same dates it would reading the folder itself. */
  modifiedMs: number
}

/** One note as the browser lists it before sending anything: no text. */
export interface BrowserCopyManifestEntry {
  /** Folder-relative POSIX path, as in BrowserCopyFile. */
  path: string
  /** The file's size in bytes, as the browser reports it. */
  size: number
  modifiedMs: number
}

/** What the server needs from the browser to bring its copy up to date. */
export interface BrowserCopySyncPlan {
  /** Notes new to the copy or changed since it was read: send these. */
  send: string[]
  /** Notes the copy holds that the folder no longer has: the copy drops them. */
  remove: string[]
  /** Notes already current: nothing to send. */
  unchanged: number
}

/**
 * Compare what the copy holds with what the folder lists now. `held` is what
 * the copy recorded for each note when it received it; `present` says which
 * of those notes are still on the server's disk, so a note lost from the copy
 * is sent again.
 */
export function planCopySync(
  held: Readonly<Record<string, { size: number; modifiedMs: number }>>,
  listed: readonly BrowserCopyManifestEntry[],
  present: (path: string) => boolean,
): BrowserCopySyncPlan {
  const send: string[] = []
  let unchanged = 0
  const now = new Set<string>()
  for (const entry of listed) {
    now.add(entry.path)
    const had = held[entry.path]
    if (had && had.size === entry.size && had.modifiedMs === entry.modifiedMs && present(entry.path)) unchanged++
    else send.push(entry.path)
  }
  const remove = Object.keys(held).filter(p => !now.has(p))
  return { send, remove, unchanged }
}

/** What the server answers instead of finishing when the refreshed folder lacks
 *  files its copy holds. The folder may still be syncing, or be another one of
 *  the same name, so nothing is dropped until the user says so. */
export interface BrowserCopyMissing {
  /** Files that would be lost from the copy. */
  count: number
  /** Files the copy holds now. */
  held: number
  /** The first few of them, by path. */
  examples: string[]
  /** They are in the copy of another folder, which this one replaces. */
  otherFolder?: true
}

export const BROWSER_COPY_MISSING_EXAMPLES = 5

/** The question put to the user, for a browser's yes/no window. */
export function missingFilesQuestion(app: string, folder: string, m: BrowserCopyMissing): string {
  const more = m.count - m.examples.length
  const all = m.count === m.held
  const examples = m.examples.map(p => `• ${p}`).join('\n') + (more > 0 ? `\n…and ${more} more` : '')
  if (m.otherFolder) {
    return [
      `${all && m.held > 1 ? 'All' : m.count} of the ${m.held} files ${app} holds would not come from the folder "${folder}". They are missing, empty, too big, or not notes in an Obsidian vault:`,
      examples,
      'Still syncing, or not the folder you meant? Press Cancel and nothing changes.',
      `Press OK to use this folder without them. They go only from the copy ${app} keeps; your own folders are never changed.`,
    ].join('\n\n')
  }
  return [
    all
      ? `${m.held === 1 ? 'The 1 file' : `All ${m.held} files`} ${app} holds ${m.held === 1 ? 'is' : 'are'} missing or empty in the folder "${folder}".`
      : `${m.count} of the ${m.held} files ${app} holds ${m.count === 1 ? 'is' : 'are'} missing or empty in the folder "${folder}":`,
    ...(all ? [] : [examples]),
    'Still syncing, or not the folder you meant? Press Cancel and nothing changes.',
    `Press OK if you removed, renamed or emptied them on purpose. They go only from the copy ${app} keeps; your own folder is never changed.`,
  ].join('\n\n')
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

/** The documents Tusk's Tomes' reader takes (documents.ts, SUPPORTED_DOC_EXTS),
 *  so a plain folder of them works as a browser copy too. */
export const COPYABLE_EXTENSIONS: readonly string[] = ['.md', '.txt', '.pdf', '.docx']
/** The ones that are not text: they travel as base64. */
const BINARY_EXTENSIONS: readonly string[] = ['.pdf', '.docx']

function hasExtension(rel: string, list: readonly string[]): boolean {
  const lower = rel.toLowerCase()
  return list.some(ext => lower.endsWith(ext))
}

/** Is this a document whose bytes are not text (a `.pdf` or `.docx`)? */
export function isBinaryCopyPath(rel: string): boolean {
  return hasExtension(rel, BINARY_EXTENSIONS)
}

/**
 * Is this folder-relative path one the copy accepts? A document Tomes reads
 * (COPYABLE_EXTENSIONS), no hidden file or folder (`.obsidian`, `.trash`,
 * `.git`), and nothing that could step outside the copy: no empty, `.` or
 * `..` segment, no backslash, colon or NUL.
 */
export function isCopyablePath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) return false
  if (/[\\:\0]/.test(rel)) return false
  if (!hasExtension(rel, COPYABLE_EXTENSIONS)) return false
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
