// Read-only scan of an Obsidian vault's SHAPE: folders, note titles,
// frontmatter keys, `type:` values and section headings.
//
// This is everything the vault map pass (shared/contracts/vaultMap.ts) and the
// CLAUDE.md navigation guide (vaultClaudeMd.ts) are allowed to know about a
// vault. Note bodies are read only to find heading lines; no body text ever
// leaves this module, because both consumers send what they get onward (one to
// an AI provider, one into a file other tools read).
//
// STRICTLY READ-ONLY: this module never writes into the vault.

import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { VAULT_EXCLUDE_DIRS, walkVaultNotes } from './vaultAdapter.js'
import type { VaultFolderShape, VaultStructure } from '../../../../../shared/contracts/vaultMap.js'

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/

/** Folders are reported at most this deep, so a vault that files sessions by
 *  year or arc does not turn into hundreds of near-identical folder rows. */
const FOLDER_DEPTH = 2
const SAMPLE_TITLES = 8
/** Notes per folder whose headings are read. */
const HEADING_SAMPLE_NOTES = 5
const HEADINGS_PER_FOLDER = 10
const MAX_HEADING_CHARS = 80

function folderOf(relPath: string): string {
  const dir = path.posix.dirname(relPath)
  if (dir === '.' || dir === '') return '(root)'
  return dir.split('/').slice(0, FOLDER_DEPTH).join('/')
}

/** Heading lines of a note body, outside code fences. Text only. */
function headingsOf(body: string): string[] {
  const out: string[] = []
  let inFence = false
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/)
    if (m) out.push(m[1].slice(0, MAX_HEADING_CHARS))
  }
  return out
}

type FolderAcc = {
  noteCount: number
  titles: string[]
  headingNotes: number
  headingCounts: Map<string, number>
}

/** One read-only walk of the vault, gathering its structure. `excludeDirs`
 *  are the folders left out of it: the vault map pass passes only the ones
 *  always skipped, so the model sees every folder it may give a role to. */
export async function scanVaultStructure(
  vaultPath: string,
  excludeDirs: readonly string[] = VAULT_EXCLUDE_DIRS,
): Promise<VaultStructure> {
  const folders = new Map<string, FolderAcc>()
  const keyCounts = new Map<string, number>()
  const typeCounts = new Map<string, number>()
  let noteCount = 0
  let aliasNoteCount = 0

  for await (const { absPath, relPath } of walkVaultNotes(vaultPath, excludeDirs)) {
    noteCount++
    const folderPath = folderOf(relPath)
    let acc = folders.get(folderPath)
    if (!acc) {
      acc = { noteCount: 0, titles: [], headingNotes: 0, headingCounts: new Map() }
      folders.set(folderPath, acc)
    }
    acc.noteCount++
    if (acc.titles.length < SAMPLE_TITLES) acc.titles.push(path.posix.basename(relPath, '.md'))

    let raw: string
    try {
      raw = await fs.readFile(absPath, 'utf8')
    } catch {
      continue
    }
    const fm = raw.match(FRONTMATTER_RE)
    if (fm) {
      let hasAlias = false
      for (const line of fm[1].split(/\r?\n/)) {
        const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
        if (!m) continue
        const key = m[1].toLowerCase()
        keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1)
        if (key === 'aliases') hasAlias = true
        if (key === 'type') {
          const value = m[2].trim().replace(/^["']|["']$/g, '').toLowerCase()
          if (value) typeCounts.set(value, (typeCounts.get(value) ?? 0) + 1)
        }
      }
      if (hasAlias) aliasNoteCount++
    }
    if (acc.headingNotes < HEADING_SAMPLE_NOTES) {
      acc.headingNotes++
      const body = fm ? raw.slice(fm[0].length) : raw
      for (const h of new Set(headingsOf(body))) {
        acc.headingCounts.set(h, (acc.headingCounts.get(h) ?? 0) + 1)
      }
    }
  }

  const folderList: VaultFolderShape[] = [...folders.entries()]
    .map(([p, acc]) => ({
      path: p,
      noteCount: acc.noteCount,
      sampleTitles: acc.titles,
      headings: [...acc.headingCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, HEADINGS_PER_FOLDER)
        .map(([h]) => h),
    }))
    .sort((a, b) => a.path.localeCompare(b.path))

  // Ties keep first-seen order (the sort is stable), as the guide always has.
  const mostCommonFirst = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])

  return {
    noteCount,
    aliasNoteCount,
    folders: folderList,
    noteTypes: mostCommonFirst(typeCounts).map(([type, count]) => ({ type, count })),
    frontmatterKeys: mostCommonFirst(keyCounts).map(([key, count]) => ({ key, count })),
  }
}

/** Fingerprint of the parts of a structure that should trigger a new map:
 *  the set of folders and the set of note types. Counts, titles and headings
 *  are left out, so adding a note to an existing folder changes nothing. */
export function vaultStructureFingerprint(structure: VaultStructure): string {
  const shape = {
    folders: structure.folders.map((f) => f.path).sort(),
    types: structure.noteTypes.map((t) => t.type).sort(),
  }
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex').slice(0, 16)
}
