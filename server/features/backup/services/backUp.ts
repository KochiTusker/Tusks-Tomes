// One backup of one place. It only ever adds to the folder:
//
// - a file new to the folder is copied, checked and given its name;
// - a newer version of a file waits until every copy is good, then the old one
//   moves to "Earlier versions" and the new one takes its place;
// - a file someone else changed there (another computer, a sync program, the
//   person) is left as it is and ours is saved beside it;
// - a file no longer in the app stays, marked in the record as removed.
//
// The record is written last, and only once every file it names has been found in
// the folder again: the new ones are read to the end and compared, the others
// looked for by size. Stopping anywhere before that leaves the last
// finished backup complete: a version already moved aside is found again by its
// checksum. The next backup carries on with the files already copied.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { BackupConsent, BackupResult } from '../../../../shared/contracts/backup.js'
import { holdsAllOf, isAmong, requireNeeded, requireNotManyGone, requireReallyGone } from './compare.js'
import {
  BackupStop,
  errorCode,
  hashFile,
  isOneFile,
  liesIn,
  lstatOrNull,
  portablePath,
  readVersion,
  requireSpace,
  sameNameKey,
  throwIfDiskFull,
  throwIfStopped,
  untilSteady,
  withSuffix,
  type FileVersion,
} from './files.js'
import { FolderWriter } from './folderWriter.js'
import {
  createFolderIdentity,
  fileStamp,
  goodCopyIn,
  listRecords,
  newestPerComputer,
  othersOwn,
  readFolderIdentity,
  readRecord,
  RECORDS,
  shortId,
  writeRecord,
  type BackupRecord,
  type RecordEntry,
} from './record.js'
import { findFiles, ownWorkIn, requireApart, sourceOf, type BackupPlace, type SourceFile } from './sources.js'

export interface BackupAs {
  /** `tomes` or `vault`: each app writes only its own files. */
  app: string
  /** As people say it. */
  appName: string
  appVersion: string
  installId: string
}

/** What this installation remembers of a place between backups. */
export interface PlaceMemory {
  folderId: string
  /** Path of the last finished record, by this installation or the one it was
   *  restored from. */
  record: string | null
  /** Files a restore had to leave out. They were not deleted here, so they stay
   *  part of the newest backup until they are back. */
  owed?: string[]
  /** Files in no good copy anywhere that the person has been told about. */
  told?: string[]
}

