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
//
// A campaign with a folder of its own keeps both in there instead
// (server/platform/campaignFolders.ts); this file's library is the one every
// other campaign shares.

import { transcriptToRead } from '../../../../shared/contracts/transcriptMarkers.js'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { chronicleLibraryDir, ensureDir, writeFileAtomic } from '../../../platform/appData.js'
import { ensureNotLoreMarker, loreLibraryDir, resolveLoreRoot } from '../../../platform/loreRoot.js'
import { findCampaign } from '../../../platform/campaigns.js'
import { foldersOf } from '../../../platform/campaignFolders.js'
import { slog } from '../../../platform/slog.js'
import { sessionOnDisk } from '../../../platform/validators.js'
import { fileHolding, writeBeside } from './writeBeside.js'

const TRANSCRIPTS_MARKER_NOTE =
  'Session transcripts written by Tusk\'s Tomes (cleaned, and raw under Raw/). Working material, not campaign canon: lore indexers skip this folder.\n'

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
      await writeFileAtomic(to, await fs.readFile(from))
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

/** The library the campaigns with no folder of their own share, as it is now. */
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
  campaignId?: string
  sessionNumber: number
  groundedTranscript?: string
}

/** `Session-07-2026-12-10-transcript.md`: the same stem as the chronicle
 *  .docx for that session, so the pair sort side by side. */
export function transcriptFileName(rec: Pick<TranscriptSource, 'createdAt' | 'sessionNumber'>): string {
  const n = Number.isFinite(rec.sessionNumber) && rec.sessionNumber > 0 ? rec.sessionNumber : 0
  const date = /^\d{4}-\d{2}-\d{2}/.test(rec.createdAt) ? rec.createdAt.slice(0, 10) : 'undated'
  return `Session-${sessionOnDisk(n)}-${date}-transcript.md`
}

/** The whole text of the file, where it goes under its first name, and the
 *  folder all transcripts beside it are in; null when there is nothing to write
 *  or nowhere to put it. Fails while the folder for it can't be reached. */
async function transcriptFile(rec: TranscriptSource): Promise<{ absPath: string; root: string; content: string } | null> {
  const text = rec.groundedTranscript?.trim()
  if (!text) return null
  const { transcriptsDir, transcriptsRoot, reachable } = await foldersOf(await findCampaign(rec), rec.campaign ?? '')
  if (!reachable || (!transcriptsDir && (await resolveLoreRoot()).away)) throw new Error("the folder can't be reached")
  if (!transcriptsDir || !transcriptsRoot) return null
  const n = Number.isFinite(rec.sessionNumber) && rec.sessionNumber > 0 ? rec.sessionNumber : 0
  const heading = `# ${rec.campaign?.trim() || 'Unsorted'}: Session ${n} (cleaned transcript)\n\n`
  return { absPath: path.join(transcriptsDir, transcriptFileName(rec)), root: transcriptsRoot, content: heading + transcriptToRead(text) + '\n' }
}

/** Write the run's cleaned transcript into its campaign's folder, beside any
 *  other run's of the same day. `before` is the record as it was last saved: with
 *  the same transcript under the same name nothing is written, as the file is
 *  the user's to edit or delete, and a changed one goes on in its own file.
 *  Two runs of a session can hold the same words and so share a file; `others`
 *  are the other records, so that a change to one leaves the file to them.
 *  Answers the path written, null when there was nothing to write, and `'owed'`
 *  when it could not be written. Never throws: a failed copy must not fail the
 *  save of the record itself. */
export async function exportTranscript(
  rec: TranscriptSource,
  before?: TranscriptSource,
  others: () => Promise<TranscriptSource[]> = async () => [],
): Promise<string | null | 'owed'> {
  try {
    const next = await transcriptFile(rec)
    if (!next) return null
    const last = before && (await transcriptFile(before).catch(() => null))
    const sameName = last?.absPath === next.absPath
    if (sameName && last.content === next.content) return null
    await ensureDir(path.dirname(next.absPath))
    await ensureNotLoreMarker(next.root, TRANSCRIPTS_MARKER_NOTE)
    const held = sameName ? await fileHolding(last.absPath, last.content) : null
    const own = held && !(await isFileOfAny(await others(), last!)) ? held : null
    const saved = await writeBeside(next.absPath, next.content, own ? { ...own, relative: (p) => p } : undefined)
    return saved.absPath
  } catch (err) {
    slog('library', { event: 'transcript-export-failed', error: (err as Error).message })
    return 'owed'
  }
}

async function isFileOfAny(records: TranscriptSource[], file: { absPath: string; content: string }): Promise<boolean> {
  for (const rec of records) {
    const theirs = await transcriptFile(rec).catch(() => null)
    if (theirs?.absPath === file.absPath && theirs.content === file.content) return true
  }
  return false
}
