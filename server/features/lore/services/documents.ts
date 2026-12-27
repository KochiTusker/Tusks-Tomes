// Pure helpers for the /api/lore/documents surface. Extracted from the
// router so each piece can be unit-tested without spinning up an HTTP
// server. server/features/lore/routes/lore.ts imports from here; tests live alongside
// in documents.test.ts.

import path from 'node:path'
import { promises as fs } from 'node:fs'
import { parsePdf } from './pdfParse.js'
import { NOT_LORE_MARKER_FILENAME } from '../../../../shared/contracts/browserFolder.js'
import { isCampaignFolder } from '../../../platform/campaignFolders.js'
import { LORE_MARKER_FILENAME } from './detection.js'
import { docxBufferToMarkdown } from './docxToMarkdown.js'
import { CAMPAIGN_FOLDER_FILENAME } from '../../../../shared/contracts/campaignFolder.js'
import { EVERY, isWithin } from '../../../../shared/contracts/folderChoices.js'
import type { LoreProblem, UnreadableLoreFile } from '../../../../shared/contracts/loreProblem.js'

export const SUPPORTED_DOC_EXTS = new Set(['.md', '.txt', '.pdf', '.docx'])

export type LoreDocType = 'pdf' | 'docx' | 'txt' | 'md'

export const EXT_TO_TYPE: Record<string, LoreDocType> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'md',
}

export type LoreDocumentRecord = {
  id: string
  name: string
  relPath: string
  type: LoreDocType
  text: string
  sizeBytes: number
  modifiedAt: string
}

// Cache parsed text keyed by absolute path; entries invalidate on mtime
// change. Avoids re-parsing the same 20 .docx chronicles on every refresh.
const docCache = new Map<
  string,
  { text: string; problem?: LoreProblem; mtimeMs: number; sizeBytes: number }
>()

/** Reset the in-memory parse cache. Tests use this to start from a clean
 *  state; production callers should prefer `invalidateDocCache` for a
 *  single file. */
export function clearDocCache(): void {
  docCache.clear()
}

/** Drop a single absPath from the parse cache. Called by the POST/DELETE
 *  routes after they write or remove a file so the next GET re-reads it.
 *  Also notifies any registered subscribers — the alias-index rebuild
 *  hooks in here so it stays decoupled from the HTTP router. */
export function invalidateDocCache(absPath: string): void {
  docCache.delete(absPath)
  for (const sub of invalidationSubscribers) {
    try {
      sub(absPath)
    } catch (err) {
      console.warn('[lore/documents] invalidation subscriber threw:', err)
    }
  }
}

type InvalidationSubscriber = (absPath: string) => void
const invalidationSubscribers = new Set<InvalidationSubscriber>()

/** Register a callback fired whenever a single doc's parse cache is
 *  invalidated. Used by the alias-index rebuild — kept generic so other
 *  consumers (e.g. future RAG indexes) can hook in the same way. */
export function onDocCacheInvalidated(handler: InvalidationSubscriber): () => void {
  invalidationSubscribers.add(handler)
  return () => invalidationSubscribers.delete(handler)
}

/**
 * Migration JSON path always lands on disk as .txt — the body's `text`
 * field is already-extracted plain text from the legacy localStorage KB.
 * Preserving the original extension (.docx, .pdf, ...) would write UTF-8
 * text inside a filename that downstream parsers (mammoth, pdf-parse)
 * will treat as binary and fail on. This bug shipped briefly in
 * f2bb9b0 and was fixed in 3b45cf8 — see documents.test.ts for the
 * regression guard.
 */
export function normalizeMigrationName(originalName: string): string {
  const base = originalName.replace(/\.[^./\\]+$/, '') || originalName
  return `${base}.txt`
}

export async function extractText(absPath: string, ext: string): Promise<string> {
  if (ext === '.md' || ext === '.txt') {
    return fs.readFile(absPath, 'utf8')
  }
  if (ext === '.pdf') {
    const buf = await fs.readFile(absPath)
    return parsePdf(buf)
  }
  if (ext === '.docx') {
    const buf = await fs.readFile(absPath)
    return docxBufferToMarkdown(buf)
  }
  return ''
}

export async function* walkFiles(
  dir: string,
  base: string,
  /** Folders to leave out, relative to `base`, with forward slashes. */
  excludeDirs: readonly string[] = [],
): AsyncGenerator<{ absPath: string; relPath: string }> {
  if (excludeDirs.includes(EVERY)) return
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  // A folder that says it is not lore (Tomes' own Transcripts/) is skipped
  // with everything below it. The folder the user chose is always read.
  if (dir !== base && entries.some((e) => e.name === NOT_LORE_MARKER_FILENAME)) return
  // Neither is another campaign's folder: what is in it is only that one's.
  if (dir !== base && entries.some((e) => e.name === CAMPAIGN_FOLDER_FILENAME) && (await isCampaignFolder(dir))) return
  for (const entry of entries) {
    // Hidden files (incl. .git, .DS_Store), the marker JSON and the "~$" file
    // Word keeps beside an open document are not lore.
    if (entry.name.startsWith('.') || entry.name.startsWith('~$')) continue
    if (dir === base && entry.name === LORE_MARKER_FILENAME) continue
    const abs = path.join(dir, entry.name)
    const relPath = path.relative(base, abs).split(path.sep).join('/')
    if (entry.isDirectory()) {
      if (!excludeDirs.some((dir) => isWithin(relPath, dir))) yield* walkFiles(abs, base, excludeDirs)
    } else if (entry.isFile()) {
      yield { absPath: abs, relPath }
    }
  }
}

