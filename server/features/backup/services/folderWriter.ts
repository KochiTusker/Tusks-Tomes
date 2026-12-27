// The one way a backup writes into the folder: a copy is made and proved in a
// working folder of its own, then given a name nothing has. A version it
// replaces moves to "Earlier versions" first.
//
// The working folder also lists what was put in place, so a backup that was cut
// off is recognised by the next one as this installation's own work.

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { FULL_CHRONICLES, NOTES_COPY, RECORDINGS } from './layout.js'
import { copyToStaging, errorCode, folderFor, isSafeRelative, liesIn, lstatOrNull, moveIfFree, settleFolders, throwIfDiskFull, untilSteady, withSuffix, writeStaged, type FileVersion } from './files.js'
import { takeLock } from './lock.js'
import { EARLIER_VERSIONS, forgetMoves, MOVES, moveLine, RECORDS, UNFINISHED } from './record.js'

/** Marks a folder of working files that no app should read as lore. Each folder
 *  in one of these is marked by itself (a session, an app's records, a date),
 *  because the person may keep notes of their own beside it. */
export const NOT_LORE = '.tusks-not-lore'
const NOT_LORE_TEXT = "Kept by Tusk's Tomes and Tusk's Vault. Not campaign lore: neither app reads this folder as notes.\n"
const HOLD_NO_LORE = new Set([RECORDINGS, FULL_CHRONICLES, NOTES_COPY, RECORDS, EARLIER_VERSIONS])

export class FolderWriter {
  private staged = 0
  private putAny = false
  /** Paths in folders laid out for a person, by session: no lore either. */
  readonly arranged = new Set<string>()
  /** Every name given here since the last finished backup. */
  private readonly named: Set<string>

  private constructor(
    private readonly root: string,
    /** Its working folder, by its path in the backup folder. */
    readonly staging: string,
    /** Paths this installation has put in place without a finished backup yet,
     *  each with its checksum. */
    readonly placed: ReadonlyMap<string, string>,
    private readonly unlock: () => Promise<void>,
  ) {
    this.named = new Set(placed.keys())
  }

  /** Start writing. `owner` is the app and installation; a second one of the
   *  same owner is refused. */
  static async open(root: string, owner: string): Promise<FolderWriter> {
    const unfinished = path.join(root, UNFINISHED)
    const unlock = await takeLock(path.join(unfinished, `${owner}.lock`))
    try {
      // What a backup that was cut off left: remembered here, then cleared.
      const left = (await fs.readdir(unfinished)).filter((n) => n.startsWith(`${owner}-`))
      const placed = new Map<string, string>()
      for (const name of left) for (const [rel, sha256] of await readPlaced(path.join(unfinished, name, 'placed.txt'))) placed.set(rel, sha256)
      const staging = `${UNFINISHED}/${owner}-${randomUUID().slice(0, 8)}`
      await fs.mkdir(path.join(root, staging), { recursive: true })
      await fs.writeFile(path.join(root, staging, 'placed.txt'), [...placed].map(([rel, sha256]) => placedLine(rel, sha256)).join(''), { flush: true })
      for (const name of left) await fs.rm(path.join(unfinished, name), { recursive: true, force: true }).catch(() => undefined)
      return new FolderWriter(root, staging, placed, unlock)
    } catch (err) {
      await unlock()
      throw err
    }
  }

  /** Copy a file of the app into the working folder and prove the copy. */
  async stage(live: string, patient: boolean, signal?: AbortSignal): Promise<FileVersion & { staged: string }> {
    return untilSteady(async () => {
      const staged = path.join(this.root, this.staging, 'files', String(++this.staged))
      try {
        return { staged, ...(await copyToStaging(live, staged, signal)) }
      } catch (err) {
        await fs.rm(staged, { force: true }).catch(() => undefined)
        throw err
      }
    }, patient)
  }

  /** Make the folders above `rel` and answer the path to use: never by way of a
   *  link that leads out, and beside a file that has the name a folder needs. */
  async wayTo(rel: string): Promise<string> {
    try {
      await folderFor(this.root, rel)
      return rel
    } catch (err) {
      if (!['ENOTDIR', 'EEXIST'].includes(errorCode(err) ?? '')) throw err
    }
    const parts = rel.split('/')
    for (let i = 1; i < parts.length; i++) {
      const above = parts.slice(0, i).join('/')
      if ((await lstatOrNull(path.join(this.root, above)))?.isFile()) return this.wayTo([withSuffix(above, ' (folder)'), ...parts.slice(i)].join('/'))
    }
    throw new Error('something is in the way of a folder')
  }

  /** Whether the folder still takes files at all. */
  async takesFiles(): Promise<boolean> {
    const probe = path.join(this.root, this.staging, 'probe')
    try {
      await writeStaged(probe, 'probe')
      return (await fs.readFile(probe, 'utf8')) === 'probe'
    } catch {
      return false
    } finally {
      await fs.rm(probe, { force: true }).catch(() => undefined)
    }
  }

