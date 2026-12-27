// Bringing a backup back. It only adds:
//
// - a file this computer lacks is copied in, checked against the record;
// - a file that is the same is left alone;
// - a file that differs stays, and the backup's version is saved beside it. Saved
//   documents (names, voices, settings) are merged by their own rule instead,
//   and the one that was here is kept in the app's earlier versions first. The
//   preview names each document it would add to, and each where this computer's
//   version stays;
// - a saved chronicle that was moved, added to or edited here since stays the
//   only one. Older words are in the backup, and come beside it when asked for.
//
// What the record names but the folder no longer has under that name is looked
// for among the earlier versions by its checksum. Stopping part way is safe:
// the next restore finds what is already back and carries on.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { BackupPoint, RestorePreview, RestoreResult } from '../../../../shared/contracts/backup.js'
import type { BackupAs, PlaceMemory } from './backUp.js'
import { requireNeeded } from './compare.js'
import {
  BackupStop,
  copyToStaging,
  folderFor,
  hashFile,
  lstatOrNull,
  moveIfFree,
  portablePath,
  requireSpace,
  throwIfDiskFull,
  throwIfStopped,
  withSuffix,
  writeStaged,
} from './files.js'
import { fileStamp, goodCopyIn, listRecords, placeOfRecord, readFolderIdentity, readRecord, shortId, type BackupRecord, type RecordEntry } from './record.js'
import { isLeftOut, ownWorkIn, sourceOf, type BackupPlace, type BackupSource, type MergeDocument, type MergedDocument } from './sources.js'

