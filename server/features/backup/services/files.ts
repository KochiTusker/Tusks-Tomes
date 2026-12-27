// Moving files without ever losing one. Every copy a backup or a restore makes
// goes through here: written under a temporary name, flushed, read back and
// compared, and only then given its real name, which is refused if the name is
// taken. Nothing in this file deletes a file someone else made.
//
// The folder is one the person picked: a synced folder, a USB drive, a Docker
// mount of a Windows disk. So names are made safe for Windows, a read that
// hangs (a file the sync program has not downloaded) gives up, and a link
// inside the folder is never followed out of it.

import { createHash } from 'node:crypto'
import { promises as fs, type Stats } from 'node:fs'
import path from 'node:path'
import type { BackupProblem, BackupProblemCode } from '../../../../shared/contracts/backup.js'

const FILES_NAMED = 20

/** A backup or restore that stopped, with the sentence to show. */
export class BackupStop extends Error {
  readonly files?: string[]
  readonly fileCount?: number
  constructor(readonly code: BackupProblemCode, message: string, files?: string[]) {
    super(message)
    this.name = 'BackupStop'
    if (files?.length) {
      this.files = files.slice(0, FILES_NAMED)
      this.fileCount = files.length
    }
  }

  toProblem(): BackupProblem {
    const { code, message, files, fileCount } = this
    return { code, message, ...(files ? { files, fileCount } : {}) }
  }
}

export const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException)?.code

const FULL_DISK = new Set(['ENOSPC', 'EDQUOT'])

export function throwIfDiskFull(err: unknown): void {
  if (FULL_DISK.has(errorCode(err) ?? '')) {
    throw new BackupStop('disk-full', 'The disk is full, so the copy stopped. Everything copied before is still good. Free some space and try again.')
  }
}

export function throwIfStopped(signal?: AbortSignal): void {
  if (signal?.aborted) throw new BackupStop('stopped', 'It was stopped before the end. What was copied is kept, and the next one carries on from there.')
}

/** The file's details; null when nothing is there. Links are not followed. */
export async function lstatOrNull(file: string): Promise<Stats | null> {
  try {
    return await fs.lstat(file)
  } catch (err) {
    if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return null
    throw err
  }
}

/** How long one read may say nothing before the file counts as unreadable. */
const READ_SILENCE_MS = 60_000
const READ_BYTES = 1024 * 1024
/** Closing takes no time, unless the read before it still hangs. */
const CLOSE_MS = 1_000

/** Reads that never came back. Each holds one of the few threads the whole app
 *  reads files with, so a drive that swallows them is left alone. */
let unanswered = 0
const UNANSWERED_LIMIT = 2

/** Read a file to its end, handing on each piece. A read that hangs can't be
 *  ended from here, only walked away from; the file is closed if it ever
 *  answers. */
async function readThrough(file: string, onChunk: (chunk: Buffer) => Promise<void> | void, signal?: AbortSignal): Promise<void> {
  if (unanswered >= UNANSWERED_LIMIT) {
    throw new BackupStop('unreachable', 'A drive or synced folder has stopped answering, so this stopped. What was finished before is still good. Check the drive, restart the app, then try again.')
  }
  throwIfStopped(signal)
  const opening = fs.open(file, 'r')
  let last: Promise<unknown> = opening
  try {
    const handle = await answered(opening, signal)
    const buffer = Buffer.allocUnsafe(READ_BYTES)
    for (;;) {
      const read = handle.read(buffer, 0, READ_BYTES)
      last = read
      const { bytesRead } = await answered(read, signal)
      if (bytesRead === 0) return
      await onChunk(buffer.subarray(0, bytesRead))
      throwIfStopped(signal)
    }
  } finally {
    const closed = last
      .catch(() => undefined)
      .then(async () => (await opening).close())
      .catch(() => undefined)
    if (!(await within(CLOSE_MS, closed))) {
      unanswered++
      void closed.finally(() => unanswered--)
    }
  }
}

/** What a read answers, unless it takes too long or is stopped first. */
async function answered<T>(read: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!(await within(READ_SILENCE_MS, read, signal))) {
    throwIfStopped(signal)
    throw Object.assign(new Error('the file did not answer'), { code: 'ETIMEDOUT' })
  }
  return read
}

/** Whether `work` ends, well or badly, before the time is up or it is stopped. */
function within(ms: number, work: Promise<unknown>, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const end = (ended: boolean) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stopped)
      resolve(ended)
    }
    const stopped = () => end(false)
    const timer = setTimeout(stopped, ms)
    signal?.addEventListener('abort', stopped)
    work.then(() => end(true), () => end(true))
  })
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** What a virus scanner, an indexer or a sync program answers with while it
 *  holds a file for a moment. */