export interface BackupRun {
  place: BackupPlace
  as: BackupAs
  memory: PlaceMemory | null
  consent?: BackupConsent
  /** Read and compare every file on both sides, instead of trusting sizes and
   *  dates. A copy found damaged is saved again. */
  thorough?: boolean
  /** Which folder it is, as soon as that is known: a first backup that stops part
   *  way must not take an empty stand-in for the folder the next time. */
  onFolder?: (memory: PlaceMemory) => Promise<void>
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

export interface BackupDone {
  result: BackupResult
  memory: PlaceMemory
  /** Finished, apart from these files. */
  problem?: BackupStop
}

/** Dates on some drives are only good to two seconds. */
const DATE_SLACK_MS = 2_000
/** So many files that can't be copied are not a virus scanner passing by. */
const PATIENCE = 3

export const unreachable = (): BackupStop =>
  new BackupStop('unreachable', "Your backup folder can't be reached. If it is on another drive or a synced folder, check that it is connected. Nothing was written there.")

/** Make sure this is the folder the backups are in, not the empty one Docker or
 *  Windows shows while a drive is missing. */
export async function requireSameFolder(root: string, memory: PlaceMemory): Promise<void> {
  const identity = await readFolderIdentity(root).catch((err) => {
    throw err instanceof BackupStop ? err : unreachable()
  })
  if (!identity) {
    throw new BackupStop('unmarked-folder', 'There is no sign of your backups in this folder. If you have just chosen it, say so. If not, its drive or synced folder may not be connected: connect it, restart the app, then try again. Nothing was written there.')
  }
  if (identity.id !== memory.folderId) {
    throw new BackupStop('other-folder', 'This is not the folder your backups went to before. Pick that one again, or say that this one is to be used from now on. Nothing was written here.')
  }
}

export async function backUp(run: BackupRun): Promise<BackupDone> {
  const { place, as, consent = {} } = run
  const { root } = place
  requireApart(place)

  // ---- Is it the right folder?
  if (!(await fs.stat(root).catch(() => null))?.isDirectory()) throw unreachable()
  const known = consent.newFolder ? null : run.memory
  const owed = run.memory?.owed
  // Of another folder it is news again.
  const told = known?.told
  if (known) await requireSameFolder(root, known)
  const identity = await readFolderIdentity(root)

  const writer = await FolderWriter.open(root, `${as.app}-${shortId(as.installId)}`)
  let finished = false
  try {
    // ---- What is there to back up, and is it what there should be?
    await requireNeeded(place)
    await extra('what is only copied out', place.prepare)
    const { files, unreadable } = await findFiles(place.sources)
    const last = known?.record ? await readRecord(root, known.record, as.app) : null
    const wasBackedUp = (key: string) => last?.files.some((e) => isAmong([key], e.key)) ?? false
    unreadable.push(...(place.away ?? []).filter((a) => !(a.maybeDeleted && wasBackedUp(a.key))).map((a) => a.key))
    const baseline = await chooseBaseline(run, known, files, unreadable)

    // ---- Copy.
    const folder = identity ?? (await createFolderIdentity(root, writer.staging, { name: place.name, kind: place.kind }))
    const memory: PlaceMemory = { folderId: folder.id, record: baseline?.at ?? null, ...(owed ? { owed } : {}), ...(told ? { told } : {}) }
    await run.onFolder?.(memory)
    const lay = new Map(baseline?.record.files.map((e) => [e.key, e.path]))
    const places = await extra('where files go', place.arrange && (() => place.arrange!(files, (key) => lay.get(key))))
    const done = await new Copying(run, memory, writer, baseline?.record ?? null, files, unreadable, places, await othersOwn(root, as.app, as.installId)).run()
    finished = true
    return done
  } finally {
    await writer.close(finished)
  }
}

/** What makes the folder easier to read never keeps work from being copied. */
async function extra<T>(what: string, work?: () => Promise<T>): Promise<T | null> {
  try {
    return (await work?.()) ?? null
  } catch (err) {
    throwIfDiskFull(err)
    console.error(`[backup] could not work out ${what}: ${(err as Error).message}`)
    return null
  }
}

/** The finished backup this one carries on from; null for a first one. Stops
 *  when carrying on would leave work out of the newest backup. */
async function chooseBaseline({ place, as, consent = {}, signal, memory: last }: BackupRun, memory: PlaceMemory | null, files: SourceFile[], unread: string[]): Promise<{ at: string; record: BackupRecord } | null> {
  const { root } = place
  const found = await newestPerComputer(root, as.app)
  const remembered = memory?.record ? await readRecord(root, memory.record, as.app) : null
  const mine = found.find((f) => f.record.installId === as.installId) ?? null
  let own = remembered ? { at: memory!.record!, record: remembered } : mine
  const here = new Set(files.map((f) => f.key))
  const owed = new Set(last?.owed)
  const isHere = (key: string) => here.has(key) || owed.has(key) || isAmong(unread, key)

  if (!consent.join && found.length && own?.record.installId !== as.installId) {
    // From here on this installation would write the newest backup in a folder
    // another one filled. Fine after bringing its newest backup back, or when
    // all of it is here (the app was installed again).
    const [newest] = found
    if (own?.at !== newest.at && !(await holdsAllOf(ownWorkIn(place.sources, newest.record.files), files, signal))) {
      throw otherBackup(as)
    }
    if (!own) return newest
  }
  if (!consent.join && own && mine && mine.at !== own.at) {
    // A backup under this installation's own name that it doesn't remember: it
    // was stopped before it could, or another computer has a copy of its
    // settings and is backing up as if it were this one.
    const byKey = new Map(files.map((f) => [f.key, f]))
    const before = new Map(own.record.files.map((e) => [e.key, e.sha256]))
    const isOurs = (e: RecordEntry) => {
      const file = byKey.get(e.key)
      return file ? before.get(e.key) === e.sha256 || (file.size === e.size && file.modifiedMs === e.modifiedMs) : isHere(e.key)
    }
    if (!ownWorkIn(place.sources, mine.record.files).every((e) => e.removed || isOurs(e))) throw otherBackup(as)
    if (mine.record.sequence > own.record.sequence) own = mine
  }
  if (own && !consent.manyGone) requireNotManyGone(own.record.files, isHere, place.sources)
  return own
}

const otherBackup = ({ appName }: BackupAs) =>
  new BackupStop('other-backup', `This folder already holds a newer backup with work that isn't in ${appName} here. Bring that back first, or say that both computers should share the folder. Nothing was changed.`)

/** Whether another computer backs up under this installation's name, because its
 *  settings folder was copied from here. To share a folder they need two names. */
export async function hasTwin(place: BackupPlace, as: BackupAs, memory: PlaceMemory): Promise<boolean> {
  const mine = (await newestPerComputer(place.root, as.app)).find((f) => f.record.installId === as.installId)
  return memory.record !== null && mine !== undefined && mine.at !== memory.record
}

interface Planned {
  file: SourceFile
  old: RecordEntry | undefined
  /** Where it goes in the backup folder. */
  at: string
  /** It already lies there: finished work in the picked folder itself. */
  inPlace: boolean
  /** Its checksum, when it hasn't changed since the last backup. */
  known: string | null
}

/** One backup under way: every file is copied or found to be there, then the
 *  replacements are made, then the record is written. */
class Copying {
  private readonly root: string
  private readonly before: Map<string, RecordEntry>
  private entries: RecordEntry[] = []
  private readonly waiting: Array<{ entry: RecordEntry; staged: string }> = []
  /** What this backup wrote itself, by its path in the folder. */
  private readonly written = new Set<string>()
  /** What it gave another place. */
  private readonly moved = new Set<string>()
  /** Finished work that lies in the picked folder itself, where it may be saved
   *  again at any time. */
  private readonly ownWork = new Map<RecordEntry, string>()
  /** Bytes copied or checked, and to be: each file is counted for both. */
  private seen = 0
  private total = 0
  private added = 0
  private replaced = 0
  private failed: string[] = []
  /** Paths files already have come first, so a new file never takes one. */
  private readonly taken: Set<string>

