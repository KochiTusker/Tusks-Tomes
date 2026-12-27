// The recording zips a session was made from, kept as they were uploaded in
// `{session}/original/`, beside the tracks unpacked from them. Loose audio
// files are not here: the session's tracks are those files, unchanged.
//
// The folder is the record of what is kept. Nothing else lists the zips, so
// what is on disk is always what the person sees and can delete.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { OriginalUpload } from '../../../../../shared/contracts/multitrackUpload.js'
import { ensureDir } from '../../../../platform/appData.js'
import { sanitizeSegment } from '../../../../platform/validators.js'
import { audioDir, readManifest, sessionDir } from '../sessions/sessionManifest.js'
import { importingName, isImportingName } from './sweepUploads.js'
import { freeBytes, SPARE_BYTES } from './zipAudio.js'
import { forLog } from '../logged.js'

const originalsDir = (sessionId: string): string => path.join(sessionDir(sessionId), 'original')

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException).code

/** What is in `original/`; nothing when there is none. Any other fault is
 *  thrown: names that can't be read may be taken. */
async function namesIn(sessionId: string): Promise<string[]> {
  return fs.readdir(originalsDir(sessionId)).catch((err: unknown) => {
    if (errorCode(err) === 'ENOENT') return []
    throw err
  })
}

/** Long enough to recognise, short enough for a disk in any alphabet. */
const NAME_MAX = 60

/** How a disk that ignores case and accent spelling sees a name. */
const sameName = (name: string): string => name.normalize('NFC').toLowerCase()

/** The name to keep `originalName` under, with a number added when taken. */
function freeName(originalName: string, taken: Set<string>): string {
  const whole = sanitizeSegment(originalName.replace(/\.zip$/i, ''))
  const stem = Array.from(whole).slice(0, NAME_MAX).join('').trim() || 'recording'
  let name = `${stem}.zip`
  for (let n = 2; taken.has(sameName(name)); n++) name = `${stem} (${n}).zip`
  return name
}

/** Move the zip, or copy and check it when it sits on another disk with room.
 *  A copy gets its name once it is whole. */
async function keep(from: string, to: string): Promise<void> {
  try {
    return await fs.rename(from, to)
  } catch (err) {
    if (errorCode(err) !== 'EXDEV') throw err
  }
  const dir = path.dirname(to)
  const { size } = await fs.stat(from)
  if ((await freeBytes(dir)) < size + SPARE_BYTES) throw new Error('not enough free disk space')
  const partial = path.join(dir, importingName())
  try {
    await fs.copyFile(from, partial)
    if ((await fs.stat(partial)).size !== size) throw new Error('the copy is shorter than the upload')
    await fs.rename(partial, to)
  } finally {
    await fs.rm(partial, { force: true }).catch(() => undefined)
  }
}

/**
 * Keep the zips of one batch. A zip that can't be kept never fails the import:
 * its tracks are already in the session, so it is named in `notKept` instead.
 */
export async function keepOriginals(
  sessionId: string,
  zips: Array<{ path: string; originalName: string }>,
): Promise<{ kept: string[]; notKept: string[] }> {
  const kept: string[] = []
  const notKept: string[] = []
  for (const zip of zips) {
    try {
      const taken = new Set((await namesIn(sessionId)).map(sameName))
      const target = path.join(originalsDir(sessionId), freeName(zip.originalName, taken))
      await ensureDir(originalsDir(sessionId))
      await keep(zip.path, target)
      kept.push(target)
    } catch (err) {
      console.warn(`[upload] could not keep the original zip for ${sessionId}:`, forLog((err as Error).message))
      notKept.push(zip.originalName)
    }
  }
  return { kept, notKept }
}

/** The kept zips, oldest name first; none when the folder can't be read now. */
export async function listOriginals(sessionId: string): Promise<OriginalUpload[]> {
  const found: OriginalUpload[] = []
  for (const filename of (await namesIn(sessionId).catch(() => [])).sort()) {
    if (isImportingName(filename)) continue
    const stats = await fs.lstat(path.join(originalsDir(sessionId), filename)).catch(() => null)
    if (stats?.isFile()) found.push({ filename, bytes: stats.size })
  }
  return found
}

/** The folder and name of a kept zip; null for any other name. */
export async function findOriginal(sessionId: string, filename: string): Promise<{ dir: string; filename: string } | null> {
  const known = (await listOriginals(sessionId)).some((o) => o.filename === filename)
  return known ? { dir: originalsDir(sessionId), filename } : null
}

/** The folder and name of one of the session's audio files; null for any other
 *  name. The session's own list decides, so no path is made from a request. */
export async function findTrack(sessionId: string, participant: string, filename: string): Promise<{ dir: string; filename: string } | null> {
  const owner = (await readManifest(sessionId))?.participants.find((p) => p.discordUserId === participant)
  const listed = owner?.utterances.some((u) => u.filename === filename && path.basename(u.filename) === u.filename)
  if (!owner || !listed) return null
  const dir = audioDir(sessionId, owner.discordUserId)
  return (await fs.lstat(path.join(dir, filename)).catch(() => null))?.isFile() ? { dir, filename } : null
}

/** Delete the kept zips and nothing else. Returns the bytes freed. */
export async function deleteOriginals(sessionId: string): Promise<number> {
  const bytes = (await listOriginals(sessionId)).reduce((sum, o) => sum + o.bytes, 0)
  await fs.rm(originalsDir(sessionId), { recursive: true, force: true })
  return bytes
}

/** Whether the session still has the tracks it was transcribed from. */
export async function hasTracks(sessionId: string): Promise<boolean> {
  return (await fs.readdir(path.join(sessionDir(sessionId), 'audio')).catch(() => [])).length > 0
}