export interface RestoreRun {
  place: BackupPlace
  as: BackupAs
  record: string
  /** Also bring back what was removed in the app before the backup. */
  includeRemoved?: boolean
  /** Also bring back what is left out as older: beside this computer's version,
   *  or a run whose chronicle was written since. */
  includeOlder?: boolean
  /** This computer's last backup in the place. */
  lastRecord?: string | null
  /** Other copies of the same files to try when the backup's own is not good. */
  spareRoots?: string[]
  /** Where this computer keeps what a restore replaces. */
  earlierDir: string
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

/** Every finished backup in the place, newest first. */
export async function listPoints(place: BackupPlace, as: BackupAs): Promise<BackupPoint[]> {
  // A folder that is newer than this version says so rather than "no backups".
  await readFolderIdentity(place.root)
  const points: BackupPoint[] = []
  const seen = new Set<string>()
  let stopped: BackupStop | null = null
  // One at a time: hundreds of records are too much to hold at once.
  for (const { at, computer } of await listRecords(place.root, as.app)) {
    try {
      const record = await readRecord(place.root, at, as.app)
      if (!record) continue
      points.push({ ...pointOf(place, as, at, record), newestOfItsComputer: !seen.has(computer) })
      seen.add(computer)
    } catch (err) {
      if (!(err instanceof BackupStop)) throw err
      stopped = err
    }
  }
  // One that is a newer version's or won't open hides none of the others.
  if (stopped && !points.length) throw stopped
  return points
}

function pointOf(place: BackupPlace, as: BackupAs, at: string, record: BackupRecord): Omit<BackupPoint, 'newestOfItsComputer'> {
  const current = record.files.filter((e) => !e.removed)
  return {
    place: place.id,
    record: at,
    createdAt: record.createdAt,
    appVersion: record.appVersion,
    computer: shortId(record.installId),
    thisComputer: record.installId === as.installId,
    files: current.length,
    bytes: current.reduce((sum, e) => sum + e.size, 0),
  }
}

interface Planned {
  entry: RecordEntry
  source: BackupSource
  rel: string
  live: string
  /** `changed`: the file itself, in the folder the app works in, with no copy
   *  of the backed-up version left anywhere. `joined` and `ours` are documents:
   *  the backup adds to this computer's, or has nothing to add. `older`: this
   *  computer's was made from the backup's, which stays in the backup.
   *  `written`: a run that isn't here, and its chronicle is. */
  state: 'new' | 'same' | 'different' | 'changed' | 'joined' | 'ours' | 'older' | 'written'
  /** The document as it will be, and whether some of this computer's stays
   *  where the backup has another version. */
  merged?: MergedDocument
  merge?: MergeDocument
  /** It is here and would not open, so it can't be compared: it stays. */
  closed?: boolean
  /** Damaged here, and of the kind that then stays. */
  damagedHere?: boolean
}

const isToDo = ({ state }: Planned): boolean => state === 'new' || state === 'different' || state === 'joined'

interface Plan {
  record: BackupRecord
  items: Planned[]
  removedInApp: number
  /** Files whose folder isn't in use here. */
  noPlace: string[]
  token: string
}

/** Compare the record with what is here. The token changes with either. */
async function planRestore(run: RestoreRun): Promise<Plan> {
  const { place, as, signal } = run
  // Files brought back into the place of a drive that is away would hide that it is.
  await requireNeeded(place)
  const record = await readRecord(place.root, run.record, as.app)
  if (!record) throw new BackupStop('no-backup', "That backup can't be read. Choose another one from the list.")
  const own = ownWorkIn(place.sources, record.files)
  const wanted = own.filter((e) => run.includeRemoved || !e.removed)
  const items: Planned[] = []
  const seen = createHash('sha256').update(`${run.record}\n${record.filesSha256}\n${run.includeRemoved ?? false}\n${run.includeOlder ?? false}\n`)
  const noPlace: string[] = []
  const fromHere = isFromHere(run, record)
  for (const entry of wanted) {
    throwIfStopped(signal)
    const found = sourceOf(place.sources, entry.key)
    if (!found) {
      noPlace.push(entry.key)
      seen.update(`${entry.key}\nno place\n`)
      continue
    }
    // Anyone can edit a file in a folder, so a record is held to the same rules
    // as a backup: what is never put in one never comes out of one.
    if (isLeftOut(found.source, found.rel)) continue
    const item = await compare(run, entry, found, fromHere)
    items.push(item)
    // A run is saved every few seconds, so what counts is what would be done.
    seen.update(`${entry.key}\n${item.state}\n${found.source.comesAndGoes ? '' : item.hash}\n`)
  }
  return { record, items, noPlace, removedInApp: own.filter((e) => e.removed).length, token: seen.digest('hex') }
}

/** Whether this computer had every version in the record itself. One with a copy
 *  of its settings folder goes by the same id, so the id alone doesn't say. */
function isFromHere({ as, record: at, lastRecord }: RestoreRun, { installId }: BackupRecord): boolean {
  const [wanted, last] = [placeOfRecord(at), lastRecord ? placeOfRecord(lastRecord) : null]
  return installId === as.installId && wanted !== null && last !== null && last.computer === wanted.computer && wanted.sequence <= last.sequence
}

async function compare(run: RestoreRun, entry: RecordEntry, { source, rel }: { source: BackupSource; rel: string }, fromHere: boolean): Promise<Planned & { hash: string | null }> {
  const live = rel ? path.join(source.live, ...rel.split('/')) : source.live
  const merge = source.merge ?? source.mergeFile?.(rel)
  const item = { entry, source, rel, live, merge }
  const here = await lstatOrNull(live)
  let hash: string | null = null
  let mine: unknown = null
  try {
    if (here?.isFile()) hash = await hashFile(live, run.signal)
    if (here && (merge || source.isFurther)) mine = await readDocument(live)
  } catch (err) {
    if (err instanceof BackupStop) throw err
    return { ...item, state: 'different', closed: true, hash }
  }
  if (here && source.staysIfDamaged && !isDocument(mine)) return { ...item, state: 'ours', damagedHere: true, hash }
  if (hash === entry.sha256) return { ...item, state: 'same', hash }
  const good = here || merge || source.isOver || source.elsewhere ? await findGoodCopy(run, entry) : null
  if (here && good && (await source.isFurther?.(mine, await readDocument(good)))) return { ...item, state: 'same', hash }
  if (!here && good && !run.includeOlder && (await source.isOver?.(await readDocument(good)))) return { ...item, state: 'written', hash: 'none' }
  const elsewhere = !here && good ? await source.elsewhere?.(rel, await readDocument(good)) : null
  if (elsewhere) return { ...item, state: elsewhere, hash: 'none' }
  // A file brought back keeps its date, so one with an earlier date is not what
  // became of the backup's.
  const madeFromIt = fromHere && here !== null && Math.floor(here.mtimeMs) >= entry.modifiedMs
  if (madeFromIt && good && (await source.hasNewer?.(mine))) return { ...item, state: run.includeOlder ? 'different' : 'older', hash }
  const backup = merge && good ? await readDocument(good) : null
  // One that was damaged when it was backed up is a file like any other.
  const merged = backup === null ? undefined : merge!(mine, backup)
  if (!here) return { ...item, state: 'new', merged, hash: 'none' }
  if (merged) return { ...item, state: merged.document === null ? 'ours' : 'joined', merged, hash }
  const isTheFile = path.join(run.place.root, ...entry.path.split('/')) === path.resolve(live)
  return { ...item, state: isTheFile && !good ? 'changed' : 'different', hash }
}

/** A saved document; null when it is damaged. */
async function readDocument(file: string): Promise<unknown> {
  const text = await fs.readFile(file, 'utf8')
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

const isDocument = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Where a good copy of the entry lies: its own path, else an earlier version. */
async function findGoodCopy(run: RestoreRun, entry: RecordEntry): Promise<string | null> {
  const good = await goodCopyIn(run.place.root, entry.path, entry, run.signal)
  if (good) return good
  for (const root of run.spareRoots ?? []) {
    // A spare copy lies under its key.
    const spare = await goodCopyIn(root, portablePath(entry.key), entry, run.signal)
    if (spare) return spare
  }
  return null
}

/** What a restore would do, with every file of the backup read and checked. */
export async function previewRestore(run: RestoreRun): Promise<RestorePreview> {
  const plan = await planRestore(run)
  const damaged: string[] = []
  let done = 0
  for (const item of plan.items) {
    if (isToDo(item) && !(await findGoodCopy(run, item.entry))) damaged.push(item.entry.key)
    run.onProgress?.(++done, plan.items.length)
  }
  const count = (state: Planned['state']) => plan.items.filter((i) => i.state === state).length
  return {
    point: pointOf(run.place, run.as, run.record, plan.record),
    token: plan.token,
    // What the backup adds to is brought back too, and the result counts it.
    new: count('new') + count('joined'),
    same: count('same'),
    different: count('different'),
    changedSince: count('changed'),
    joined: namesOf(plan.items.filter((i) => i.state === 'joined')),
    keptOurs: keptOurs(plan),
    removedInApp: plan.removedInApp,
    includeRemoved: run.includeRemoved ?? false,
    older: count('older'),
    written: count('written'),
    includeOlder: run.includeOlder ?? false,
    noPlace: plan.noPlace.length,
    closedHere: plan.items.filter((i) => i.closed).map((i) => i.entry.key),
    damagedHere: damagedHere(plan),
    notInBackup: plan.record.notCopied ?? [],
    damaged,
    bytesToCopy: plan.items.filter(isToDo).reduce((sum, i) => sum + i.entry.size, 0),
    newerApp: isNewer(plan.record.appVersion, run.as.appVersion),
  }
}

const namesOf = (items: Planned[]): string[] => [...new Set(items.map((i) => i.source.name))]
const keptOurs = (plan: Plan): string[] => namesOf(plan.items.filter((i) => i.merged?.keptOurs))
const damagedHere = (plan: Plan): string[] => namesOf(plan.items.filter((i) => i.damagedHere))

/** Restore what the preview showed. A file that can't be brought back is named in
 *  the result and doesn't keep the others out. `acceptMissing`: go on although
 *  some belong in a folder not in use here. */
export async function restore(run: RestoreRun & { token: string; acceptMissing?: boolean }): Promise<RestoreResult> {
  const { signal } = run
  const plan = await planRestore(run)
  if (plan.token !== run.token) {
    throw new BackupStop('preview-changed', 'Something changed since you looked at this backup. Look again, then bring it back. Nothing was changed.')
  }
  if (plan.noPlace.length && !run.acceptMissing) {
    throw new BackupStop('no-folder', `${plan.noPlace.length === 1 ? 'One file' : `${plan.noPlace.length} files`} in this backup belong in a folder that isn't in use here. Pick the folder finished work is saved to, then look at this backup again. For a campaign kept in a folder elsewhere, bring back the rest first, then choose a folder for it in the list of campaigns. Nothing was changed.`)
  }
  const todo = plan.items.filter(isToDo)
  await requireRoom(todo)

  const stamp = fileStamp(new Date().toISOString())
  const failed: string[] = []
  const stillDifferent: string[] = []
  let added = 0
  let keptBoth = 0
  let done = 0
  const notBack = async (item: Planned) => {
    failed.push(item.entry.key)
    // Also one the app saved since the plan was made.
    if (item.state !== 'new' || (await lstatOrNull(item.live).catch(() => true))) stillDifferent.push(item.entry.key)
  }
  for (const item of todo) {
    throwIfStopped(signal)
    try {
      const good = await findGoodCopy(run, item.entry)
      if (!good) await notBack(item)
      else if (item.merged) {
        await bringBackDocument(item, good, run, stamp)
        added++
      } else if (item.state === 'new' && (await copyIn(good, item.live, item, signal))) added++
      else {
        await saveBeside(item, good, plan.record.createdAt.slice(0, 10), signal)
        keptBoth++
      }
    } catch (err) {
      if (err instanceof BackupStop) throw err
      throwIfDiskFull(err)
      console.error(`[backup] could not bring back one file: ${(err as Error).message}`)
      await notBack(item)
    }
    run.onProgress?.(++done, todo.length)
  }
  return { added, same: plan.items.filter((i) => i.state === 'same').length, older: plan.items.filter((i) => i.state === 'older').length, written: plan.items.filter((i) => i.state === 'written').length, keptBoth, keptOurs: keptOurs(plan), damagedHere: damagedHere(plan), notBack: [...plan.noPlace, ...failed], stillDifferent, finishedAt: new Date().toISOString() }
}

/** What the next backup here carries on from, after bringing one back. When that
 *  can't be told for sure, it stays as it was, and the backup asks. */
export async function carryOnFrom(run: RestoreRun, known: PlaceMemory | null, result: RestoreResult): Promise<PlaceMemory | null> {
  const { place, as, record } = run
  const identity = await readFolderIdentity(place.root)
  const restored = await readRecord(place.root, record, as.app)
  if (!identity || !restored) return known
  // What was left out was not deleted here. It is remembered in any folder.
  const owed = [...new Set([...(known?.owed ?? []), ...result.notBack])]
  const carry = (from: string | null): PlaceMemory => ({ folderId: identity.id, record: from, ...(owed.length ? { owed } : {}) })

  const last = known?.folderId === identity.id && known.record && (await readRecord(place.root, known.record, as.app)) ? known.record : null
  // The backup's version of a file is still only in the backup: carrying on from
  // it would put this computer's in its place.
  if (result.stillDifferent.length) return last ? carry(last) : known
  if (!last) return carry(record)
  const [was, now] = [placeOfRecord(last), placeOfRecord(record)]
  const mine = shortId(as.installId)
  const later = was !== null && now !== null && now.sequence > was.sequence && (was.computer !== mine || now.computer === mine)
  // A file owed from the one before would be in no record at all.
  const has = new Set(restored.files.map((e) => e.key))
  const keepsOwed = (known?.owed ?? []).every((key) => has.has(key))
  return carry(later && keepsOwed ? record : last)
}

/** Room on each drive the files go to. */
async function requireRoom(todo: Planned[]): Promise<void> {
  const need = new Map<number, { dir: string; bytes: number }>()
  for (const { source, entry } of todo) {
    let dir = source.kind === 'folder' ? source.live : path.dirname(source.live)
    let stat = await lstatOrNull(dir)
    while (!stat && path.dirname(dir) !== dir) stat = await lstatOrNull((dir = path.dirname(dir)))
    if (!stat) continue
    const on = need.get(stat.dev) ?? { dir, bytes: 0 }
    on.bytes += entry.size
    need.set(stat.dev, on)
  }
  for (const { dir, bytes } of need.values()) await requireSpace(dir, bytes)
}

/** The unfinished copy sits beside its target, so taking the name is one step.
 *  A leftover of a restore that was cut off is ours to clear. Its name is short,
 *  because the target's may be as long as the disk allows. */
const unfinished = (target: string) =>
  path.join(path.dirname(target), `${createHash('sha256').update(path.basename(target)).digest('hex').slice(0, 16)}.restoring`)

/** Copy a checked file to `target`; false when something has that name. */
async function copyIn(from: string, target: string, { entry, source }: Planned, signal?: AbortSignal): Promise<boolean> {
  await fs.mkdir(source.kind === 'folder' ? source.live : path.dirname(source.live), { recursive: true })
  if (source.kind === 'folder') await folderFor(source.live, path.relative(source.live, target).split(path.sep).join('/'))
  const staged = unfinished(target)
  await fs.rm(staged, { force: true })
  try {
    const copy = await copyToStaging(from, staged, signal)
    if (copy.sha256 !== entry.sha256) throw new Error('the backup changed while it was read')
    return await moveIfFree(staged, target, { ourCopy: true })
  } finally {
    await fs.rm(staged, { force: true }).catch(() => undefined)
  }
}

/** Both versions stay: the backup's gets a name with its date. */
async function saveBeside(item: Planned, good: string, date: string, signal?: AbortSignal): Promise<void> {
  const { source, rel, entry } = item
  const second = source.asSecondVersion?.(rel, await readIfText(good, source), entry.sha256)
  if (second) {
    const target = path.join(source.live, ...second.rel.split('/'))
    if (await lstatOrNull(target)) return // brought back by an earlier try
    await fs.rm(unfinished(target), { force: true })
    await writeStaged(unfinished(target), second.text)
    await moveIfFree(unfinished(target), target, { ourCopy: true })
    await fs.rm(unfinished(target), { force: true })
    return
  }
  for (let n = 1; ; n++) {
    const target = path.join(path.dirname(item.live), withSuffix(path.basename(item.live), ` (from backup ${date}${n === 1 ? '' : `, ${n}`})`))
    const there = await lstatOrNull(target)
    if (there?.isFile() && there.size === entry.size && (await hashFile(target, signal)) === entry.sha256) return
    if (!there && (await copyIn(good, target, item, signal))) return
  }
}

const readIfText = async (file: string, source: BackupSource) => (source.asSecondVersion ? await fs.readFile(file, 'utf8') : '')

/** A saved document, as the plan merged it. The version that was here is kept
 *  first. */
async function bringBackDocument({ merge, live, entry, state, merged }: Planned, good: string, run: RestoreRun, stamp: string): Promise<void> {
  const text = await fs.readFile(good, 'utf8')
  const backup: unknown = JSON.parse(text)
  const { document } = merged!
  // The same bytes when nothing had to be joined.
  const next = isDeepStrictEqual(document, backup) ? text : JSON.stringify(document, null, 2)
  const staged = unfinished(live)
  await fs.rm(staged, { force: true })
  await writeStaged(staged, next)
  if (state === 'new') {
    const added = await moveIfFree(staged, live, { ourCopy: true })
    await fs.rm(staged, { force: true })
    if (!added) throw new Error('the document was saved while it was being brought back')
    return
  }
  const kept = path.join(run.earlierDir, stamp, ...entry.key.split('/'))
  await fs.mkdir(path.dirname(kept), { recursive: true })
  await fs.copyFile(live, kept, fs.constants.COPYFILE_EXCL)
  // Saved since the merge was worked out? Then that save stays.
  if (!isDeepStrictEqual(merge!(await readDocument(live), backup).document, document)) {
    await fs.rm(staged, { force: true })
    throw new Error('the document was saved while it was being merged')
  }
  await fs.rename(staged, live)
}

function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[.-]/).slice(0, 3).map((n) => Number(n) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}