/** The first bytes of the OLE container: an encrypted .docx, or an old .doc
 *  renamed. A readable .docx is a zip and never starts with them. */
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0])

async function startsWithOle(absPath: string): Promise<boolean> {
  const handle = await fs.open(absPath, 'r')
  try {
    const { buffer } = await handle.read(Buffer.alloc(OLE_MAGIC.length), 0, OLE_MAGIC.length, 0)
    return buffer.equals(OLE_MAGIC)
  } finally {
    await handle.close()
  }
}

function problemFor(err: unknown): LoreProblem {
  const { name, message, code } = err as { name?: string; message?: string; code?: unknown }
  if (name === 'PasswordException') return 'locked'
  // Only the file system's errors carry a string code.
  if (typeof code === 'string') return 'unopenable'
  if (/^PDF exceeds/.test(message ?? '')) return 'too-large'
  return 'damaged'
}

/** A file's text, and why it has none when it has none. Read-only. */
async function parseDocument(absPath: string, ext: string): Promise<{ text: string; problem?: LoreProblem }> {
  try {
    if ((await fs.stat(absPath)).size === 0) return { text: '', problem: 'empty' }
    if (ext === '.docx' && (await startsWithOle(absPath))) return { text: '', problem: 'locked' }
    const text = await extractText(absPath, ext)
    // A picture-only Word file converts to image markup and nothing else.
    if (text.replace(/!\[[^\]]*\]\(data:[^)]*\)/g, '').trim()) return { text }
    return { text, problem: text.trim() || ext === '.pdf' || ext === '.docx' ? 'no-text' : 'empty' }
  } catch (err) {
    console.error(`[api/lore/documents] failed to parse ${absPath}:`, err)
    return { text: '', problem: problemFor(err) }
  }
}

export async function loadDocument(
  absPath: string,
): Promise<{ text: string; problem?: LoreProblem; sizeBytes: number; modifiedAt: string } | null> {
  const ext = path.extname(absPath).toLowerCase()
  if (!SUPPORTED_DOC_EXTS.has(ext)) return null
  const stat = await fs.stat(absPath)
  const modifiedAt = stat.mtime.toISOString()
  const cached = docCache.get(absPath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
    return { text: cached.text, problem: cached.problem, sizeBytes: cached.sizeBytes, modifiedAt }
  }
  const { text, problem } = await parseDocument(absPath, ext)
  // A file another program has locked may be readable next time.
  if (problem !== 'unopenable') {
    docCache.set(absPath, { text, problem, mtimeMs: stat.mtimeMs, sizeBytes: stat.size })
  }
  return { text, problem, sizeBytes: stat.size, modifiedAt }
}

/** Walk the lore root and parse every supported document: those that can be
 *  read, sorted by relPath, and by name those that cannot. */
export async function readLoreFolder(
  loreRoot: string,
  excludeDirs: readonly string[] = [],
): Promise<{ documents: LoreDocumentRecord[]; problems: UnreadableLoreFile[] }> {
  const documents: LoreDocumentRecord[] = []
  const problems: UnreadableLoreFile[] = []
  for await (const { absPath, relPath } of walkFiles(loreRoot, loreRoot, excludeDirs)) {
    const ext = path.extname(absPath).toLowerCase()
    if (!SUPPORTED_DOC_EXTS.has(ext)) continue
    const loaded = await loadDocument(absPath)
    if (!loaded) continue
    if (loaded.problem) {
      problems.push({ relPath, problem: loaded.problem })
      continue
    }
    documents.push({
      id: relPath,
      name: path.basename(relPath),
      relPath,
      type: EXT_TO_TYPE[ext],
      text: loaded.text,
      sizeBytes: loaded.sizeBytes,
      modifiedAt: loaded.modifiedAt,
    })
  }
  documents.sort((a, b) => a.relPath.localeCompare(b.relPath))
  problems.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return { documents, problems }
}

/** The readable documents alone. */
export async function listLoreDocuments(
  loreRoot: string,
  excludeDirs: readonly string[] = [],
): Promise<LoreDocumentRecord[]> {
  return (await readLoreFolder(loreRoot, excludeDirs)).documents
}

// Re-export safeResolveInside from validators so existing imports of
// `safeResolveInside` from this module keep working. Single source of
// truth lives in server/platform/validators.ts.
export { safeResolveInside } from '../../../platform/validators.js'
