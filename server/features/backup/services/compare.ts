// What an earlier backup has that the app doesn't show now. A backup asks here
// before it copies and again before it finishes, because work can seem to be
// gone for a reason that isn't a person deleting it: a drive that was unplugged,
// another folder picked, an app that was installed again and is still empty.

import { promises as fs } from 'node:fs'
import { BackupStop, hashFile, lstatOrNull, throwIfStopped } from './files.js'
import type { RecordEntry } from './record.js'
import { findFiles, sourceOf, type BackupPlace, type BackupSource, type SourceFile } from './sources.js'

/** Folders the work is in that aren't there stop everything. */
export async function requireNeeded(place: BackupPlace): Promise<void> {
  for (const { dir, holds } of place.needs ?? []) {
    if (!(await fs.stat(dir).catch(() => null))?.isDirectory()) throw workFolderGone(holds)
  }
}

export const workFolderGone = (holds: string): BackupStop =>
  new BackupStop('unreachable', `The folder with ${holds} can't be reached, so this stopped. Nothing was deleted. If it is on another drive or a synced folder, check that it is connected. If it was never made, make it. The last backup is still good.`)

/** Whether a key is one of `keys`, or lies below one that is a folder. */
export const isAmong = (keys: string[], key: string): boolean => keys.some((k) => key === k || key.startsWith(`${k}/`))

/** Stop when much of one kind of work has gone since `before`: all of it, or
 *  half of it and more than one piece. */
export function requireNotManyGone(before: RecordEntry[], isHere: (key: string) => boolean, sources: BackupSource[]): void {
  type Item = { source: BackupSource; bytes: number; goneBytes: number }
  const items = new Map<string, Item>()
  let elsewhere = 0
  for (const entry of before) {
    if (entry.removed) continue
    const found = sourceOf(sources, entry.key)
    if (!found) {
      if (!isHere(entry.key)) elsewhere++
      continue
    }
    const { source, rel } = found
    if (source.kind !== 'folder' || source.comesAndGoes || source.onlyBack || source.spareable?.(rel)) continue
    const id = `${source.key}\n${source.item?.(rel) ?? rel}`
    const item = items.get(id) ?? { source, bytes: 0, goneBytes: 0 }
    items.set(id, item)
    // An empty file counts too.
    item.bytes += entry.size + 1
    if (!isHere(entry.key)) item.goneBytes += entry.size + 1
  }
  if (elsewhere) {
    throw new BackupStop('many-gone', `${files(elsewhere)} from the last backup belonged to a folder that isn't in use now, so this backup stopped. Pick that folder again, or back up again and say you no longer use it. The last backup still has everything.`)
  }
  for (const source of new Set([...items.values()].map((i) => i.source))) {
    const all = [...items.values()].filter((i) => i.source === source)
    const gone = all.filter((i) => i.goneBytes * 2 >= i.bytes).length
    if (gone === all.length || (gone > 1 && gone * 2 >= all.length)) {
      throw new BackupStop('many-gone', `${gone === all.length ? `Everything in ${source.name} has` : `${gone} of the ${all.length} in ${source.name} have`} gone since the last backup, so this one stopped and changed nothing. If you removed them yourself, back up again and say so.`)
    }
  }
}

const files = (n: number) => (n === 1 ? 'One file' : `${n} files`)

/** Whether this app holds all `files` of a backup another installation made, so
 *  that it may carry that backup on as its own (the app was installed again). */
export async function holdsAllOf(files: RecordEntry[], here: SourceFile[], signal?: AbortSignal): Promise<boolean> {
  const byKey = new Map(here.map((f) => [f.key, f]))
  const current = files.filter((e) => !e.removed)
  if (current.some((e) => byKey.get(e.key)?.size !== e.size)) return false
  for (const entry of current) {
    throwIfStopped(signal)
    const hash = await hashFile(byKey.get(entry.key)!.live, signal).catch((err) => {
      if (err instanceof BackupStop) throw err
      return null // It can't be compared, so it isn't known to be all here.
    })
    if (hash !== entry.sha256) return false
  }
  return true
}

/** Before a record says that files were removed: were they? Lists everything
 *  once more, so a drive lost half-way never reads as work deleted. `listed` is
 *  what was here at the start, `missing` the keys that no longer are, `unread` what
 *  is known not to open. */
export async function requireReallyGone(place: BackupPlace, listed: SourceFile[], missing: string[], unread: string[]): Promise<void> {
  await requireNeeded(place)
  if (!missing.length) return
  const { files: now, unreadable } = await findFiles(place.sources)
  const here = new Set(now.map((f) => f.key))
  const back = missing.filter((key) => here.has(key))
  const closed = unreadable.filter((key) => !isAmong(unread, key))
  if (closed.length || back.length) {
    throw new BackupStop('incomplete', 'Files came and went while they were being copied, so this backup is not finished. The last finished one is still good. Check that the drive is connected, then try again.', [...closed, ...back])
  }
  for (const source of place.sources) {
    if (source.kind !== 'folder' || source.comesAndGoes || !listed.some((f) => f.source === source)) continue
    if (!(await lstatOrNull(source.live))) throw workFolderGone(source.name)
  }
}