  constructor(
    private readonly job: BackupRun,
    private readonly memory: PlaceMemory,
    private readonly writer: FolderWriter,
    private readonly baseline: BackupRecord | null,
    private readonly files: SourceFile[],
    /** Files and folders that are there and would not open. */
    private readonly unread: string[],
    /** Null when it could not be worked out now: then nothing moves. */
    private readonly places: ReadonlyMap<string, string> | null,
    /** Paths where another installation's finished work lies. */
    private readonly others: ReadonlySet<string>,
  ) {
    this.root = job.place.root
    this.before = new Map((baseline?.files ?? []).map((e) => [e.key, e]))
    this.taken = new Set([...this.before.values()].map((e) => sameNameKey(e.path)))
  }

  private inRoot(rel: string): string {
    return path.join(this.root, ...rel.split('/'))
  }

  async run(): Promise<BackupDone> {
    const removed = await this.copyAll(this.files)
    // Saved while the rest was being copied: a session's list of tracks may name
    // them already.
    const planned = new Set(this.files.map((f) => f.key))
    const again = await findFiles(this.job.place.sources)
    this.unread.push(...again.unreadable.filter((key) => !isAmong(this.unread, key)))
    const late = again.files.filter((f) => !planned.has(f.key))
    if (late.length) removed.push(...(await this.copyAll(late)))

    const reallyGone = async () => {
      const { missing, notCopied } = this.sort()
      await requireReallyGone(this.job.place, this.files, [...removed, ...missing.filter((e) => !e.removed).map((e) => e.key)], notCopied)
    }
    await reallyGone()
    const now = new Date().toISOString()
    await this.replaceAll(fileStamp(now))
    const goneSince = await this.proveAll()
    removed.push(...goneSince)
    if (goneSince.length) await reallyGone()
    if (removed.length && !this.job.consent?.manyGone) {
      const { missing } = this.sort()
      const left = new Set(missing.map((e) => e.key))
      requireNotManyGone([...this.before.values()], (key) => !left.has(key), this.job.place.sources)
    }

    const { earlier, missing, owed, notCopied } = this.sort()
    const kept: RecordEntry[] = []
    for (const e of missing) kept.push((await this.isLostDocument(e)) ? e : { ...e, removed: true })
    // No good copy in the folder any more. Such a file stays listed, for the
    // folder or this computer's second copy may still give it back. Finished
    // work in the folder itself was no copy: where that went is known.
    const noCopy: string[] = []
    for (const e of [...earlier, ...kept]) {
      const found = sourceOf(this.job.place.sources, e.key)
      // A record from before `own` tells it by where the file lies.
      const own = e.own || (found !== null && path.resolve(found.source.live, found.rel) === this.inRoot(e.path)) || (found === null && e.removed)
      const wasTheFile = own && (e.removed || !missing.some((m) => m.key === e.key))
      if (!wasTheFile && !found?.source.comesAndGoes && !(await this.isKept(e))) noCopy.push(e.key)
    }
    const lost = noCopy.filter((key) => !isAmong(notCopied, key))
    // Owed, and not in the backup this one carries on from either.
    const inNone = owed.filter((key) => !this.before.has(key))

    const record = await this.record([...this.entries.map((e) => (this.isPlaced(e) ? { ...e, placed: true as const } : e)), ...earlier, ...kept], [...notCopied, ...inNone, ...lost].sort(), now)
    const told = [...inNone, ...lost]
    const isNew = (key: string) => !this.memory.told?.includes(key)
    const news = inNone.filter(isNew)
    const newlyLost = lost.filter(isNew)
    return {
      problem: [notCopied.length ? allBut(notCopied, this.job.place.away, noCopy.length - lost.length) : undefined, news.length ? stillOwed(news) : undefined, newlyLost.length ? nowhere(newlyLost) : undefined].reduce(both, undefined),
      memory: { folderId: this.memory.folderId, record, ...(owed.length ? { owed } : {}), ...(told.length ? { told } : {}) },
      result: {
        added: this.added,
        replaced: this.replaced,
        files: this.entries.length,
        bytes: this.entries.reduce((sum, e) => sum + e.size, 0),
        removedInApp: await this.stillThere(kept),
        finishedAt: now,
      },
    }
  }

