// A finished session's raw transcript, copied into the Output folder.
//
// session.sbv is written under the app's data directory (the audio it came
// from is multi-gigabyte input and stays there). The transcript itself is
// something Tomes produces, so a copy goes to <Output>/Transcripts/Raw/ with
// the cleaned transcripts and chronicles: one backed-up folder holds
// everything, and a reinstall finds it again.
//
// Every function here is best-effort. A copy that fails is logged and never
// fails the transcription or slows the boot. Transcripts/ carries the
// not-lore marker, which a lore indexer honours for everything below it, so
// Raw/ is never read back as campaign canon.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ensureNotLoreMarker, loreTranscriptsDir, resolveLoreRoot } from '../../../../platform/loreRoot.js'
import { sanitizeSegment } from '../../../../platform/validators.js'
import { slog } from '../../../../platform/slog.js'
import { writeFileAtomic } from '../../../../platform/appData.js'
import { listSessions, readManifest, sessionDir, type SessionManifest } from './sessionManifest.js'

export const RAW_TRANSCRIPTS_SUBDIR = 'Raw'
/** At most this many sessions are examined per boot, newest first. */
export const BACKFILL_LIMIT = 500

const MARKER_NOTE =
  'Session transcripts written by Tusk\'s Tomes (cleaned, and raw under Raw/). Working material, not campaign canon: lore indexers skip this folder.\n'

/** `2026-12-10_Session-Voice_<id>.sbv`: the date and channel read at a glance,
 *  and the session id at the end is what a copy is matched by. */
export function rawTranscriptFileName(manifest: Pick<SessionManifest, 'sessionId' | 'startedAt' | 'voiceChannelName'>): string {
  const date = /^\d{4}-\d{2}-\d{2}/.test(manifest.startedAt ?? '') ? manifest.startedAt.slice(0, 10) : 'undated'
  const label = sanitizeSegment(manifest.voiceChannelName ?? '').replace(/\s+/g, '-').slice(0, 60) || 'session'
  return `${date}_${label}_${manifest.sessionId}.sbv`
}

async function rawDir(): Promise<string | null> {
  const { root } = await resolveLoreRoot()
  if (!root) return null
  const base = loreTranscriptsDir(root)
  await ensureNotLoreMarker(base, MARKER_NOTE)
  const dir = path.join(base, RAW_TRANSCRIPTS_SUBDIR)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

async function copyInto(dir: string, manifest: SessionManifest, existing: string | undefined, overwrite: boolean): Promise<string | null> {
  const src = path.join(sessionDir(manifest.sessionId), 'session.sbv')
  const stat = await fs.stat(src).catch(() => null)
  if (!stat || stat.size === 0) return null
  const dest = path.join(dir, existing ?? rawTranscriptFileName(manifest))
  if (existing && !overwrite) return null
  if (existing) {
    // Never replace a copy that is newer than the source.
    const prev = await fs.stat(dest).catch(() => null)
    if (prev && prev.mtimeMs > stat.mtimeMs) return null
  }
  await writeFileAtomic(dest, await fs.readFile(src))
  return dest
}

/** The copy already in `dir` for a session: the file whose name ends with
 *  `_<id>.sbv`. Ids may hold underscores, so a name is tested against the id
 *  rather than parsed for one. */
async function findCopy(dir: string, sessionId: string): Promise<string | undefined> {
  const names = await fs.readdir(dir).catch(() => [] as string[])
  return names.find((n) => n.endsWith(`_${sessionId}.sbv`))
}

/** Where the captions of every transcribed recording are: its own, and the
 *  copies in the Output folder of recordings that are gone. Nothing is written. */
export async function captionFiles(): Promise<string[]> {
  const sessions = (await listSessions()).filter((m) => m.processing.sbvPath)
  const { root } = await resolveLoreRoot()
  const raw = root && path.join(loreTranscriptsDir(root), RAW_TRANSCRIPTS_SUBDIR)
  const copies = raw ? await fs.readdir(raw).catch(() => [] as string[]) : []
  return [
    ...sessions.map((m) => path.join(sessionDir(m.sessionId), 'session.sbv')),
    ...copies.filter((n) => n.endsWith('.sbv') && !sessions.some((m) => n.endsWith(`_${m.sessionId}.sbv`))).map((n) => path.join(raw!, n)),
  ]
}

/** Copy one finished session's SBV into the Output folder, replacing its own
 *  earlier copy. Returns the path written, or null (no Output folder, nothing
 *  to copy, or a failure, which is logged). Never throws. */
export async function exportRawTranscript(sessionId: string): Promise<string | null> {
  try {
    const manifest = await readManifest(sessionId)
    if (!manifest) return null
    const dir = await rawDir()
    if (!dir) return null
    const existing = await findCopy(dir, sessionId)
    return await copyInto(dir, manifest, existing, true)
  } catch (err) {
    slog('sessions', { event: 'raw-transcript-export-failed', sessionId, error: (err as Error).message })
    return null
  }
}

/** Copy every transcribed session whose SBV is not in Raw/ yet. Existing
 *  copies are left alone. Returns how many were copied. Never throws. */
export async function backfillRawTranscripts(): Promise<number> {
  let copied = 0
  try {
    const dir = await rawDir()
    if (!dir) return 0
    const have = await fs.readdir(dir).catch(() => [] as string[])
    const sessions = (await listSessions()).filter((m) => m.processing.sbvPath).slice(0, BACKFILL_LIMIT)
    for (const manifest of sessions) {
      if (have.some((n) => n.endsWith(`_${manifest.sessionId}.sbv`))) continue
      try {
        if (await copyInto(dir, manifest, undefined, false)) copied += 1
      } catch (err) {
        slog('sessions', { event: 'raw-transcript-backfill-failed', sessionId: manifest.sessionId, error: (err as Error).message })
      }
      // Yield between files so a large backlog never holds the loop.
      await new Promise<void>((r) => setImmediate(r))
    }
    if (copied > 0) slog('sessions', { event: 'raw-transcripts-backfilled', copied })
  } catch (err) {
    slog('sessions', { event: 'raw-transcript-backfill-failed', error: (err as Error).message })
  }
  return copied
}
