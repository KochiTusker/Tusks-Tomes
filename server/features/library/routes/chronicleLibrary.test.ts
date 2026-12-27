// Round-trip + guard tests for the Saved Chronicles library store.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string
/** Stands in for the settings folder: saving a chronicle lists its campaign there. */
let CONFIG: string
/** The lore folder the store sees (a temp dir); null = none. Always a temp dir or null,
 *  so a test run never reads the developer's own chosen or sibling folder. */
let tmpDir: string | null

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'chronlib-test-'))
  CONFIG = await fs.mkdtemp(path.join(tmpdir(), 'chronlib-config-'))
  tmpDir = null
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, chronicleLibraryDir: () => WORK, configDir: () => CONFIG }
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
  await fs.rm(CONFIG, { recursive: true, force: true })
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

const put = (base: string, id: string, body: unknown) =>
  fetch(`${base}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

describe('chronicle-library store', () => {
  it('saves, lists, fetches, updates, and deletes a chronicle', async () => {
    await withServer(async (base) => {
      // Save
      const saveRes = await post(base, {
        campaign: 'The Lantern Road',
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
        campaign: 'The Lantern Road',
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

  it('keeps which file the chronicle was saved to, through an update that does not name it', async () => {
    await withServer(async (base) => {
      const { id } = await (await post(base, { chronicle: 'The party marched.', savedFile: 'Session 1.md', savedFileMark: 'mark-1' })).json()
      const put = (body: unknown) =>
        fetch(`${base}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      await put({ chronicle: 'The party rested.' })
      expect(await (await fetch(`${base}/${id}`)).json()).toMatchObject({ savedFile: 'Session 1.md', savedFileMark: 'mark-1' })
      await put({ savedFile: 'Session 1 (2).md', savedFileMark: 'mark-2' })
      expect(await (await fetch(`${base}/${id}`)).json()).toMatchObject({ savedFile: 'Session 1 (2).md', savedFileMark: 'mark-2' })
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
          campaign: 'The Lantern Road',
          sessionNumber: 24,
          chronicle: 'The party marched at dawn.',
          refusals,
          dmQuestions: [{ id: 'q1', question: 'Who opened the gate?' }],
          dmAnswers: { q1: 'Osagie did.' },
        })
      ).json()
      const afterPost = await (await fetch(`${base}/${saved.id}`)).json()
      expect(afterPost.refusals).toEqual(refusals)
      expect(afterPost.dmQuestions).toEqual([{ id: 'q1', question: 'Who opened the gate?' }])
      expect(afterPost.dmAnswers).toEqual({ q1: 'Osagie did.' })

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
            campaign: 'The Lantern Road',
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
            campaign: 'The Lantern Road',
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

  it('finds sessions by every word asked for, wherever in them it is', async () => {
    await withServer(async (base) => {
      const save = async (body: object) => ((await (await post(base, body)).json()) as { id: string }).id
      const one = await save({
        campaign: 'Campaign-Alpha',
        sessionNumber: 7,
        chronicle: `# The Quiet Bell\n\n${'They walked on. '.repeat(30)}Élan-Gate stood open.\nNobody spoke.`,
        extras: { quotes: [{ kind: 'funny', speaker: 'PC-Beta', line: 'I counted the stones.' }], jests: [], gore: [] },
      })
      const two = await save({ campaign: 'Campaign-Beta', sessionNumber: 1, chronicle: 'A lantern, for 17 gold, 7 of it owed.', groundedTranscript: '(PC-Beta) Who has rope?' })
      const find = async (words: string) =>
        ((await (await fetch(`${base}?find=${encodeURIComponent(words)}`)).json()) as { chronicles: Array<{ id: string; title?: string; found?: string }> }).chronicles

      const gate = await find('elan-gate')
      expect(gate.map((c) => c.id)).toEqual([one])
      expect(gate[0].title).toBe('The Quiet Bell')
      expect(gate[0].found).toMatch(/^…(They |walked |on\. ).*Élan-Gate stood open\. Nobody spoke\.$/)
      expect((await find('STONES campaign-alpha')).map((c) => c.id)).toEqual([one])
      expect((await find('rope')).map((c) => c.id)).toEqual([two])
      expect((await find('lantern stones'))).toEqual([])
      // Only in its name: found, with no words to show. A quote's kind is not a word of it.
      expect(await find('session 7')).toEqual([expect.not.objectContaining({ found: expect.anything() })])
      expect((await find('Campaign-Alpha, session 7')).map((c) => c.id)).toEqual([one])
      expect(await find('funny')).toEqual([])
      expect(await find('   ')).toHaveLength(2)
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

  it('keeps the first transcript when the same session is run again on the same day', async () => {
    tmpDir = await makeLore()
    await withServer(async (base) => {
      const run = { campaign: 'Campaign-Alpha', sessionNumber: 7, chronicle: 'They marched at dawn.' }
      await post(base, { ...run, groundedTranscript: '(Player 1) First reading.' })
      const { id } = await (await post(base, { ...run, groundedTranscript: '(Player 1) Second reading.' })).json()
      const written = async () => {
        const dir = path.join(tmpDir!, 'Transcripts', 'Campaign-Alpha')
        const names = (await fs.readdir(dir)).sort()
        return Promise.all(names.map(async (n) => (await fs.readFile(path.join(dir, n), 'utf8')).split('\n')[2]))
      }
      expect((await written()).sort()).toEqual(['(Player 1) First reading.', '(Player 1) Second reading.'])

      // A repair of the second goes on in the second's own file.
      await put(base, id, { groundedTranscript: '(Player 1) Second, repaired.' })
      expect((await written()).sort()).toEqual(['(Player 1) First reading.', '(Player 1) Second, repaired.'])
    })
  })

  it('leaves a transcript file the user edited or deleted as it is', async () => {
    tmpDir = await makeLore()
    await withServer(async (base) => {
      const groundedTranscript = '(Player 1) We march at dawn.'
      const { id } = await (await post(base, { campaign: 'Campaign-Alpha', sessionNumber: 7, chronicle: 'They marched.', groundedTranscript })).json()
      const dir = path.join(tmpDir!, 'Transcripts', 'Campaign-Alpha')
      const [name] = await fs.readdir(dir)
      const file = path.join(dir, name)
      await fs.writeFile(file, 'my own corrections')
      // The page sends the run's outputs again whenever it is opened.
      await put(base, id, { groundedTranscript })
      expect(await fs.readFile(file, 'utf8')).toBe('my own corrections')
      await put(base, id, { groundedTranscript: '(Player 1) We march at noon.' })
      expect(await fs.readFile(file, 'utf8')).toBe('my own corrections')
      expect(await fs.readdir(dir)).toHaveLength(2)

      await Promise.all((await fs.readdir(dir)).map((n) => fs.rm(path.join(dir, n))))
      await put(base, id, { groundedTranscript: '(Player 1) We march at noon.' })
      expect(await fs.readdir(dir)).toEqual([])
    })
  })

  it('leaves a transcript file two runs share to the other when one is changed', async () => {
    tmpDir = await makeLore()
    await withServer(async (base) => {
      const run = { campaign: 'Campaign-Alpha', sessionNumber: 7, chronicle: 'Text.', groundedTranscript: '(Player 1) As it was.' }
      const first = await (await post(base, run)).json()
      await post(base, run)
      const dir = path.join(tmpDir!, 'Transcripts', 'Campaign-Alpha')
      const files = async () => {
        const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.md')).sort()
        return Promise.all(names.map((n) => fs.readFile(path.join(dir, n), 'utf8')))
      }
      expect(await files()).toHaveLength(1)
      await put(base, first.id, { groundedTranscript: '(Player 1) Put right.' })
      await put(base, first.id, { groundedTranscript: '(Player 1) Put right again.' })
      const texts = (await files()).join()
      expect(await files()).toHaveLength(2)
      expect(texts).toContain('As it was.')
      expect(texts).toContain('Put right again.')
    })
  })

  it('writes a transcript file that could not be written at the next save', async () => {
    tmpDir = await makeLore()
    await withServer(async (base) => {
      // Something in the way of the folder, as a locked or missing drive is.
      await fs.writeFile(path.join(tmpDir!, 'Transcripts'), 'x')
      const rec = await (await post(base, { campaign: 'Campaign-Alpha', sessionNumber: 7, chronicle: 'Text.', groundedTranscript: '(Player 1) Words.' })).json()
      await fs.rm(path.join(tmpDir!, 'Transcripts'))
      await put(base, rec.id, { extras: {} })
      const dir = path.join(tmpDir!, 'Transcripts', 'Campaign-Alpha')
      const [file] = await fs.readdir(dir)
      expect(await fs.readFile(path.join(dir, file), 'utf8')).toContain('Words.')
      // From then on it is the user's to delete.
      await fs.rm(path.join(dir, file))
      await put(base, rec.id, { extras: {} })
      expect(await fs.readdir(dir)).toEqual([])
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

  it('keeps the transcript from before names were corrected, and out of the list', async () => {
    await withServer(async (base) => {
      const saved = await (await post(base, { chronicle: 'Text.', originalTranscript: '(Zuri) We marsh at dawn.' })).json()
      await fetch(`${base}/${saved.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionNumber: 4 }) })
      expect(await (await fetch(`${base}/${saved.id}`)).json()).toMatchObject({ sessionNumber: 4, originalTranscript: '(Zuri) We marsh at dawn.' })
      expect(await (await fetch(base)).text()).not.toContain('marsh')
    })
  })

  it('keeps when it was played, lists it, and lets it be corrected or emptied', async () => {
    await withServer(async (base) => {
      const put = async (id: string, body: unknown) =>
        (await fetch(`${base}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json()
      const saved = await (await post(base, { chronicle: 'They marched.', playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 220 })).json()
      expect((await (await fetch(base)).json()).chronicles[0]).toMatchObject({ playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 220 })

      // Saving other parts leaves it alone, and an unusable value changes nothing.
      expect(await put(saved.id, { extras: {}, playedMinutes: 'long' })).toMatchObject({ playedOn: '2026-11-13', playedMinutes: 220 })
      const emptied = await put(saved.id, { playedOn: '2026-11-14', playedFrom: null })
      expect(emptied).toMatchObject({ playedOn: '2026-11-14', playedMinutes: 220, chronicle: 'They marched.' })
      expect(emptied).not.toHaveProperty('playedFrom')
    })
  })

  it('says how long the newest whole chronicles came out, in numbers only', async () => {
    const said = (n: number) => `[PC-Alpha (Name)] ${'word '.repeat(n)}`
    const story = (n: number) => 'story '.repeat(n)
    await withServer(async (base) => {
      const save = async (body: object) => { await post(base, body); await new Promise((r) => setTimeout(r, 5)) }
      await save({ chronicle: story(900), groundedTranscript: said(1500) })
      await save({ chronicle: story(1000), groundedTranscript: said(2000), refusals: [{ repaired: false }] })
      await save({ chronicle: story(1000) })
      await save({ chronicle: story(20), groundedTranscript: said(20) })
      await save({ chronicle: story(1200), groundedTranscript: said(2000) })
      // The same evening, written again.
      await save({ chronicle: story(1600), groundedTranscript: said(2000) })
      expect(await (await fetch(`${base}/lengths`)).json()).toEqual({
        lengths: [{ spoken: 2000, chronicle: 1600 }, { spoken: 1500, chronicle: 900 }],
      })
    })
  })
})