  /** Whether the app put this copy where it is, now or in an earlier backup. */
  private isPlaced({ key, path: at, own }: RecordEntry): boolean {
    const old = this.before.get(key)
    return !own && (this.written.has(at) || this.moved.has(at) || this.writer.placed.has(at) || (old?.path === at && old.placed === true))
  }

  /** Of the backup before this one: what stays as it was, and what the app no
   *  longer has. That stays in the backup, and in its record. Names and settings
   *  are never deleted in the app, so one that is missing is still what a restore
   *  should bring back. */
  private sort() {
    const have = new Set(this.entries.map((e) => e.key))
    const notCopied = [...this.unread, ...this.failed].sort()
    const owed = (this.memory.owed ?? []).filter((key) => !have.has(key))
    const notDeleted = new Set(owed)
    // Of a file that couldn't be copied now, the version backed up before stays.
    const stays = (key: string) => notDeleted.has(key) || isAmong(notCopied, key)
    const gone = [...this.before.values()].filter((e) => !have.has(e.key))
    return { notCopied, owed, earlier: gone.filter((e) => stays(e.key)), missing: gone.filter((e) => !stays(e.key)) }
  }

  /** Names and settings are never deleted in the app; one in the picked folder
   *  itself goes when its whole folder is deleted. */
  private async isLostDocument({ key, path: at }: RecordEntry): Promise<boolean> {
    const source = this.job.place.sources.find((s) => s.kind === 'file' && s.key === key)
    if (!source) return false
    return path.resolve(source.live) !== this.inRoot(at) || (await lstatOrNull(path.dirname(source.live))) !== null
  }

  /** Whether the folder has this file of an earlier backup, moved aside or not. */
  private async isKept(entry: RecordEntry): Promise<boolean> {
    if (!this.job.thorough && (await lstatOrNull(this.inRoot(entry.path)).catch(() => null))?.size === entry.size) return true
    return (await goodCopyIn(this.root, entry.path, entry, this.job.signal)) !== null
  }

  /** How many of the files the app no longer has are still in the folder. Work
   *  that lies in the folder itself went from there too, and what the app
   *  removes by itself is not a file anyone deleted. */
  private async stillThere(kept: RecordEntry[]): Promise<number> {
    let count = 0
    for (const { key, path: at, removed } of kept) {
      if (removed && !sourceOf(this.job.place.sources, key)?.source.comesAndGoes && (await lstatOrNull(this.inRoot(at)))) count++
    }
    return count
  }