const HELD = ['EPERM', 'EBUSY', 'EACCES']
const HOLD_WAITS_MS = [20, 80, 300]
/** A file that was being saved while it was read needs longer. */
const CHANGING_WAITS_MS = [100, 500, 1_500]

async function retry<T>(work: () => Promise<T>, codes: string[], waits: number[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work()
    } catch (err) {
      if (attempt >= waits.length || !codes.includes(errorCode(err) ?? '')) throw err
      await wait(waits[attempt])
    }
  }
}

/** Again after a moment, when another program had the file or it changed. Not
 *  `patient`: only once, for a drive that has already refused several files. */
export const untilSteady = <T>(work: () => Promise<T>, patient = true): Promise<T> =>
  retry(work, [...HELD, 'ECHANGED', 'EMISMATCH'], patient ? CHANGING_WAITS_MS : CHANGING_WAITS_MS.slice(0, 1))

export async function hashFile(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await readThrough(file, (chunk) => void hash.update(chunk), signal)
  return hash.digest('hex')
}

/** One version of a file: its checksum with the size and date it had then. */
export interface FileVersion {
  sha256: string
  size: number
  modifiedMs: number
}

const versionOf = (sha256: string, stat: Stats): FileVersion => ({ sha256, size: stat.size, modifiedMs: Math.floor(stat.mtimeMs) })

function requireUnchanged(before: Stats, after: Stats, read = after.size): void {
  if (after.size === read && after.size === before.size && after.mtimeMs === before.mtimeMs) return
  throw Object.assign(new Error('the file changed while it was being read'), { code: 'ECHANGED' })
}

/** Read one version of a file that the app may be saving. */
export async function readVersion(file: string, signal?: AbortSignal): Promise<FileVersion> {
  const before = await fs.stat(file)
  const sha256 = await hashFile(file, signal)
  const after = await fs.stat(file)
  requireUnchanged(before, after)
  return versionOf(sha256, after)
}

/** Copy `from` to the unused name `staged` and prove the copy: what was read is
 *  what the disk gives back. */
export async function copyToStaging(from: string, staged: string, signal?: AbortSignal): Promise<FileVersion> {
  const before = await fs.stat(from)
  await fs.mkdir(path.dirname(staged), { recursive: true })
  const hash = createHash('sha256')
  let size = 0
  const out = await fs.open(staged, 'wx')
  try {
    await readThrough(
      from,
      async (chunk) => {
        hash.update(chunk)
        size += chunk.length
        await out.writeFile(chunk)
      },
      signal,
    )
    await out.sync()
  } finally {
    await out.close()
  }
  const sha256 = hash.digest('hex')
  const after = await fs.stat(from)
  requireUnchanged(before, after, size)
  if ((await hashFile(staged, signal)) !== sha256) {
    throw Object.assign(new Error('the copy did not match'), { code: 'EMISMATCH' })
  }
  // Best effort: a drive that keeps no dates only costs a later re-check.
  await fs.utimes(staged, after.atime, after.mtime).catch(() => undefined)
  return versionOf(sha256, after)
}

export async function writeStaged(staged: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(staged), { recursive: true })
  await fs.writeFile(staged, text, { flag: 'wx', flush: true })
}

/** What a drive answers that can't do this, as Windows and some shares can't, or
 *  not while another program looks at the folder. */
const CANNOT_SETTLE = new Set([...HELD, 'EISDIR', 'EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EBADF'])

/** Have the drive write down the names in these folders, not only the contents
 *  of their files, so that a power cut can't keep a backup's record and lose a
 *  file it names. */
export async function settleFolders(dirs: string[]): Promise<void> {
  for (const dir of new Set(dirs)) {
    try {
      const handle = await fs.open(dir, 'r')
      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
    } catch (err) {
      // One that is gone has nothing left to write down.
      if (![...CANNOT_SETTLE, 'ENOENT', 'ENOTDIR'].includes(errorCode(err) ?? '')) throw err
    }
  }
}

/** Give `from` the name `to`, only if nothing has that name. False when
 *  something does. A link then an unlink, because a rename replaces what is
 *  there. A drive without links (exFAT, some shares) gets a look and then a
 *  rename: a file another program saves under the same name in between, a
 *  matter of a millisecond, would be replaced.
 *
 *  `ourCopy`: `from` is a working copy, so one that can't be removed yet is
 *  only litter. Otherwise it is an error: the name must be free afterwards. */
