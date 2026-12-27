// What a backup is made of, and finding it on disk. An app names its own list
// (places.ts); a campaign with a folder of its own is one more place with its
// own list, and the backup format stays the same.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { CAMPAIGN_FOLDER_FILENAME } from '../../../../shared/contracts/campaignFolder.js'
import { BackupStop, errorCode, isInside, isSafeRelative, lstatOrNull } from './files.js'
import { NOT_LORE } from './folderWriter.js'
import { UNFINISHED, type RecordEntry } from './record.js'

/** How a saved document comes back. `here` is this computer's, null when it has
 *  none. */
export type MergeDocument = (here: unknown, backup: unknown) => MergedDocument

export interface MergedDocument {
  /** What to keep; null when this computer's stays as it is. */
  document: unknown
  /** Both computers had their own version of something, and this one's stays. */
  keptOurs: boolean
}

export interface BackupSource {
  /** What it is to the app, the same on every computer; a folder's files add
   *  their own path to it. */
  key: string
  /** What the person calls it, in the middle of a sentence. */
  name: string
  kind: 'folder' | 'file'
  /** Where it is on this computer. */
  live: string
  /** Where it lies in the backup, when that isn't `key`. */
  at?: string
  /** Settings that differ per computer: they wait for the daily backup. */
  perComputer?: boolean
  /** Leave this file of the folder out: what the app can make again, or keys. */
  skip?: (rel: string) => boolean
  /** The app itself removes or replaces these all the time (paused runs, a copy
   *  of a notes folder), so many gone at once is nothing to stop for. */
  comesAndGoes?: boolean
  /** Files the person removes in the app to save room, while the work they
   *  belong to stays: that one has gone says nothing about the work. */
  spareable?: (rel: string) => boolean
  /** The files that make up one piece of work, such as a session's. Without it
   *  each file is one. */
  item?: (rel: string) => string
  /** The person's own folder, which the app only reads. It is copied out, never
   *  brought back, and waits for the daily backup. Hidden files (a program's
   *  settings, which may hold keys), links, and a backup folder that lies in it
   *  are left out. */
  outOnly?: boolean
  /** Only where a backup's files go to: they are backed up under another key. */
  onlyBack?: boolean
  merge?: MergeDocument
  /** The same for one file of a folder, such as a session's list of tracks. */
  mergeFile?: (rel: string) => MergeDocument | undefined
  /** Left alone here while damaged. Without a spending limit that can be read,
   *  the app says so until the person sets one, and a backup from before the
   *  limit was set must not end that. */
  staysIfDamaged?: boolean
  /** This computer's copy is the same work, as far on as the backup's or further,
   *  so the backup has nothing to add to it. */
  isFurther?: (here: unknown, backup: unknown) => boolean | Promise<boolean>
  /** For a record the app lists by itself: whether this computer still has the
   *  one that counts. An older version from this same computer then stays in the
   *  backup unless asked for, or it would be listed as a second one. */
  hasNewer?: (here: unknown) => Promise<boolean>
  /** The app has this record already, in another folder, where only one of the
   *  two would be shown. What to do with the backup's; null when it has none. */
  elsewhere?: (rel: string, backup: unknown) => Promise<'new' | 'same' | 'different' | null>
  /** It isn't here any more because what it was for is finished, so it comes
   *  back only when asked for. */
  isOver?: (backup: unknown) => Promise<boolean>
  /** A record the app finds by its file name can't sit beside its other
   *  version under any name: this gives the restored one a name and contents
   *  of its own. */
  asSecondVersion?: (rel: string, text: string, sha256: string) => { rel: string; text: string } | null
}

export interface BackupPlace {
  id: string
  name: string
  kind: 'main' | 'campaign'
  /** The backup folder. */
  root: string
  sources: BackupSource[]
  /** Make what is copied out only, before the files are looked for. */
  prepare?: () => Promise<void>
  /** Where the files go that a person looks for, by key; the others go to their
   *  usual path. A file's own copy moves along when its place changes;
   *  `placeOf` says where the last backup put it. */
  arrange?: (files: SourceFile[], placeOf: (key: string) => string | undefined) => Promise<ReadonlyMap<string, string>>
  /** Folders outside the app's own storage that the sources are in. One that
   *  is missing is a drive that went away, not work that was deleted. */
  needs?: Array<{ dir: string; holds: string }>
  /** Work that belongs here and whose folder can't be found now. The rest is
   *  backed up, what the last backup has of it stays, and the backup says so. */
  away?: Array<{
    key: string
    why: string
    /** The drive is there and the folder isn't. Once it was backed up, the
     *  person is asked whether they deleted it, as with any other work. */
    maybeDeleted?: boolean
  }>
}