  private plan(files: SourceFile[]): Planned[] {
    const { taken } = this
    return files.map((file) => {
      const old = this.before.get(file.key)
      const inPlace = this.inRoot(file.at) === path.resolve(file.live)
      const at = inPlace ? file.at : this.job.place.arrange && !file.source.perComputer ? this.itsPlace(file, old, taken) : this.usualPath(file, old, taken)
      taken.add(sameNameKey(at))
      const same = !this.job.thorough && old && old.size === file.size && old.modifiedMs === file.modifiedMs
      return { file, old, at, inPlace, known: same ? old.sha256 : null }
    })
  }

  /** Its place in a folder laid out for a person: where it is already, unless it
   *  belongs in another folder by now. */
  private itsPlace(file: SourceFile, old: RecordEntry | undefined, taken: Set<string>): string {
    if (old && !this.places) return old.path
    const wanted = this.places?.get(file.key)
    const usual = portablePath(wanted ?? file.at)
    const isIn = (at: string) => sameNameKey(path.posix.dirname(at)) === sameNameKey(path.posix.dirname(usual))
    let at = old && isIn(old.path) ? old.path : usual
    for (let n = 2; at !== old?.path && taken.has(sameNameKey(at)); n++) at = withSuffix(usual, ` (${n})`)
    if (wanted) this.writer.arranged.add(at)
    return at
  }

  /** Whether the copy the app made itself is at its old place as it was left. */
  private async isAsLeft({ path: at, size, modifiedMs, sha256, own, placed }: RecordEntry): Promise<boolean> {
    if (own || !placed || this.others.has(sameNameKey(at))) return false
    const there = await lstatOrNull(this.inRoot(at)).catch(() => null)
    if (!there?.isFile() || there.size !== size || !(await liesIn(this.root, path.dirname(this.inRoot(at))))) return false
    return (!this.job.thorough && Math.abs(there.mtimeMs - modifiedMs) <= DATE_SLACK_MS) || (await hashFile(this.inRoot(at), this.job.signal)) === sha256
  }

  private usualPath(file: SourceFile, old: RecordEntry | undefined, taken: Set<string>): string {
    // Where the last backup put it, unless that is another computer's own
    // folder: a record taken over from there names its settings, not ours.
    const base = portablePath(file.source.at ?? file.source.key)
    const home = file.source.kind === 'folder' ? base : path.posix.dirname(base)
    if (old && (home === '.' || old.path.startsWith(`${home}/`))) return old.path
    let at = portablePath(file.at)
    for (let n = 2; taken.has(sameNameKey(at)); n++) at = withSuffix(portablePath(file.at), ` (${n})`)
    return at
  }

  /** Room for everything that may need copying. */
  private async bytesNeeded(plan: Planned[]): Promise<number> {
    let need = 0
    for (const { file, old, at, inPlace, known } of plan) {
      const mayBeThere = known || this.job.thorough || this.writer.placed.has(at)
      if (inPlace || (mayBeThere && (await lstatOrNull(this.inRoot(at)))?.size === file.size)) continue
      // It only moves.
      if (known && old && old.path !== at && (await this.isAsLeft(old))) continue
      need += file.size
    }
    return need
  }

  /** Answers the keys of files that were gone when their turn came. */
  private async copyAll(files: SourceFile[]): Promise<string[]> {
    const plan = this.plan(files)
    await requireSpace(this.root, await this.bytesNeeded(plan))
    const { signal } = this.job
    this.total += 2 * files.reduce((sum, f) => sum + f.size, 0)
    const removed: string[] = []
    for (const planned of plan) {
      throwIfStopped(signal)
      try {
        this.entries.push(await this.copyOne(planned))
      } catch (err) {
        if (err instanceof BackupStop) throw err
        throwIfDiskFull(err)
        await requireSameFolder(this.root, this.memory)
        if (errorCode(err) === 'ENOENT' && !(await lstatOrNull(planned.file.live))) removed.push(planned.file.key)
        else this.failed.push(planned.file.key)
        this.advance(planned.file.size)
      }
      this.advance(planned.file.size)
    }
    // A few files that won't be read don't keep the rest from being backed up. A
    // folder that takes no more files does.
    if (this.failed.length && (!this.entries.length || !(await this.writer.takesFiles()))) throw notAllRead(this.failed)
    return removed
  }

