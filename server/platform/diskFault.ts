// What to tell the user when the disk says no. The system's own words ("EROFS:
// read-only file system, open '/data/…'") go in the log, not on the screen.

const SAY: Record<string, string> = {
  ENOSPC: 'The disk is full. Free some space, then try again.',
  EDQUOT: 'The disk is full. Free some space, then try again.',
  EROFS: "Tomes can read the folder but can't save in it. Allow saving there, or choose another folder, then try again.",
  EACCES: "Tomes isn't allowed to use a file or folder it needs. Check who may change it, and close any program that has it open, then try again.",
  EPERM: "Tomes isn't allowed to use a file or folder it needs. Check who may change it, and close any program that has it open, then try again.",
  EBUSY: 'Another program is using a file Tomes needs. Close it, then try again.',
  ENOENT: 'A file or folder Tomes needs is not there. If it is on another drive or a synced folder, check that it is connected, then try again.',
  ENOTDIR: 'There is a file where Tomes needs a folder. Move or rename that file, then try again.',
  ENAMETOOLONG: 'That name is too long for a file. Use a shorter one.',
  EIO: 'The disk could not be read or written. Check that it is connected and working, then try again.',
}

/** Codes that starting a program or reaching a server fails with too. A full
 *  disk is only ever a disk, and names no file. */
const NEEDS_A_FILE = new Set(['ENOENT', 'EACCES', 'EPERM'])

/** A failure as a route answers it: in words for the user, with the system's
 *  code where there is one, for a caller that acts on it. */
export function faultReply(err: unknown): { error: string; code?: string } {
  const { message, code, path } = err as NodeJS.ErrnoException
  const aboutAFile = code && (path !== undefined || !NEEDS_A_FILE.has(code))
  const say = aboutAFile && !message.includes('spawn') ? SAY[code] : undefined
  if (!say) return { error: message }
  // The name alone: where it is stays in the log.
  const name = path?.split(/[\\/]/).pop()?.replace(/\.[0-9a-f]{12}\.tmp$/, '')
  return { error: name ? `${say} (${name})` : say, code }
}