export interface SourceFile {
  source: BackupSource
  /** Path inside the source; empty for a single file. */
  rel: string
  key: string
  /** Its usual path in the backup folder. */
  at: string
  live: string
  size: number
  modifiedMs: number
}

const SYSTEM_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])
/** A save or a restore in progress, never a finished file. */
const SAVE_IN_PROGRESS = /\.[0-9a-f]{8,12}\.tmp$|\.restoring$/

export const join = (a: string, b: string): string => (b ? `${a}/${b}` : a)

/** Never in a backup, and never brought back from one that someone edited. */
export function isLeftOut(source: BackupSource, rel: string): boolean {
  const parts = rel.split('/')
  return parts.some((name, i) => (source.outOnly && name.startsWith('.')) || SYSTEM_FILES.has(name.toLowerCase()) || SAVE_IN_PROGRESS.test(name) || source.skip?.(parts.slice(0, i + 1).join('/')) === true)
}

/** The source a key belongs to, and the path inside it. */
export function sourceOf(sources: BackupSource[], key: string): { source: BackupSource; rel: string } | null {
  for (const source of sources) {
    if (key === source.key && source.kind === 'file') return { source, rel: '' }
    if (source.kind === 'folder' && key.startsWith(`${source.key}/`)) return { source, rel: key.slice(source.key.length + 1) }
  }
  return null
}

/** The files of a record that are the app's own work, and not a copy of what the
 *  person keeps elsewhere. */
export const ownWorkIn = (sources: BackupSource[], files: RecordEntry[]): RecordEntry[] => files.filter((e) => !sourceOf(sources, e.key)?.source.outOnly)

/** Every file the sources hold now. `unreadable` names what is there and could
 *  not be looked at, because a backup never leaves a file out quietly. */
export async function findFiles(sources: BackupSource[]): Promise<{ files: SourceFile[]; unreadable: string[] }> {
  const files: SourceFile[] = []
  const unreadable: string[] = []

  // Gone since it was listed; or there, behind a name that reads back as another.
  const isGone = async (rel: string, file: string) => !rel.includes('\uFFFD') && !(await lstatOrNull(file).catch(() => null))

  const add = async (source: BackupSource, rel: string, live: string): Promise<void> => {
    try {
      const stat = await fs.stat(live)
      if (!stat.isFile()) throw new Error('not a file')
      files.push({ source, rel, key: join(source.key, rel), at: join(source.at ?? source.key, rel), live, size: stat.size, modifiedMs: Math.floor(stat.mtimeMs) })
    } catch (err) {
      // A link that leads nowhere is not gone.
      if (errorCode(err) !== 'ENOENT' || !(await isGone(rel, live))) unreadable.push(join(source.key, rel))
    }
  }

  const walk = async (source: BackupSource, rel: string): Promise<void> => {
    const dir = path.join(source.live, rel)
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (err) {
      // Gone since it was listed; a folder that is there and won't open isn't.
      if (errorCode(err) !== 'ENOENT' || (rel && !(await isGone(rel, dir)))) unreadable.push(join(source.key, rel))
      return
    }
    // The folder a backup goes to, also a first one under way, or a folder one
    // made in there: under any address, as with two folders given to Docker.
    if (source.outOnly && entries.some(({ name }) => name === CAMPAIGN_FOLDER_FILENAME || name === UNFINISHED || (rel && name === NOT_LORE))) return
    for (const entry of entries) {
      if (source.outOnly && entry.isSymbolicLink()) continue
      const child = rel ? `${rel}/${entry.name}` : entry.name
      if (isLeftOut(source, child)) continue
      // A record can't hold every name another system allows.
      if (!isSafeRelative(join(source.key, child))) unreadable.push(join(source.key, child))
      else if (entry.isDirectory()) await walk(source, child)
      else await add(source, child, path.join(dir, entry.name))
    }
  }

  for (const source of sources) {
    if (source.onlyBack) continue
    if (source.kind === 'file') await add(source, '', source.live)
    else await walk(source, '')
  }
  return { files, unreadable }
}

/** Refuse a backup folder that lies inside something it would back up. */
export function requireApart(place: BackupPlace): void {
  if (place.sources.some((s) => s.kind === 'folder' && isInside(s.live, place.root))) {
    throw new BackupStop('no-folder', 'The backup folder is inside a folder it would back up. Pick another folder.')
  }
}
