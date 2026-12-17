// Round-trip + guard tests for the Saved Chronicles library store.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string
/** The lore folder the store sees (a temp dir); null = none. Always a temp dir or null,
 *  so a test run never reads the developer's own chosen or sibling folder. */
let tmpDir: string | null

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'chronlib-test-'))
  tmpDir = null
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, chronicleLibraryDir: () => WORK }
  })
  vi.doMock('../../../platform/loreRoot.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/loreRoot')>('../../../platform/loreRoot.js')
    return {
      ...actual,
      resolveLoreRoot: async () =>
        tmpDir ? { root: tmpDir, source: 'chosen' as const, notes: [] } : { root: null, source: 'none' as const, notes: [] },
    }
  })
})

afterEach(async () => {
  vi.doUnmock('../../../platform/appData.js')
  vi.doUnmock('../../../platform/loreRoot.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true })
})

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const mod = await import('./chronicleLibrary.js')
  const app = express()
  app.use(express.json())
  app.use('/api/chronicle-library', mod.chronicleLibraryRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${addr.port}/api/chronicle-library`
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const post = (base: string, body: unknown) =>
  fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

describe('chronicle-library store', () => {
  it('saves, lists, fetches, updates, and deletes a chronicle', async () => {
    await withServer(async (base) => {
      // Save
      const saveRes = await post(base, {
        campaign: 'Too Many Bruisers',
        sessionNumber: 24,
        provider: 'claudeCode',
        chronicle: 'The party marched at dawn. ' .repeat(5),
      })
      expect(saveRes.status).toBe(201)
      const saved = await saveRes.json()
      expect(saved.id).toBeTruthy()
      expect(saved.createdAt).toBeTruthy()

      // List (summary, no heavy content)
      const list = await (await fetch(base)).json()
      expect(list.chronicles).toHaveLength(1)
      expect(list.chronicles[0]).toMatchObject({
        id: saved.id,
        campaign: 'Too Many Bruisers',
        sessionNumber: 24,
        provider: 'claudeCode',
        hasExtras: false,
        hasCondensed: false,
      })
      expect(list.chronicles[0].wordCount).toBeGreaterThan(0)

      // Update — add extras
      const upd = await fetch(`${base}/${saved.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extras: { quotes: ['ha'], jests: [], gore: [] } }),
      })
      expect(upd.status).toBe(200)

      // Fetch full — extras present, chronicle intact
      const full = await (await fetch(`${base}/${saved.id}`)).json()
      expect(full.extras).toEqual({ quotes: ['ha'], jests: [], gore: [] })
      expect(full.chronicle).toContain('marched at dawn')

      // Delete
      expect((await fetch(`${base}/${saved.id}`, { method: 'DELETE' })).status).toBe(200)
      expect((await fetch(`${base}/${saved.id}`)).status).toBe(404)
      expect((await (await fetch(base)).json()).chronicles).toHaveLength(0)
    })
  })

  it('round-trips the refusal manifest + dmQuestions/dmAnswers on POST and PUT', async () => {
    await withServer(async (base) => {
      const refusals = [
        {
          id: 'r-1',
          phase: 'phase2_audit',
          chunkIndex: 3,
          totalChunks: 13,
          sourceSpan: 'grounded span text',
          refusedText: "I can't help with that.",
          marker: '',
          chunkSizeChars: 40000,
          repaired: false,
          createdAt: '2026-06-04T00:00:00.000Z',
        },
      ]
      // POST carries the manifest + context snapshots.
      const saved = await (
        await post(base, {
          campaign: 'Too Many Bruisers',
          sessionNumber: 24,
          chronicle: 'The party marched at dawn.',
          refusals,
          dmQuestions: [{ id: 'q1', question: 'Who opened the gate?' }],
          dmAnswers: { q1: 'Ingrid did.' },
        })
      ).json()
      const afterPost = await (await fetch(`${base}/${saved.id}`)).json()
      expect(afterPost.refusals).toEqual(refusals)
      expect(afterPost.dmQuestions).toEqual([{ id: 'q1', question: 'Who opened the gate?' }])
      expect(afterPost.dmAnswers).toEqual({ q1: 'Ingrid did.' })

      // PUT flips the refusal to repaired; untouched fields persist.
      const repaired = [{ ...refusals[0], repaired: true }]
      const upd = await fetch(`${base}/${saved.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refusals: repaired }),
      })
      expect(upd.status).toBe(200)
      const afterPut = await (await fetch(`${base}/${saved.id}`)).json()
      expect(afterPut.refusals[0].repaired).toBe(true)
      // dmQuestions untouched by the PUT (merge keeps existing).
      expect(afterPut.dmQuestions).toEqual([{ id: 'q1', question: 'Who opened the gate?' }])
    })
  })

  // The Saved Chronicles list uses these two flags to decide whether a row is
  // offered at all and what a reforge of it could do. They therefore have to be
  // derivable from the summary alone — discovering them by fetching each full
  // record would mean pulling every transcript to render a list.
  it('reports transcript/chronicle presence in the list summary', async () => {
    await withServer(async (base) => {
      const withTranscript = await (
        await fetch(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaign: 'Too Many Bruisers',
            sessionNumber: 30,
            chronicle: 'They marched at dawn.',
            groundedTranscript: '(Zuri) We march at dawn.',
          }),
        })
      ).json()

      // Whitespace is not a transcript — a blank string must not advertise a
      // source a reforge cannot actually use.
      const blankTranscript = await (
        await fetch(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaign: 'Too Many Bruisers',
            sessionNumber: 31,
            chronicle: 'They marched at dusk.',
            groundedTranscript: '   \n  ',
          }),
        })
      ).json()

      const list = await (await fetch(base)).json()
      const byId = Object.fromEntries(
        list.chronicles.map((c: { id: string }) => [c.id, c]),
      )
      expect(byId[withTranscript.id]).toMatchObject({
        hasGroundedTranscript: true,
        hasChronicle: true,
      })
      expect(byId[blankTranscript.id]).toMatchObject({
        hasGroundedTranscript: false,
        hasChronicle: true,
      })
    })
  })

  it('rejects a save with no chronicle text (400)', async () => {
    await withServer(async (base) => {
      expect((await post(base, { campaign: 'x', sessionNumber: 1, chronicle: '   ' })).status).toBe(400)
    })
  })

  it('rejects an id that fails the safe-id regex (path-traversal guard)', async () => {
    await withServer(async (base) => {
      // A '.' is disallowed by ID_RE → rejected with 400 before any fs
      // access. (Using a dotted id rather than '..' since the URL parser
      // would collapse '..' before the request is even sent.)
      expect((await fetch(`${base}/bad.id`)).status).toBe(400)
      expect((await fetch(`${base}/has.dot`, { method: 'DELETE' })).status).toBe(400)
    })
  })
})

describe('chronicle-library with a Tusk\'s Lore folder', () => {
  async function makeLore(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'chronlib-lore-'))
    await fs.writeFile(path.join(dir, 'tusks-lore.json'), JSON.stringify({ version: 1, createdAt: '' }))
    return dir
  }

  it('keeps the library inside the lore folder and moves existing records there', async () => {
    // A record saved before any lore folder existed.
    await fs.writeFile(
      path.join(WORK, 'old-record.json'),
      JSON.stringify({ id: 'old-record', createdAt: '2026-01-01T00:00:00.000Z', campaign: 'PC-Alpha Saga', sessionNumber: 1, chronicle: 'Old.' }),
    )
    tmpDir = await makeLore()
    await withServer(async (base) => {
      const list = await (await fetch(base)).json()
      expect(list.chronicles.map((c: { id: string }) => c.id)).toEqual(['old-record'])
      const saved = await (await post(base, { campaign: 'PC-Alpha Saga', sessionNumber: 2, chronicle: 'New.' })).json()
      const libDir = path.join(tmpDir!, '.tomes', 'chronicle-library')
      expect((await fs.readdir(libDir)).sort()).toEqual([`${saved.id}.json`, 'old-record.json'].sort())
    })
    // Moved, not copied: nothing is left behind in the data directory.
    expect(await fs.readdir(WORK)).toEqual([])
  })

  it('never overwrites a lore-folder record that differs from the one being moved', async () => {
    tmpDir = await makeLore()
    const libDir = path.join(tmpDir, '.tomes', 'chronicle-library')
    await fs.mkdir(libDir, { recursive: true })
    await fs.writeFile(path.join(libDir, 'same-id.json'), '{"id":"same-id","chronicle":"lore copy"}')
    await fs.writeFile(path.join(WORK, 'same-id.json'), '{"id":"same-id","chronicle":"data-dir copy"}')
    await withServer(async (base) => {
      await fetch(base)
    })
    expect(await fs.readFile(path.join(libDir, 'same-id.json'), 'utf8')).toContain('lore copy')
    expect(await fs.readFile(path.join(WORK, 'same-id.json'), 'utf8')).toContain('data-dir copy')
  })

  it('writes the cleaned transcript beside, not among, the chronicles', async () => {
    tmpDir = await makeLore()
    await withServer(async (base) => {
      const saved = await (
        await post(base, {
          campaign: 'PC-Alpha Saga',
          sessionNumber: 7,
          chronicle: 'They marched at dawn.',
          groundedTranscript: '(Zuri) We march at dawn.',
        })
      ).json()
      const date = String(saved.createdAt).slice(0, 10)
      const file = path.join(tmpDir!, 'Transcripts', 'PC-Alpha Saga', `Session-07-${date}-transcript.md`)
      const text = await fs.readFile(file, 'utf8')
      expect(text).toContain('# PC-Alpha Saga: Session 7 (cleaned transcript)')
      expect(text).toContain('(Zuri) We march at dawn.')
      // Marked so a lore indexer leaves raw transcripts out of the corpus.
      await expect(fs.access(path.join(tmpDir!, 'Transcripts', '.tusks-not-lore'))).resolves.toBeUndefined()

      // A later PUT carrying a repaired transcript rewrites the same file.
      await fetch(`${base}/${saved.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groundedTranscript: '(Zuri) We march at noon.' }),
      })
      expect(await fs.readFile(file, 'utf8')).toContain('We march at noon.')
    })
  })

  it('writes no transcript file without a lore folder', async () => {
    await withServer(async (base) => {
      const res = await post(base, {
        campaign: 'PC-Alpha Saga',
        sessionNumber: 7,
        chronicle: 'They marched at dawn.',
        groundedTranscript: '(Zuri) We march at dawn.',
      })
      expect(res.status).toBe(201)
    })
    expect((await fs.readdir(WORK)).every((n) => n.endsWith('.json'))).toBe(true)
  })
})