  private advance(bytes: number): void {
    // A file saved again meanwhile may have grown.
    this.seen = Math.min(this.seen + bytes, this.total)
    this.job.onProgress?.(Math.round(this.seen / 1024), Math.round(this.total / 1024))
  }

  private async copyOne({ file, old, at: usual, inPlace, known }: Planned): Promise<RecordEntry> {
    const { signal } = this.job
    const patient = this.failed.length < PATIENCE
    let at = inPlace ? usual : await this.writer.wayTo(usual)
    if (!inPlace && old && this.job.place.arrange && !file.source.perComputer && old.path !== at) {
      if (await isOneFile(this.inRoot(old.path), file.live)) at = old.path
      else if (!(await this.isAsLeft(old))) await this.writer.clearAway(path.posix.dirname(old.path))
      else if (await this.writer.move(old.path, at, old)) this.moved.add(at)
      else if (!(await lstatOrNull(this.inRoot(at)))) at = old.path
    }
    const entry = (version: FileVersion, rel = at): RecordEntry => ({ key: file.key, path: rel, sha256: version.sha256, size: version.size, modifiedMs: version.modifiedMs })
    const listed: FileVersion | null = known ? { sha256: known, size: file.size, modifiedMs: file.modifiedMs } : null
    const live = async () => listed ?? (await untilSteady(() => readVersion(file.live, signal), patient))
    if (inPlace) {
      const own: RecordEntry = { ...entry(await live()), own: true }
      this.ownWork.set(own, file.live)
      return own
    }

    const there = await lstatOrNull(this.inRoot(at))
    if (there) {
      const looksSame = there.isFile() && there.size === file.size && Math.abs(there.mtimeMs - file.modifiedMs) <= DATE_SLACK_MS
      // At any other place it may be a file of the person's, however alike.
      const wasHere = old?.path === at || this.moved.has(at)
      if (listed && looksSame && wasHere) return entry(listed)
      const here = await live()
      const thereHash = there.isFile() ? await hashFile(this.inRoot(at), signal) : null
      if (thereHash === here.sha256) return entry(here)
      const copy = await this.writer.stage(file.live, patient, signal)
      const ours = thereHash !== null && !this.others.has(sameNameKey(at)) && ((wasHere && thereHash === old?.sha256) || thereHash === this.writer.placed.get(at) || file.at.includes(this.job.as.installId))
      if (ours) {
        this.waiting.push({ entry: entry(copy), staged: copy.staged })
        return this.waiting[this.waiting.length - 1].entry
      }
      return entry(copy, await this.putBeside(file, at, copy))
    }
    const copy = await this.writer.stage(file.live, patient, signal)
    // Another computer may have saved the same name a moment ago.
    if (!(await this.writer.putInPlace(at, copy.staged, copy))) return entry(copy, await this.putBeside(file, at, copy))
    this.added++
    this.written.add(at)
    return entry(copy)
  }

  /** Someone else's version keeps the name; ours goes beside it. */
  private async putBeside(file: SourceFile, at: string, copy: FileVersion & { staged: string }): Promise<string> {
    const name = path.posix.basename(portablePath(this.places?.get(file.key) ?? file.at))
    const beside = path.posix.join(path.posix.dirname(at), name)
    const from = `from ${shortId(this.job.as.installId)}`
    for (let n = 1; ; n++) {
      const rel = withSuffix(beside, n === 1 ? ` (${from})` : ` (${from}, ${n})`)
      const there = await lstatOrNull(this.inRoot(rel))
      if (there?.isFile() && (await hashFile(this.inRoot(rel), this.job.signal)) === copy.sha256) return rel
      if (!there && (await this.writer.putInPlace(rel, copy.staged, copy))) {
        this.added++
        this.written.add(rel)
        return rel
      }
    }
  }

