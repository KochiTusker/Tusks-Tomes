// The backup folder's own files: who the folder is (campaign-folder.json) and
// what each finished backup holds (Records/<app>/). The layout is the same one
// the live folder has, so a backup is a folder anyone can open and read.
//
// A record is written last. A backup without one never finished, and the last
// record stays the one to restore. Each lists every file with its checksum and
// where it lies, so a restore can prove what it brings back.

import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  CAMPAIGN_FOLDER_FILENAME,
  campaignFolderText,
  FOLDER_LAYOUT_VERSION,
  parseCampaignFolder,
  type CampaignFolderFile,
} from '../../../../shared/contracts/campaignFolder.js'
import { BackupStop, errorCode, folderFor, hashFile, isSafeRelative, lstatOrNull, moveIfFree, sameNameKey, writeStaged } from './files.js'

/** Of a record; the folder's own is FOLDER_LAYOUT_VERSION. Since 2 a file may
 *  have moved after a record named it (MOVES). */
export const RECORD_FORMAT = 2
export const EARLIER_VERSIONS = 'Earlier versions'
export const RECORDS = 'Records'
/** Work in progress; only ever this installation's own part is cleared. */
export const UNFINISHED = '.tusks-unfinished'

export interface RecordEntry {
  /** What the file is to the app, the same on every computer. */
  key: string
  /** Where it lies in the backup folder. */
  path: string
  sha256: string
  size: number
  modifiedMs: number
  /** No longer in the app when this backup was made; still kept here. */
  removed?: true
  /** Finished work that lies in the picked folder itself: this is the file, not
   *  a copy of it. */
  own?: true
  /** The app put this copy there itself. Only such a one is ever moved: any
   *  other may be the finished work of another installation. */
  placed?: true
}

export interface BackupRecord {
  format: number
  app: string
  appVersion: string
  installId: string
  folderId: string
  /** Counts up through the folder, so the newest is known whatever the clocks say. */
  sequence: number
  createdAt: string
  files: RecordEntry[]
  /** What could not be read or copied then. Of a file backed up earlier, `files`
   *  has that version. */
  notCopied?: string[]
  /** Checksum of `files`: a half-synced or edited record is not trusted. */
  filesSha256: string
}

const listChecksum = (files: RecordEntry[]) => createHash('sha256').update(JSON.stringify(files)).digest('hex')

function newerVersion(): BackupStop {
  return new BackupStop('newer-version', 'This backup was made by a newer version. Update this app first, then try again. Nothing was changed.')
}

/** The folder's identity; null when it has none. */
export async function readFolderIdentity(root: string): Promise<CampaignFolderFile | null> {
  let text: string
  try {
    text = await fs.readFile(path.join(root, CAMPAIGN_FOLDER_FILENAME), 'utf8')
  } catch (err) {
    if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return null
    throw err
  }
  const folder = parseCampaignFolder(text)
  if (folder === 'newer') throw newerVersion()
  if (folder === 'damaged') {
    throw new BackupStop('unreachable', `The file ${CAMPAIGN_FOLDER_FILENAME} in your folder is damaged, so nothing was written there. Put back a good copy of it, or pick another folder.`)
  }
  return folder
}

/** Name a folder that has no identity yet. If the other app got there first,
 *  theirs is the one. */
export async function createFolderIdentity(root: string, staging: string, want: Pick<CampaignFolderFile, 'name' | 'kind'>): Promise<CampaignFolderFile> {
  const identity: CampaignFolderFile = { id: randomUUID(), ...want, layoutVersion: FOLDER_LAYOUT_VERSION }
  const staged = path.join(root, ...staging.split('/'), CAMPAIGN_FOLDER_FILENAME)
  await writeStaged(staged, campaignFolderText(identity))
  await moveIfFree(staged, path.join(root, CAMPAIGN_FOLDER_FILENAME), { ourCopy: true })
  const now = await readFolderIdentity(root)
  if (!now) throw new BackupStop('unreachable', "The folder didn't keep what was written to it. Check the drive, then try again.")
  return now
}

/** A finished backup as its file name tells it, so that finding the newest of
 *  hundreds doesn't mean reading them all. */
export interface RecordName {
  /** Its path in the backup folder. */
  at: string
  sequence: number
  /** The first part of the installation's id. */
  computer: string
}

/** A version that names them another way raises FOLDER_LAYOUT_VERSION, so that
 *  this one doesn't take the folder for empty. */
