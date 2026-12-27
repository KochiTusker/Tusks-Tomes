// Saved chunk replies for "Skip unchanged chunks" (shared/contracts/chunkReplies.ts).
//
// Each {cacheDir}/chunk-replies/{key}.txt is the text a model answered for
// one request. The key is a SHA-256 of the whole request, so it is checked as
// 64 hex characters before it names a file, and a reply can only be read by
// someone who already holds the request it answers.
//
//   GET    /api/chunk-replies        how many are saved and their size
//   GET    /api/chunk-replies/:key   the saved reply, or 404
//   PUT    /api/chunk-replies/:key   save a reply ({ text })
//   DELETE /api/chunk-replies        forget them all (Settings' clear button)
//
// The folder is a cache with a ceiling: past MAX_ENTRIES files or MAX_BYTES,
// the least recently used replies are removed. A read marks a reply as used.

import express, { type Router } from 'express'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { chunkRepliesDir, writeFileAtomic } from '../../../platform/appData.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import {
  MAX_CHUNK_REPLY_CHARS,
  isChunkReplyKey,
  type ChunkRepliesSummary,
} from '../../../../shared/contracts/chunkReplies.js'

/** About two hundred runs of a long session: far more than a re-run needs. */
const MAX_ENTRIES = 4000
const MAX_BYTES = 64 * 1024 * 1024

const fileOf = (key: string) => path.join(chunkRepliesDir(), `${key}.txt`)

type Entry = { file: string; bytes: number; usedMs: number }

async function listEntries(): Promise<Entry[]> {
  let names: string[]
  try {
    names = await fs.readdir(chunkRepliesDir())
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const entries: Entry[] = []
  for (const name of names) {
    if (!name.endsWith('.txt') || !isChunkReplyKey(name.slice(0, -4))) continue
    const file = path.join(chunkRepliesDir(), name)
    const st = await fs.stat(file).catch(() => null)
    if (st?.isFile()) entries.push({ file, bytes: st.size, usedMs: st.mtimeMs })
  }
  return entries
}

type Limits = { maxEntries: number; maxBytes: number }

/** Remove the least recently used replies until both ceilings hold. */
async function prune({ maxEntries, maxBytes }: Limits): Promise<void> {
  const entries = await listEntries()
  let bytes = entries.reduce((n, e) => n + e.bytes, 0)
  let count = entries.length
  if (count <= maxEntries && bytes <= maxBytes) return
  entries.sort((a, b) => a.usedMs - b.usedMs)
  for (const e of entries) {
    if (count <= maxEntries && bytes <= maxBytes) break
    await fs.unlink(e.file).catch(() => undefined)
    count--
    bytes -= e.bytes
  }
}

export function chunkRepliesRouter(
  limits: Limits = { maxEntries: MAX_ENTRIES, maxBytes: MAX_BYTES },
): Router {
  const router = express.Router()
  // A reply's JSON body: the text plus quoting, well under twice its size.
  const jsonParser = express.json({ limit: `${MAX_CHUNK_REPLY_CHARS * 2}b` })

  router.get('/', asyncRoute('api/chunk-replies GET', async (_req, res) => {
    const entries = await listEntries()
    const summary: ChunkRepliesSummary = {
      count: entries.length,
      bytes: entries.reduce((n, e) => n + e.bytes, 0),
    }
    res.json(summary)
  }))

  router.get('/:key', asyncRoute('api/chunk-replies GET :key', async (req, res) => {
    const key = req.params.key
    if (!isChunkReplyKey(key)) {
      res.status(400).json({ error: 'invalid key' })
      return
    }
    let text: string
    try {
      text = await fs.readFile(fileOf(key), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        res.status(404).json({ error: 'not found' })
        return
      }
      throw err
    }
    // Mark it used, so pruning removes the replies no run has asked for.
    const now = new Date()
    await fs.utimes(fileOf(key), now, now).catch(() => undefined)
    res.json({ text })
  }))

  router.put('/:key', jsonParser, asyncRoute('api/chunk-replies PUT', async (req, res) => {
    const key = req.params.key
    if (!isChunkReplyKey(key)) {
      res.status(400).json({ error: 'invalid key' })
      return
    }
    const text = (req.body as { text?: unknown } | undefined)?.text
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_CHUNK_REPLY_CHARS) {
      res.status(400).json({ error: 'text must be a non-empty string within the size limit' })
      return
    }
    await writeFileAtomic(fileOf(key), text)
    await prune(limits)
    res.json({ ok: true })
  }))

  router.delete('/', asyncRoute('api/chunk-replies DELETE', async (_req, res) => {
    const entries = await listEntries()
    for (const e of entries) await fs.unlink(e.file).catch(() => undefined)
    // A save cut off by a crash leaves its temp file behind; forget those too.
    const names = await fs.readdir(chunkRepliesDir()).catch(() => [] as string[])
    for (const name of names.filter((n) => n.endsWith('.tmp'))) {
      await fs.unlink(path.join(chunkRepliesDir(), name)).catch(() => undefined)
    }
    res.json({ cleared: entries.length })
  }))

  return router
}
