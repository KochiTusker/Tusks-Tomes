// Read-only adapter: Obsidian vault notes → Knowledge-Base prose.
//
// Assembles note bodies into the same `### Name\n<body>` blocks that
// shared/engine/pipeline/pipeline.ts buildKbConcat() produces for Tusks-Lore docs, so the
// full-prose phases (3/6) and the compactKb extractor consume Obsidian lore
// with zero downstream change.
//
// What the flat-folder source can't offer: resolveWikilinks() turns
// `[[Target|Alias]]` into `Alias` and `[[Target]]` into `Target`, and strips
// Obsidian callout markers, so the prose reads naturally.
//
// STRICTLY READ-ONLY — never writes into the vault.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { resolveWikilinks, walkVaultNotes } from './vaultAdapter.js'
import { frontmatterNicknames } from '../nicknames.js'
import { sharedJobs } from '../../../../platform/sharedJob.js'

export { resolveWikilinks }

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/

/** A note as grounding reads it: links resolved, frontmatter off. A nickname
 *  written only in that frontmatter is kept as a line, or nothing would say it. */
function noteProse(raw: string): string {
  const body = resolveWikilinks(raw.replace(FRONTMATTER_RE, '')).trim()
  const nicknames = frontmatterNicknames(raw.match(FRONTMATTER_RE)?.[1] ?? '')
  return nicknames.length ? `Also known as: ${nicknames.join(', ')}\n\n${body}`.trim() : body
}

export type VaultKbResult = {
  /** Concatenated KB string in the buildKbConcat() format. */
  text: string
  /** Notes included. */
  noteCount: number
}

export type VaultKbOptions = {
  /** Folders the note walk skips. Default: the built-in list
   *  (VAULT_EXCLUDE_DIRS); the active source passes the layout file's. */
  excludeDirs?: readonly string[]
}

/** A note rendered as a Knowledge-Base document, shaped like
 *  server/features/lore/services/documents.ts LoreDocumentRecord so the same /api/lore/documents
 *  consumer code handles it unchanged. */
export type VaultDocument = {
  id: string
  name: string
  relPath: string
  type: 'md'
  text: string
  sizeBytes: number
  modifiedAt: string
}

/** List the vault's notes as KB documents (one per note), wikilink-resolved.
 *  Mirrors listLoreDocuments() output shape.
 *  Read-only. */
async function listObsidianDocumentsUncached(
  vaultPath: string,
  opts: VaultKbOptions = {},
): Promise<VaultDocument[]> {
  const docs: VaultDocument[] = []
  for await (const { absPath, relPath } of walkVaultNotes(vaultPath, opts.excludeDirs)) {
    let raw: string
    let stat: import('node:fs').Stats
    try {
      ;[raw, stat] = await Promise.all([fs.readFile(absPath, 'utf8'), fs.stat(absPath)])
    } catch {
      continue
    }
    const name = path.basename(relPath, '.md')
    const bodyPlain = noteProse(raw)
    if (!bodyPlain) continue
    const text = bodyPlain
    docs.push({
      id: relPath,
      name,
      relPath,
      type: 'md',
      text,
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      modifiedAt: stat.mtime.toISOString(),
    })
  }
  docs.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return docs
}

/** Build the full KB concat string from an Obsidian vault's notes. Mirrors
 *  shared/engine/pipeline/pipeline.ts buildKbConcat(): `### Name\n<body>` blocks joined by
 *  `\n\n---\n\n`. Read-only. */
export async function buildObsidianKbConcat(
  vaultPath: string,
  opts: VaultKbOptions = {},
): Promise<VaultKbResult> {
  const blocks: string[] = []
  let noteCount = 0
  for await (const { absPath, relPath } of walkVaultNotes(vaultPath, opts.excludeDirs)) {
    let raw: string
    try {
      raw = await fs.readFile(absPath, 'utf8')
    } catch {
      continue
    }
    const name = path.basename(relPath, '.md')
    const bodyPlain = noteProse(raw)
    if (!bodyPlain) continue
    noteCount++
    const parts = [`### ${name}`]
    parts.push(bodyPlain)
    blocks.push(parts.join('\n').trim())
  }
  return { text: blocks.join('\n\n---\n\n'), noteCount }
}

/** listObsidianDocuments, with one run per folder at a time: a second ask while it
 *  reads the folder (another tab, a Refresh) shares that run. */
const indexing = sharedJobs<VaultDocument[]>()
export function listObsidianDocuments(
  vaultPath: string,
  opts: VaultKbOptions = {},
): Promise<VaultDocument[]> {
  return indexing(JSON.stringify([vaultPath, opts]), () => listObsidianDocumentsUncached(vaultPath, opts))
}