const RECORD_NAME = /^(\d{6,}) \d{4}-\d\d-\d\d [\d-]+ ([0-9a-f]{8})\.json$/
export const shortId = (installId: string): string => installId.slice(0, 8)
const recordName = (made: Pick<BackupRecord, 'sequence' | 'createdAt' | 'installId'>): string =>
  `${String(made.sequence).padStart(6, '0')} ${fileStamp(made.createdAt)} ${shortId(made.installId)}.json`

/** Where a record comes in the folder, and whose it is. */
export function placeOfRecord(at: string): { sequence: number; computer: string } | null {
  const [, sequence, computer] = RECORD_NAME.exec(path.posix.basename(at)) ?? []
  return sequence ? { sequence: Number(sequence), computer } : null
}

const isEntry = (raw: unknown): raw is RecordEntry => {
  const e = raw as Partial<RecordEntry> | null
  return (
    !!e && isSafeRelative(e.key) && isSafeRelative(e.path) && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256) &&
    Number.isFinite(e.size) && Number.isFinite(e.modifiedMs)
  )
}

/** A finished record; null for one that is gone, damaged, half synced or another
 *  app's. A drive that doesn't answer is neither: that stops the work. */
export async function readRecord(root: string, at: string, app: string): Promise<BackupRecord | null> {
  if (!isSafeRelative(at) || !at.startsWith(`${RECORDS}/${app}/`)) return null
  let text: string
  try {
    text = await fs.readFile(path.join(root, ...at.split('/')), 'utf8')
  } catch (err) {
    if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return null
    throw new BackupStop('unreachable', "The list of files of an earlier backup can't be opened right now, so nothing was changed. Check that the folder is connected and has finished syncing, then try again.")
  }
  let raw: Partial<BackupRecord>
  try {
    raw = JSON.parse(text) as Partial<BackupRecord>
  } catch {
    return null
  }
  if (raw?.app !== app || typeof raw.format !== 'number') return null
  if (raw.format > RECORD_FORMAT) throw newerVersion()
  if (!Array.isArray(raw.files) || !raw.files.every(isEntry) || raw.filesSha256 !== listChecksum(raw.files)) return null
  if (raw.notCopied !== undefined && !(Array.isArray(raw.notCopied) && raw.notCopied.every((k) => typeof k === 'string'))) return null
  if (typeof raw.installId !== 'string' || typeof raw.createdAt !== 'string' || !Number.isFinite(raw.sequence)) return null
  return raw as BackupRecord
}

/** Every record of this app in the folder, newest first, by name only. */
export async function listRecords(root: string, app: string): Promise<RecordName[]> {
  let names: string[]
  try {
    names = await fs.readdir(path.join(root, RECORDS, app))
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return []
    throw err
  }
  const found: RecordName[] = []
  for (const name of names) {
    const [, sequence, computer] = RECORD_NAME.exec(name) ?? []
    if (sequence) found.push({ at: `${RECORDS}/${app}/${name}`, sequence: Number(sequence), computer })
  }
  // The rest of the name is the date.
  return found.sort((a, b) => b.sequence - a.sequence || b.at.localeCompare(a.at))
}

export interface FoundRecord extends RecordName {
  record: BackupRecord
}

/** The newest good record of each computer, newest first. Passes over damaged
 *  ones; one a newer version of the app wrote stops the work. */
export async function newestPerComputer(root: string, app: string): Promise<FoundRecord[]> {
  const newest = new Map<string, FoundRecord>()
  for (const name of await listRecords(root, app)) {
    if (newest.has(name.computer)) continue
    const record = await readRecord(root, name.at, app)
    if (record) newest.set(name.computer, { ...name, record })
  }
  return [...newest.values()]
}

export async function goodCopyIn(root: string, usual: string, entry: RecordEntry, signal?: AbortSignal): Promise<string | null> {
  const isIt = async (rel: string): Promise<string | null> => {
    const file = path.join(root, ...rel.split('/'))
    try {
      if ((await fs.stat(file)).size === entry.size && (await hashFile(file, signal)) === entry.sha256) {
        await folderFor(root, rel) // refuses one reached through a link out of the folder
        return file
      }
    } catch (err) {
      if (err instanceof BackupStop) throw err
      // Not there, or not readable: the next one may be.
    }
    return null
  }
  const there = await isIt(usual)
  if (there) return there
  const dates = (await fs.readdir(path.join(root, EARLIER_VERSIONS)).catch(() => [] as string[])).sort().reverse()
  // Another file may have its old place by now, so the moves count either way.
  const look = async () => {
    const since = await placesSince(root, usual)
    for (const rel of [...since, ...[usual, ...since].flatMap((place) => dates.map((date) => `${EARLIER_VERSIONS}/${date}/${place}`))]) {
      const found = await isIt(rel)
      if (found) return found
    }
    return null
  }
  const found = await look()
  if (found || !lastMoves || Date.now() - lastMoves.lookedAt > LOOK_AGAIN) return found
  // Another computer may have moved it since the lists were read.
  const read = lastMoves
  lastMoves = { ...read, lookedAt: 0 }
  await movesIn(root)
  return lastMoves?.next === read.next ? null : look()
}