  /** Give a staged copy its name; false when something has that name. */
  async putInPlace(rel: string, staged: string, { sha256, size }: Pick<FileVersion, 'sha256' | 'size'>): Promise<boolean> {
    if ((await lstatOrNull(staged))?.size !== size) throw new Error('the working copy is gone or was changed')
    const target = await folderFor(this.root, rel)
    await this.markNotLore(rel)
    if (!(await moveIfFree(staged, target, { ourCopy: true }))) return false
    this.putAny = true
    this.named.add(rel)
    await fs.appendFile(path.join(this.root, this.staging, 'placed.txt'), placedLine(rel, sha256))
    return true
  }

  /** Give the app's own copy at `from` another place: true once it is there. It
   *  is a rename, so that a sync program moves it too instead of sending it all
   *  again. The folder it leaves goes when nothing is left in it. */
  async move(from: string, to: string, { sha256 }: Pick<FileVersion, 'sha256'>): Promise<boolean> {
    const [here, target] = [path.join(this.root, ...from.split('/')), await folderFor(this.root, to)]
    await this.markNotLore(to)
    if ((await lstatOrNull(target)) !== null) return false
    const list = `${MOVES}/${path.posix.basename(this.staging)}.txt`
    await this.markNotLore(list)
    forgetMoves()
    await fs.appendFile(await folderFor(this.root, list), moveLine(from, to), { flush: true })
    // A sync program may have put one there meanwhile, and a rename replaces it.
    if ((await lstatOrNull(target)) !== null) return false
    try {
      await fs.rename(here, target)
    } catch (err) {
      throwIfDiskFull(err)
      // Open in another program: it stays where it is until the next backup.
      return false
    }
    this.putAny = true
    this.named.add(to)
    await fs.appendFile(path.join(this.root, this.staging, 'placed.txt'), placedLine(to, sha256))
    await this.clearAway(path.posix.dirname(from))
    return true
  }

  /** Remove a folder this backup emptied, and those above it: only ones that hold
   *  nothing but the mark it made itself. */
  async clearAway(rel: string): Promise<void> {
    for (let dir = rel; dir !== '.'; dir = path.posix.dirname(dir)) {
      const here = path.join(this.root, ...dir.split('/'))
      try {
        if (!(await liesIn(this.root, here))) return
        const names = await fs.readdir(here)
        const mark = path.join(here, NOT_LORE)
        if (names.length === 1 && names[0] === NOT_LORE && (await fs.readFile(mark, 'utf8')) === NOT_LORE_TEXT) await fs.unlink(mark)
        else if (names.length) return
        await fs.rmdir(here)
      } catch {
        return
      }
    }
  }

  /** Move the version in the way to "Earlier versions/<date>/", under a name
   *  nothing has, and put the staged copy in its place. */
  async replace(rel: string, staged: string, version: Pick<FileVersion, 'sha256' | 'size'>, stamp: string): Promise<void> {
    if ((await lstatOrNull(staged))?.size !== version.size) throw new Error('the working copy is gone or was changed')
    for (let n = 1; ; n++) {
      const kept = `${EARLIER_VERSIONS}/${stamp}${n === 1 ? '' : ` (${n})`}/${rel}`
      await this.markNotLore(kept)
      if (await moveIfFree(path.join(this.root, ...rel.split('/')), await folderFor(this.root, kept))) {
        this.named.add(kept)
        break
      }
    }
    if (!(await this.putInPlace(rel, staged, version))) throw new Error('something took the name meanwhile')
  }

  /** Have the drive write down every name given here, and the folders above it. */
  async settle(): Promise<void> {
    const folders = new Set(['.'])
    for (const rel of this.named) {
      for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) folders.add(dir)
    }
    await settleFolders([...folders].map((dir) => path.join(this.root, ...dir.split('/'))))
  }

  /** Mark the folder the backup is about to write `rel` into. */
  async markNotLore(rel: string): Promise<void> {
    const [top, folder, inside] = rel.split('/')
    if (!inside || !(HOLD_NO_LORE.has(top) || this.arranged.has(rel))) return
    await fs
      .writeFile(await folderFor(this.root, `${top}/${folder}/${NOT_LORE}`), NOT_LORE_TEXT, { flag: 'wx' })
      .catch((err) => {
        if (errorCode(err) !== 'EEXIST') throw err
      })
  }

  /** Clear up. Without a finished backup the list of what was put in place stays. */
  async close(finished: boolean): Promise<void> {
    const mine = path.join(this.root, this.staging)
    const nothingToTell = finished || (!this.putAny && this.placed.size === 0)
    await fs.rm(nothingToTell ? mine : path.join(mine, 'files'), { recursive: true, force: true }).catch(() => undefined)
    await this.unlock()
    await fs.rmdir(path.join(this.root, UNFINISHED)).catch(() => undefined)
  }
}

const placedLine = (rel: string, sha256: string) => `${sha256} ${rel}\n`

async function readPlaced(file: string): Promise<Map<string, string>> {
  const text = await fs.readFile(file, 'utf8').catch(() => '')
  const out = new Map<string, string>()
  for (const line of text.split('\n')) {
    const [, sha256, rel] = /^([0-9a-f]{64}) (.+)$/.exec(line) ?? []
    if (sha256 && isSafeRelative(rel)) out.set(rel, sha256)
  }
  return out
}
