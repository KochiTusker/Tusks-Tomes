// Is the Output folder inside (or the same as) the Input folder? Then each new
// chronicle Tomes saves would be read back as lore on the next Refresh. That
// is allowed (the card only warns), so this only answers the question.
//
// Real paths are compared, so a shortcut, a symlink or a mapped drive that
// reaches the same folder counts. Windows and macOS file systems ignore case
// by default, so the comparison does too there; other systems keep it.

import { promises as fs } from 'node:fs'
import path from 'node:path'

/** Whether paths on this platform are compared ignoring case. */
export function caseInsensitiveFolders(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin'
}

/** The folder's real path, or its absolute path when it cannot be resolved
 *  (it does not exist yet, or a drive is not connected). */
export async function realFolderPath(folder: string): Promise<string> {
  const abs = path.resolve(folder)
  try {
    return await fs.realpath(abs)
  } catch {
    return abs
  }
}

/** Pure: is `child` the same folder as `parent`, or inside it? */
export function sameOrInside(
  child: string,
  parent: string,
  ignoreCase: boolean,
  pathApi: typeof path.posix | typeof path.win32 = path,
): boolean {
  const fold = (p: string) => (ignoreCase ? p.toLowerCase() : p)
  const c = fold(pathApi.resolve(child))
  const p = fold(pathApi.resolve(parent))
  if (c === p) return true
  // A prefix test, not path.relative: on Windows path.relative ignores case
  // itself, which would make a case-sensitive comparison impossible there.
  const prefix = p.endsWith(pathApi.sep) ? p : p + pathApi.sep
  return c.startsWith(prefix)
}

const WINDOWS_ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+|\/\/[^\\/]+[\\/][^\\/]+)/

function isWindowsAbsPath(p: string): boolean {
  return WINDOWS_ABS_PATH_RE.test(p)
}

/** Pure: is host label `outputLabel` the same folder as `inputLabel`, or inside
 *  it? Used when Tomes sees mounted folders under different paths and the
 *  launcher supplied the host paths as labels. Windows drive and UNC paths
 *  always compare with Windows separators and ignoring case, even when Tomes
 *  runs on Linux. False when either label is empty or their path styles differ. */
export function outputLabelInsideInput(
  outputLabel: string | null | undefined,
  inputLabel: string | null | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const out = (outputLabel ?? '').trim()
  const inp = (inputLabel ?? '').trim()
  if (!out || !inp) return false

  const outWin = isWindowsAbsPath(out)
  const inpWin = isWindowsAbsPath(inp)
  if (outWin || inpWin) {
    return outWin && inpWin && sameOrInside(out, inp, true, path.win32)
  }

  const outPosix = path.posix.isAbsolute(out)
  const inpPosix = path.posix.isAbsolute(inp)
  if (outPosix || inpPosix) {
    return outPosix && inpPosix && sameOrInside(out, inp, caseInsensitiveFolders(platform), path.posix)
  }

  // Both are relative (such as compose.yaml's ./data/... fallback when started
  // without a launcher). Normalize without resolving against the server's cwd.
  const fold = (p: string) => (caseInsensitiveFolders(platform) ? p.toLowerCase() : p)
  const norm = (p: string) => fold(path.posix.normalize(p.replace(/\\/g, '/')))
  const c = norm(out)
  const p = norm(inp)
  if (c === p) return true
  if (p === '.') return c !== '..' && !c.startsWith('../')
  const prefix = p.endsWith('/') ? p : p + '/'
  return c.startsWith(prefix)
}

/** Whether the Output folder is the Input folder or inside it. False when
 *  either is not set. */
export async function outputInsideInput(
  outputFolder: string | null | undefined,
  inputFolder: string | null | undefined,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (!outputFolder || !inputFolder) return false
  const [out, inp] = await Promise.all([realFolderPath(outputFolder), realFolderPath(inputFolder)])
  return sameOrInside(out, inp, caseInsensitiveFolders(platform))
}
