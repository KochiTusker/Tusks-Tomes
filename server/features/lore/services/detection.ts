// Detection and choice of the Output folder (the shared lore folder).
//
// The folder is the single source of truth that both Tusk's Tomes and
// Tusk's Vault read from, and the place Tomes saves everything it makes.
// Where it is comes from server/platform/loreRoot.ts (env override, then the
// folder chosen in the app); this module adds the status the UI shows and
// the "choose a folder" flow. The folder the user picks is the folder: Tomes
// adds its own files to it and never moves or removes anything there.

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { ensureWritable } from '../../../platform/fsProbe.js'
import { dataDir } from '../../../platform/appData.js'
import { caseInsensitiveFolders, realFolderPath, sameOrInside } from './source/outputOverlap.js'
import {
  initialiseLoreFolder,
  isLoreFolder,
  loreTranscriptsDir,
  resolveLoreRoot,
  writeChosenLorePath,
  type LoreRootSource,
} from '../../../platform/loreRoot.js'
import { folderByLine, keptInside } from '../../../platform/keptInside.js'
import type { StartedWith } from '../../../../shared/contracts/keptInside.js'

export { LORE_MARKER_FILENAME, LORE_MARKER_VERSION } from '../../../platform/loreRoot.js'

export type LoreStatus = {
  /** True iff we found a folder with a valid marker file. */
  found: boolean
  /** Absolute path to the lore root, when found. */
  loreRoot?: string
  /** Absolute path to <loreRoot>/Sessions (chronicles), when found. */
  sessionsDir?: string
  /** Absolute path to <loreRoot>/Transcripts (cleaned transcripts), when found. */
  transcriptsDir?: string
  /** Number of .docx files currently in Sessions/ (recursive). */
  sessionsCount?: number
  /** True iff we successfully wrote a probe file under the folder. */
  writable?: boolean
  /** How we found the folder. */
  source: LoreRootSource | 'none'
  /** The folder is storage of Tomes' own, not one on the owner's computer. */
  inside?: StartedWith
  /** A folder on this computer, given in the pasted line that started Tomes. */
  byLine?: StartedWith
  /** Diagnostics for the UI: why a configured location was passed over. */
  notes?: string[]
}

export async function countDocxFiles(dir: string): Promise<number> {
  let count = 0
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      count += await countDocxFiles(abs)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.docx')) {
      count += 1
    }
  }
  return count
}

async function statusFor(
  loreRoot: string,
  source: LoreRootSource,
  notes: string[] = [],
): Promise<LoreStatus> {
  const sessionsDir = path.join(loreRoot, 'Sessions')
  const writable = await ensureWritable(sessionsDir)
  const sessionsCount = await countDocxFiles(sessionsDir)
  const inside = source === 'env' ? keptInside() : null
  const byLine = source === 'env' ? folderByLine() : null
  return {
    found: true,
    loreRoot,
    sessionsDir,
    transcriptsDir: loreTranscriptsDir(loreRoot),
    sessionsCount,
    writable,
    source,
    ...(inside ? { inside } : {}),
    ...(byLine ? { byLine } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  }
}

/** Resolve the lore folder. The optional `repoRoot` lets tests anchor the
 *  one-time adoption of an older install's folder at an isolated temp tree;
 *  production callers omit it. */
export async function detectLore(opts?: { repoRoot?: string }): Promise<LoreStatus> {
  const resolved = await resolveLoreRoot(opts)
  if (resolved.root && resolved.source !== 'none') {
    return statusFor(resolved.root, resolved.source, resolved.notes)
  }
  return { found: false, source: 'none', notes: resolved.notes }
}

// ---------------------------------------------------------------------------
// Choosing where the lore folder lives.
// ---------------------------------------------------------------------------

export type LoreChoicePreview =
  | {
      ok: true
      /** "use": the folder already is a lore folder. "create": Tomes will
       *  set it up (a tusks-lore.json marker and a Sessions folder) and
       *  leave everything already in it alone. */
      action: 'use' | 'create'
      /** The lore folder Tomes will use: the folder picked. */
      target: string
    }
  | { ok: false; error: string }

/** Decide what choosing `picked` would do, without touching the disk. The
 *  folder picked is the lore folder, whatever it is called: a folder that
 *  already holds the marker is used as it is, any other is set up in place. */
export async function previewLoreChoice(picked: unknown): Promise<LoreChoicePreview> {
  if (typeof picked !== 'string' || !picked.trim()) {
    return { ok: false, error: 'Choose a folder first.' }
  }
  const dir = picked.trim()
  if (dir.includes('\0') || !path.isAbsolute(dir)) {
    return { ok: false, error: 'Enter the full path of a folder, for example G:\\My Drive\\Campaign Lore.' }
  }
  try {
    const stat = await fs.stat(dir)
    if (!stat.isDirectory()) return { ok: false, error: `"${dir}" is a file, not a folder.` }
  } catch {
    return { ok: false, error: `"${dir}" doesn't exist or can't be opened.` }
  }
  // The Output folder is for the owner's own files. Tomes' data directory
  // (settings, keys, the copies of a folder read in the browser) is storage
  // the app owns, and in a container it is storage that may never reach the
  // owner's disk, so a chronicle saved there would be saved nowhere they can
  // open it.
  if (sameOrInside(await realFolderPath(dir), await realFolderPath(dataDir()), caseInsensitiveFolders())) {
    return { ok: false, error: "That folder is inside Tusk's Tomes' own storage. Choose a folder on your computer's disk." }
  }
  return { ok: true, action: (await isLoreFolder(dir)) ? 'use' : 'create', target: dir }
}

/** Make `picked` the lore folder: set it up when needed, check it can be
 *  written, remember it. */
export async function chooseLoreFolder(
  picked: unknown,
): Promise<{ ok: true; action: 'use' | 'create'; status: LoreStatus } | { ok: false; error: string }> {
  const preview = await previewLoreChoice(picked)
  if (!preview.ok) return preview
  if (preview.action === 'create') await initialiseLoreFolder(preview.target)
  const status = await statusFor(preview.target, 'chosen')
  if (!status.writable) {
    return { ok: false, error: `Tomes can't write to "${preview.target}". Check the folder's permissions.` }
  }
  await writeChosenLorePath(preview.target)
  return { ok: true, action: preview.action, status }
}
