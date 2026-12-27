// What a Tomes stopped in the middle of an upload leaves behind, and the
// removal of it at the next start. Only copies Tomes itself was still making
// are removed: the files the person uploaded are on their own computer, and a
// session that finished importing has a manifest and is never touched.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureDir, sessionsRoot } from '../../../../platform/appData.js'
import { processRunning } from '../whisper/pieces.js'
import { isValidSessionId } from '../../../../platform/validators.js'

export const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'tusks-tomes-uploads')

/** Temporary uploads carry the number of the process that made them. */
const TMP_ENTRY = /^(?:unzip-)?p(\d+)-/
const MARKER = /^importing-(\d+)$/

const random = () => Math.random().toString(36).slice(2, 10)

/** Two files of one upload may have the same name and arrive together. */
export const uploadFileName = (safeName: string): string =>
  `p${process.pid}-${Date.now().toString(36)}${random()}-${safeName}`

export const unzipDirName = (): string => `unzip-p${process.pid}-${random()}`

/** A kept zip while it is being copied from another disk. */
export const importingName = (): string => `importing-${process.pid}`
export const isImportingName = (name: string): boolean => MARKER.test(name)

/** Mark a session folder as still being filled. Call the result once its
 *  manifest is saved. */
export async function markImporting(sessionFolder: string): Promise<() => Promise<void>> {
  const marker = path.join(sessionFolder, importingName())
  await ensureDir(sessionFolder)
  await fs.writeFile(marker, '')
  return () => fs.rm(marker, { force: true })
}

/** True when the process that made something is gone. At start-up this
 *  process has made nothing yet, so its own number means an earlier run
 *  (Docker gives the app the same number after a restart). */
async function ownerGone(pid: number): Promise<boolean> {
  return pid === process.pid || !(await processRunning(pid))
}

/** Call at start-up, before any upload can arrive. */
export async function sweepUnfinishedUploads(tmpDir = UPLOAD_TMP_DIR, sessions = sessionsRoot()): Promise<void> {
  for (const name of await fs.readdir(tmpDir).catch(() => [])) {
    const owner = Number(TMP_ENTRY.exec(name)?.[1])
    if (owner && (await ownerGone(owner))) {
      await fs.rm(path.join(tmpDir, name), { recursive: true, force: true }).catch(() => undefined)
    }
  }
  for (const id of await fs.readdir(sessions).catch(() => [])) {
    if (!isValidSessionId(id)) continue
    const folder = path.join(sessions, id)
    for (const name of await fs.readdir(path.join(folder, 'original')).catch(() => [])) {
      const owner = Number(MARKER.exec(name)?.[1])
      if (owner && (await ownerGone(owner))) await fs.rm(path.join(folder, 'original', name), { force: true }).catch(() => undefined)
    }
    const names = await fs.readdir(folder).catch(() => [] as string[])
    const marker = names.find((n) => MARKER.test(n))
    if (!marker || !(await ownerGone(Number(MARKER.exec(marker)![1])))) continue
    // A manifest means the import finished and only the marker was left.
    const doomed = names.includes('manifest.json') ? path.join(folder, marker) : folder
    // Inside the sessions folder, and either our marker or a folder our marker
    // names as never finished.
    // allowlist:dangerous-fs-rm
    await fs.rm(doomed, { recursive: true, force: true }).catch(() => undefined)
  }
}