  /** Everything is copied and good: newer versions take their places. */
  private async replaceAll(stamp: string): Promise<void> {
    for (const { entry, staged } of this.waiting) {
      throwIfStopped(this.job.signal)
      try {
        await this.writer.replace(entry.path, staged, entry, stamp)
        this.written.add(entry.path)
        this.replaced++
      } catch (err) {
        if (err instanceof BackupStop) throw err
        throwIfDiskFull(err)
        await requireSameFolder(this.root, this.memory)
        // The version from before stays, wherever it lies by now.
        this.entries = this.entries.filter((e) => e !== entry)
        this.failed.push(entry.key)
        if (!this.entries.length || !(await this.writer.takesFiles())) throw notAllRead([entry.key])
      }
    }
  }

  /** The last look before this counts as finished. Whatever a drive or a sync
   *  program did since a file was copied, it only counts as backed up when it is
   *  there. What was there before is checked by its size, or a folder kept online
   *  would be downloaded for every backup. Answers the keys of finished work that
   *  has gone from the picked folder itself. */
  private async proveAll(): Promise<string[]> {
    const wrong: string[] = []
    const gone: string[] = []
    const good: RecordEntry[] = []
    try {
      await this.writer.settle()
      for (const entry of this.entries) {
        throwIfStopped(this.job.signal)
        const live = this.ownWork.get(entry)
        const found = live ? await this.ownNow(entry, live) : (await this.isWhole(entry, wrong.length < PATIENCE)) ? entry : 'wrong'
        if (found === 'gone') gone.push(entry.key)
        else if (found === 'closed') this.failed.push(entry.key)
        else if (found === 'wrong') wrong.push(entry.key)
        else good.push(found)
        this.advance(entry.size)
      }
    } catch (err) {
      if (err instanceof BackupStop) throw err
      throwIfDiskFull(err)
      await requireSameFolder(this.root, this.memory)
      throw notKept(wrong)
    }
    if (wrong.length) {
      await requireSameFolder(this.root, this.memory)
      if (!good.length || !(await this.writer.takesFiles())) throw notKept(wrong)
      // One that won't stay doesn't keep the rest from being backed up.
      this.failed.push(...wrong)
    }
    this.entries = good
    return gone
  }

  /** Finished work in the picked folder itself as it is now: the person may have
   *  saved, moved or deleted it since. */
  private async ownNow(entry: RecordEntry, live: string): Promise<RecordEntry | 'gone' | 'closed'> {
    try {
      const { size, mtimeMs } = await fs.stat(live)
      if (size === entry.size && Math.floor(mtimeMs) === entry.modifiedMs) return entry
      return { ...entry, ...(await untilSteady(() => readVersion(live, this.job.signal), this.failed.length < PATIENCE)) }
    } catch (err) {
      if (err instanceof BackupStop) throw err
      return errorCode(err) === 'ENOENT' && !(await lstatOrNull(live)) ? 'gone' : 'closed'
    }
  }

  /** Whether a copy is in the folder; one made now is read to its end. */
  private async isWhole(entry: RecordEntry, patient: boolean): Promise<boolean> {
    const file = this.inRoot(entry.path)
    try {
      return await untilSteady(async () => {
        const there = await lstatOrNull(file)
        if (!there?.isFile() || there.size !== entry.size) return false
        return !this.written.has(entry.path) || (await hashFile(file, this.job.signal)) === entry.sha256
      }, patient)
    } catch (err) {
      if (err instanceof BackupStop) throw err
      return false
    }
  }