export async function moveIfFree(from: string, to: string, { ourCopy = false } = {}): Promise<boolean> {
  try {
    await fs.link(from, to)
  } catch (err) {
    if (errorCode(err) === 'EEXIST') return false
    throwIfDiskFull(err)
    if ((await lstatOrNull(to)) !== null) return false
    await retry(() => fs.rename(from, to), HELD, HOLD_WAITS_MS)
    return true
  }
  await retry(() => fs.unlink(from), HELD, HOLD_WAITS_MS).catch(async (err) => {
    if (ourCopy) return
    // Still under its old name? Then it needn't be under both.
    if (await lstatOrNull(from)) await fs.unlink(to).catch(() => undefined)
    throw err
  })
  return true
}

/** Make `rel`'s parent folder inside `root`, refusing a link that leads out. */
export async function folderFor(root: string, rel: string): Promise<string> {
  const target = path.join(root, ...rel.split('/'))
  const dir = path.dirname(target)
  await fs.mkdir(dir, { recursive: true })
  if (!(await liesIn(root, dir))) {
    throw Object.assign(new Error('a link leads out of the folder'), { code: 'ELOOP' })
  }
  return target
}

/** Whether the folder is in `root` by its own address too, and not by way of a link. */
export async function liesIn(root: string, dir: string): Promise<boolean> {
  return isInside(await fs.realpath(root), await fs.realpath(dir))
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/** A path as records keep it: relative, forward slashes, no way out. A record
 *  is a file anyone could have edited, so every path in one is checked. */
export function isSafeRelative(rel: unknown): rel is string {
  return (
    typeof rel === 'string' &&
    rel.length > 0 &&
    rel.length < 4096 &&
    !/[\0\\]/.test(rel) &&
    !/^[a-z]:/i.test(rel) &&
    rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  )
}

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i

/** The nearest name every system accepts. The record keeps the original. */
export function portablePath(rel: string): string {
  return rel
    .split('/')
    .map((part) => {
      // eslint-disable-next-line no-control-regex
      const clean = part.replace(/[<>:"\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, (end) => '_'.repeat(end.length))
      return fitted(WINDOWS_DEVICE.test(clean) ? `_${clean}` : clean)
    })
    .join('/')
}

/** File systems stop at 255 bytes; a sync program adds some of its own. */
const LONGEST_NAME = 240

/** One name with `suffix` before its extension, cut to what every disk takes.
 *  What is cut off leaves a mark, so that two long names stay two names. */
function fitted(name: string, suffix = ''): string {
  const { name: stem, ext } = path.posix.parse(name)
  const whole = `${stem}${suffix}${ext}`
  if (Buffer.byteLength(whole) <= LONGEST_NAME) return whole
  const mark = `~${createHash('sha256').update(name).digest('hex').slice(0, 8)}`
  const tail = `${mark}${suffix}${ext.slice(0, 20)}`
  let kept = ''
  for (const letter of stem) {
    if (Buffer.byteLength(kept + letter + tail) > LONGEST_NAME) break
    kept += letter
  }
  return kept + tail
}

/** `Notes/a.md` + ` (2)` = `Notes/a (2).md`. */
export function withSuffix(rel: string, suffix: string): string {
  const cut = rel.lastIndexOf('/') + 1
  return rel.slice(0, cut) + fitted(rel.slice(cut), suffix)
}

/** What two names have in common on a disk that ignores case (Windows, macOS). */
export const sameNameKey = (rel: string): string => rel.normalize('NFC').toLowerCase()

/** Stop before starting when the drive plainly lacks the room. A drive that
 *  does not say how much it has is found out by writing. */
export async function requireSpace(dir: string, bytes: number): Promise<void> {
  if (bytes === 0) return
  const stats = await fs.statfs(dir).catch(() => null)
  if (!stats || stats.blocks === 0) return
  const free = stats.bavail * stats.bsize
  if (free >= bytes) return
  throw new BackupStop(
    'disk-full',
    `There isn't enough room: ${inWords(bytes)} is needed and ${inWords(free)} is free. Nothing was changed.`,
  )
}

function inWords(bytes: number): string {
  const gb = bytes / 1024 ** 3
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.ceil(bytes / 1024 ** 2)} MB`
}

/** One file or folder under two spellings (a link, another letter case)? One that
 *  isn't there yet goes by its name. */
export async function isOneFile(a: string, b: string): Promise<boolean> {
  if (path.resolve(a) === path.resolve(b)) return true
  const [x, y] = await Promise.all([a, b].map((file) => fs.stat(file, { bigint: true }).catch(() => null)))
  return x !== null && y !== null && x.ino !== 0n && x.ino === y.ino && x.dev === y.dev
}