/** Where the app's own copies went when their place in the folder changed, a line
 *  for each, written down before it moves. So a record made before that, or a
 *  move that was cut off, still leads to the file. */
export const MOVES = `${RECORDS}/moves`
export const moveLine = (from: string, to: string): string => `${JSON.stringify([from, to])}\n`

/** Where the other installations' own finished work lies in this folder. */
export async function othersOwn(root: string, app: string, installId: string): Promise<ReadonlySet<string>> {
  const others = (await newestPerComputer(root, app)).filter((f) => f.record.installId !== installId)
  return new Set(others.flatMap((f) => f.record.files.filter((e) => e.own).map((e) => sameNameKey(e.path))))
}

/** Every place a file that lay at `rel` has moved to since, the last one first. */
async function placesSince(root: string, rel: string): Promise<string[]> {
  const next = await movesIn(root)
  const places = new Set([rel])
  for (const at of places) for (const to of next.get(at) ?? []) places.add(to)
  places.delete(rel)
  return [...places].reverse()
}

/** The last lists read: a restore asks for them once per file. */
let lastMoves: { key: string; next: Map<string, Set<string>>; lookedAt: number } | null = null
/** How long they are taken to be as they were (ms). */
const LOOK_AGAIN = 5000

/** This app is about to add to them. */
export const forgetMoves = (): void => void (lastMoves = null)

/** Every move written down in the folder, by the place it was from. */
async function movesIn(root: string): Promise<Map<string, Set<string>>> {
  const dir = path.join(root, MOVES)
  if (lastMoves?.key.startsWith(JSON.stringify(dir)) && Date.now() - lastMoves.lookedAt < LOOK_AGAIN) return lastMoves.next
  let all = true
  const unread = () => {
    all = false
    return ''
  }
  const names = (await fs.readdir(dir).catch((err) => (errorCode(err) === 'ENOENT' || unread(), [] as string[]))).filter((name) => name.endsWith('.txt')).sort()
  // Lines are only ever added.
  const sizes = await Promise.all(names.map(async (name) => (await fs.stat(path.join(dir, name), { bigint: true }).then((s) => `${s.size} ${s.mtimeNs}`, unread))))
  const key = JSON.stringify(dir) + JSON.stringify([names, sizes])
  if (lastMoves?.key === key) {
    lastMoves.lookedAt = Date.now()
    return lastMoves.next
  }
  const next = new Map<string, Set<string>>()
  for (const name of names) {
    for (const line of (await fs.readFile(path.join(dir, name), 'utf8').catch(unread)).split('\n')) {
      let move: unknown
      try {
        move = JSON.parse(line)
      } catch {
        continue
      }
      if (!Array.isArray(move) || !isSafeRelative(move[0]) || !isSafeRelative(move[1])) continue
      next.set(move[0], (next.get(move[0]) ?? new Set()).add(move[1]))
    }
  }
  // One a sync program held is asked for again.
  lastMoves = all ? { key, next, lookedAt: Date.now() } : null
  return next
}

/** Write a finished backup's record and read it back. */
export async function writeRecord(
  root: string,
  staging: string,
  made: Omit<BackupRecord, 'format' | 'filesSha256'>,
): Promise<string> {
  const record: BackupRecord = { format: RECORD_FORMAT, ...made, filesSha256: listChecksum(made.files) }
  const name = recordName(made)
  const at = `${RECORDS}/${made.app}/${name}`
  const staged = path.join(root, ...staging.split('/'), name)
  await writeStaged(staged, JSON.stringify(record, null, 1) + '\n')
  if (!(await moveIfFree(staged, await folderFor(root, at), { ourCopy: true })) || !(await readRecord(root, at, made.app))) {
    throw new BackupStop('failed', "The backup's list of files could not be saved, so this backup doesn't count as finished. The one before it still does.")
  }
  return at
}

/** A date for a file name: sorts by time, and Windows accepts it. */
export const fileStamp = (iso: string): string => iso.slice(0, 23).replace('T', ' ').replace(/[:.]/g, '-')