  /** The record of this backup: a new one, unless nothing changed. */
  private async record(all: RecordEntry[], notCopied: string[], createdAt: string): Promise<string> {
    const { app, appVersion, installId } = this.job.as
    all.sort((a, b) => (a.key < b.key ? -1 : 1))
    const { baseline, memory } = this
    if (memory.record && baseline?.installId === installId && baseline.appVersion === appVersion && sameList(baseline.files, all) && isDeepStrictEqual(baseline.notCopied ?? [], notCopied)) return memory.record
    await requireSameFolder(this.root, memory)
    const sequence = ((await listRecords(this.root, app))[0]?.sequence ?? 0) + 1
    // First, so that nothing can go wrong once the record is there.
    await this.writer.markNotLore(`${RECORDS}/${app}/x`)
    const at = await writeRecord(this.root, this.writer.staging, { app, appVersion, installId, folderId: memory.folderId, sequence, createdAt, files: all, ...(notCopied.length ? { notCopied } : {}) })
    // Still the folder all of it was copied to?
    await requireSameFolder(this.root, memory)
    return at
  }
}

/** Whether the app has work the last finished backup lacks, by sizes and dates
 *  only: `busy` while files are still being written, `ready` once all of it has
 *  been left alone for `quietMs`. */
export async function unsavedWork(place: BackupPlace, app: string, memory: PlaceMemory, quietMs: number): Promise<'none' | 'busy' | 'ready'> {
  const record = memory.record ? await readRecord(place.root, memory.record, app) : null
  if (!record) return 'ready'
  const before = new Map(record.files.map((e) => [e.key, e]))
  // A folder of notes can be large, and is read through only for a backup.
  const { files, unreadable } = await findFiles(place.sources.filter((s) => !s.outOnly))
  const changed = files.filter((f) => {
    const old = before.get(f.key)
    return !f.source.perComputer && (!old || old.size !== f.size || old.modifiedMs !== f.modifiedMs)
  })
  if (!changed.length) return unreadable.every((key) => isAmong(record.notCopied ?? [], key)) ? 'none' : 'ready'
  // A date in the future counts as left alone, or it would never be.
  const recent = (f: SourceFile) => Math.abs(Date.now() - f.modifiedMs) < quietMs
  return changed.some(recent) ? 'busy' : 'ready'
}

function notAllRead(files: string[]): BackupStop {
  const n = files.length
  return new BackupStop('incomplete', `${n === 1 ? 'One file' : `${n} files`} could not be copied, so this backup is not finished. The last finished one is still good. Close any program using ${n === 1 ? 'it' : 'them'}, then try again.`, files)
}

function notKept(files: string[]): BackupStop {
  const n = files.length
  const what = n === 0 ? 'Files' : n === 1 ? 'One file' : `${n} files`
  return new BackupStop('incomplete', `${what} could not be found whole in your backup folder after being copied, so this backup is not finished. The last finished one is still good. Check the drive or synced folder, then try again.`, files)
}

function nowhere(files: string[]): BackupStop {
  const one = files.length === 1
  return new BackupStop('incomplete', `${one ? 'One file is' : `${files.length} files are`} no longer in the app, and your backup folder has no good copy of ${one ? 'it' : 'them'} any more. Everything else is backed up. Bring something back may still have ${one ? 'it' : 'them'}; if not, look in an older copy of the folder, or in the deleted files of the app that syncs it.`, files)
}

function stillOwed(files: string[]): BackupStop {
  const one = files.length === 1
  return new BackupStop('incomplete', `${one ? 'One file' : `${files.length} files`} that could not be brought back earlier ${one ? 'is' : 'are'} not in this backup. Everything here is backed up. Keep the older backup folder: ${one ? 'it' : 'they'} may still be in there.`, files)
}

export const both = (a: BackupStop | undefined, b: BackupStop | undefined): BackupStop | undefined =>
  a && b ? new BackupStop(a.code, `${a.message} ${b.message}`, [...(a.files ?? []), ...(b.files ?? [])]) : (a ?? b)

function allBut(files: string[], notFound: BackupPlace['away'] = [], withoutCopy = 0): BackupStop {
  const kept = (sentence: string) => (withoutCopy ? `Your backup folder has no good copy of ${withoutCopy === 1 ? 'one file' : `${withoutCopy} files`} from there any more, so keep the original safe.` : sentence)
  const away = notFound.filter((a) => files.includes(a.key))
  if (away.length && files.every((key) => isAmong(away.map((a) => a.key), key))) {
    return new BackupStop('incomplete', `${away.map((a) => a.why).join(' ')} Everything else is backed up. ${kept('Earlier copies are kept.')}`, files)
  }
  const one = files.length === 1
  return new BackupStop('incomplete', `${one ? 'One file or folder' : `${files.length} files or folders`} could not be copied. Everything else is backed up. ${kept(`An earlier copy of ${one ? 'it' : 'them'} is kept if there was one.`)} Close any program using ${one ? 'it' : 'them'}, or check that ${one ? 'it opens' : 'they open'}.`, files)
}

function sameList(a: RecordEntry[], b: RecordEntry[]): boolean {
  const line = (e: RecordEntry) => `${e.key}\n${e.path}\n${e.sha256}\n${e.modifiedMs}\n${e.removed ?? false}\n${e.own ?? false}\n${e.placed ?? false}`
  return a.length === b.length && a.every((e, i) => line(e) === line(b[i]))
}
