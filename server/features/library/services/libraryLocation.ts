// Where the saved-chronicle library lives, and the readable copies of what it
// holds.
//
// With a Tusk's Lore folder in place the library lives inside it
// (<lore>/.tomes/chronicle-library/), so everything a run produces sits in the
// folder the user chose (a synced drive, say) rather than in the platform data
// directory. Without one it stays in the data directory, as before. The first
// time a lore folder is found, records already in the data directory are
// moved into it.
//
// Each saved run's cleaned (grounded) transcript is also written as a plain
// Markdown file under <lore>/Transcripts/<campaign>/, apart from the
// chronicles in <lore>/Sessions/<campaign>/, so the two are easy to find.

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { chronicleLibraryDir, ensureDir } from '../../../platform/appData.js'
import {
  NOT_LORE_MARKER_FILENAME,
  loreLibraryDir,
  loreTranscriptsDir,
  resolveLoreRoot,
} from '../../../platform/loreRoot.js'
import { sanitizeSegment } from '../../../platform/validators.js'
import { slog } from '../../../platform/slog.js'

/** Destinations already brought up to date this process, so the move runs
 *  once per lore folder rather than on every request. */
const moved = new Set<string>()

async function sameBytes(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([fs.readFile(a), fs.readFile(b)])
  return x.equals(y)
}

/** Move every record from the data-directory library into `dest`. A record
 *  already present at `dest` with the same bytes is simply removed from the
 *  source; one that differs is left where it is, never overwritten. */
export async function moveLibraryInto(dest: string, source: string = chronicleLibraryDir()): Promise<number> {
  if (path.resolve(dest) === path.resolve(source)) return 0
  let names: string[]
  try {
    names = await fs.readdir(source)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw err
  }
  const records = names.filter((n) => n.endsWith('.json'))
  if (records.length === 0) return 0
  await ensureDir(dest)
  let count = 0
  let kept = 0
  for (const name of records) {
    const from = path.join(source, name)
    const to = path.join(dest, name)
    try {
      let exists = true
      try {
        await fs.access(to)
      } catch {
        exists = false
      }
      if (exists) {
        if (await sameBytes(from, to)) {
          await fs.rm(from, { force: true })
        } else {
          kept += 1
        }
        continue
      }
      // copy + verify + remove rather than rename: the two directories are
      // usually on different drives, where rename fails.
      const tmp = `${to}.${randomBytes(6).toString('hex')}.tmp`
      await fs.copyFile(from, tmp)
      await fs.rename(tmp, to)
      if (await sameBytes(from, to)) {
        await fs.rm(from, { force: true })
        count += 1
      }
    } catch (err) {
      slog('library', { event: 'library-move-failed', record: name, error: (err as Error).message })
    }
  }
  slog('library', { event: 'library-moved', moved: count, keptBecauseDifferent: kept })
  return count
}

/** The directory the library reads and writes now. */
export async function resolveLibraryDir(): Promise<string> {
  const { root } = await resolveLoreRoot()
  if (!root) return chronicleLibraryDir()
  const dest = loreLibraryDir(root)
  if (!moved.has(dest)) {
    try {
      await moveLibraryInto(dest)
      moved.add(dest)
    } catch (err) {
      // The library still works from the lore folder; the old records stay
      // where they were and the move is retried on the next request.
      slog('library', { event: 'library-move-failed', error: (err as Error).message })
    }
  }
  return dest
}

export type TranscriptSource = {
  createdAt: string
  campaign: string
  sessionNumber: number
  groundedTranscript?: string
}

/** `Session-07-2026-12-10-transcript.md`: the same stem as the chronicle
 *  .docx for that session, so the pair sort side by side. */
export function transcriptFileName(rec: Pick<TranscriptSource, 'createdAt' | 'sessionNumber'>): string {
  const n = Number.isFinite(rec.sessionNumber) && rec.sessionNumber > 0 ? Math.floor(rec.sessionNumber) : 0
  const date = /^\d{4}-\d{2}-\d{2}/.test(rec.createdAt) ? rec.createdAt.slice(0, 10) : 'undated'
  return `Session-${String(n).padStart(2, '0')}-${date}-transcript.md`
}

/** Write the run's cleaned transcript into the lore folder. Returns the path
 *  written, or null when there is no lore folder or nothing to write. Never
 *  throws: a failed copy must not fail the save of the record itself. */
export async function exportTranscript(rec: TranscriptSource): Promise<string | null> {
  const text = rec.groundedTranscript?.trim()
  if (!text) return null
  try {
    const { root } = await resolveLoreRoot()
    if (!root) return null
    const base = loreTranscriptsDir(root)
    const campaign = sanitizeSegment(rec.campaign ?? '') || 'Unsorted'
    const dir = path.join(base, campaign)
    await ensureDir(dir)
    const marker = path.join(base, NOT_LORE_MARKER_FILENAME)
    await fs
      .writeFile(
        marker,
        'Cleaned session transcripts written by Tusk\'s Tomes. Working material, not campaign canon: lore indexers skip this folder.\n',
        { flag: 'wx' },
      )
      .catch(() => undefined)
    const n = Number.isFinite(rec.sessionNumber) && rec.sessionNumber > 0 ? Math.floor(rec.sessionNumber) : 0
    const heading = `# ${rec.campaign?.trim() || 'Unsorted'}: Session ${n} (cleaned transcript)\n\n`
    const abs = path.join(dir, transcriptFileName(rec))
    const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`
    await fs.writeFile(tmp, heading + text + '\n', 'utf8')
    await fs.rename(tmp, abs)
    return abs
  } catch (err) {
    slog('library', { event: 'transcript-export-failed', error: (err as Error).message })
    return null
  }
}
