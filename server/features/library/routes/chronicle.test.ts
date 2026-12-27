// Tests for POST /api/chronicle/docx — the browser-download Word export. It
// reuses the shared renderer, so this focuses on the HTTP contract: validation
// + that a real .docx (zip) is streamed back with download headers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chronicleRouter, sessionFileName } from './chronicle.js'

describe('sessionFileName', () => {
  it('names the file after the campaign and session only', () => {
    expect(sessionFileName('Campaign-Alpha', 12)).toBe('Campaign-Alpha - Session 12.md')
  })

  it('gives a variant its own file so it never overwrites the session export', () => {
    expect(sessionFileName('Campaign-Alpha', 12, 'reforge-2')).toBe('Campaign-Alpha - Session 12 - reforge-2.md')
  })

  it('keeps the part of a session between two others', () => {
    expect(sessionFileName('Campaign-Beta', 3.5)).toBe('Campaign-Beta - Session 3.5.md')
  })

  it('is one a disk takes, however long or odd the name', () => {
    const long = sessionFileName('長'.repeat(200), 12, 'reforge-gemini-2026-12-01-10-00-00')
    expect(long).toMatch(/^長+ - Session 12 - reforge-gemini-2026-12-01-10-00-00\.md$/)
    expect(Buffer.byteLength(long)).toBeLessThan(240)
    expect(sessionFileName('a'.repeat(200), 12)).toBe(`${'a'.repeat(200)} - Session 12.md`)
    expect(sessionFileName('..', 1)).toBe('Campaign - Session 1.md')
  })
})

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = express()
  app.use(express.json({ limit: '20mb' }))
  app.use('/api/chronicle', chronicleRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${addr.port}/api/chronicle`
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const postDocx = (base: string, body: unknown) =>
  fetch(`${base}/docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('POST /api/chronicle/docx', () => {
  it('streams a .docx with download headers for a valid request', async () => {
    await withServer(async (base) => {
      const res = await postDocx(base, {
        campaign: 'The Lantern Road',
        sessionNumber: 24,
        chronicle: 'The party marched at dawn.',
        extras: { jests: [], gore: [], quotes: [] },
        condensed: { narrative: 'A tight recap.', bulletPoints: ['They marched.'] },
        mode: 'full',
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('wordprocessingml.document')
      expect(res.headers.get('content-disposition')).toContain('.docx')
      const buf = Buffer.from(await res.arrayBuffer())
      // .docx is a zip — the OOXML container starts with the PK signature.
      expect(buf.length).toBeGreaterThan(0)
      expect(buf.subarray(0, 2).toString('latin1')).toBe('PK')
    })
  })

  it('is downloaded for a campaign named in any alphabet, and between two sessions', async () => {
    await withServer(async (base) => {
      const res = await postDocx(base, { campaign: '長い道', sessionNumber: 1.5, chronicle: 'The party rests.', mode: 'condensed' })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent('長い道')}-session-1.5-condensed.docx`)
    })
  })

  it('rejects a request with no chronicle', async () => {
    await withServer(async (base) => {
      const res = await postDocx(base, { campaign: 'x', sessionNumber: 1, chronicle: '   ' })
      expect(res.status).toBe(400)
    })
  })
})

// POST /save writes under <repo root>/Sessions. The fs calls are stubbed to fail the way the
// OS does (ENOSPC, EACCES); the route must answer a readable error, never "ok".
describe('POST /api/chronicle/save — the disk refuses the write', () => {
  let ROOT: string

  beforeEach(async () => {
    ROOT = await fs.mkdtemp(path.join(tmpdir(), 'chronicle-save-'))
    vi.resetModules()
    // Point the repo root at a temp tree so a test never writes into the checkout.
    vi.doMock('../../../platform/repoRoot.js', () => ({ repoRoot: () => ROOT }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.doUnmock('../../../platform/repoRoot.js')
    vi.resetModules()
    await fs.rm(ROOT, { recursive: true, force: true })
  })

  async function withSaveServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
    const mod = await import('./chronicle.js')
    const app = express()
    app.use(express.json())
    app.use('/api/chronicle', mod.chronicleRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const { port } = server.address() as AddressInfo
      return await fn(`http://127.0.0.1:${port}/api/chronicle`)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  const save = (base: string, content = '# Chapter\n\nPC-Alpha rests.', ownPath?: string, ownMark?: string) =>
    fetch(`${base}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaign: 'Campaign-Alpha', sessionNumber: 3, content, ownPath, ownMark }),
    })

  const fsError = (code: string, message: string) => Object.assign(new Error(`${code}: ${message}`), { code })
  const sessionDir = () => path.join(ROOT, 'Sessions', 'Campaign-Alpha')
  const finalFile = () => path.join(sessionDir(), 'Campaign-Alpha - Session 3.md')

  it('keeps both of two chronicles saved under one name at the same moment', async () => {
    await withSaveServer(async (base) => {
      await Promise.all([save(base, 'First run.'), save(base, 'Second run.')])
      const texts = await Promise.all((await fs.readdir(sessionDir())).map((f) => fs.readFile(path.join(sessionDir(), f), 'utf8')))
      expect(texts.sort()).toEqual(['First run.', 'Second run.'])
    })
  })

  it('writes the chronicle and answers its path when the disk is healthy', async () => {
    await withSaveServer(async (base) => {
      const res = await save(base)
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ ok: true, path: 'Sessions/Campaign-Alpha/Campaign-Alpha - Session 3.md' })
    })
    expect(await fs.readFile(finalFile(), 'utf8')).toBe('# Chapter\n\nPC-Alpha rests.')
  })

  it('writes over the file this run wrote before, and never over another run\'s', async () => {
    const answer = async (res: Response) => {
      const { path, keptOther } = (await res.clone().json()) as { path: string; keptOther: boolean }
      return { file: path.split('/').at(-1), path, keptOther }
    }
    const mark = async (res: Response) => ((await res.clone().json()) as { mark: string }).mark
    await withSaveServer(async (base) => {
      const firstSave = await save(base, 'one')
      const first = await answer(firstSave)
      expect(first).toMatchObject({ file: 'Campaign-Alpha - Session 3.md', keptOther: false })
      // The same run again: with extras added, and unchanged after a reload.
      expect(await answer(await save(base, 'one, longer', first.path, await mark(firstSave)))).toEqual(first)
      expect(await answer(await save(base, 'one, longer'))).toEqual(first)
      // Another run of the same session.
      const secondSave = await save(base, 'two')
      const second = await answer(secondSave)
      expect(second).toMatchObject({ file: 'Campaign-Alpha - Session 3 (2).md', keptOther: true })
      expect(await answer(await save(base, 'two, longer', second.path, await mark(secondSave)))).toEqual({ ...second, keptOther: false })
      expect(await answer(await save(base, 'three'))).toMatchObject({ file: 'Campaign-Alpha - Session 3 (3).md' })
      // A path that is not one of this chronicle's names is ignored.
      await fs.writeFile(path.join(ROOT, 'notes.md'), 'mine')
      expect(await answer(await save(base, 'four', 'notes.md'))).toMatchObject({ file: 'Campaign-Alpha - Session 3 (4).md' })
      expect(await answer(await save(base, 'five', 'Sessions/Campaign-Beta/Campaign-Beta - Session 1.md'))).toMatchObject({
        file: 'Campaign-Alpha - Session 3 (5).md',
      })
    })
    expect(await fs.readFile(path.join(ROOT, 'notes.md'), 'utf8')).toBe('mine')
    expect(await fs.readFile(finalFile(), 'utf8')).toBe('one, longer')
    expect(await fs.readFile(path.join(sessionDir(), 'Campaign-Alpha - Session 3 (2).md'), 'utf8')).toBe('two, longer')
  })

  it('never writes over its own file once the user has edited it', async () => {
    type Answer = { path: string; mark: string; unchanged: boolean; keptOther: boolean }
    const send = async (...args: Parameters<typeof save>) => (await (await save(...args)).json()) as Answer
    await withSaveServer(async (base) => {
      const first = await send(base, 'one')
      expect(first.unchanged).toBe(false)
      await fs.writeFile(finalFile(), 'one, with a name put right')
      // The page was only opened again: nothing new to save.
      expect(await send(base, 'one', first.path, first.mark)).toEqual({ ...first, unchanged: true })
      expect(await fs.readFile(finalFile(), 'utf8')).toBe('one, with a name put right')
      // Extras were added since, so there is: it goes beside the edited file.
      const beside = await send(base, 'one, longer', first.path, first.mark)
      expect(beside).toMatchObject({ path: expect.stringContaining('Session 3 (2).md'), keptOther: true })
      expect(await fs.readFile(finalFile(), 'utf8')).toBe('one, with a name put right')
      // A file the user threw away is written again only when there is more to save.
      await fs.rm(path.join(sessionDir(), 'Campaign-Alpha - Session 3 (2).md'))
      expect((await send(base, 'one, longer', beside.path, beside.mark)).unchanged).toBe(true)
      expect(await fs.readdir(sessionDir())).toEqual(['Campaign-Alpha - Session 3.md'])
      expect((await send(base, 'one, longest', beside.path, beside.mark)).path).toBe(beside.path)
    })
  })

  it('keeps an edited file whose run was saved before saves had marks', async () => {
    await withSaveServer(async (base) => {
      const { path: own } = (await (await save(base, 'one')).json()) as { path: string }
      await fs.writeFile(finalFile(), 'edited')
      expect(await (await save(base, 'one', own)).json()).toMatchObject({ keptOther: true })
    })
    expect(await fs.readFile(finalFile(), 'utf8')).toBe('edited')
  })

  it('answers 500 with the disk-full message, and writes no chronicle, when the disk is full (ENOSPC)', async () => {
    vi.spyOn(fs, 'writeFile').mockRejectedValueOnce(fsError('ENOSPC', 'no space left on device, write'))
    await withSaveServer(async (base) => {
      const res = await save(base)
      expect(res.status).toBe(500)
      const body = (await res.json()) as { ok?: boolean; error: string }
      expect(body.ok).toBeUndefined()
      expect(body.error).toBe('The disk is full. Free some space, then try again.')
    })
    await expect(fs.access(finalFile())).rejects.toThrow()
  })

  it('answers 500 with the permission message when the folder cannot be created (EACCES)', async () => {
    vi.spyOn(fs, 'mkdir').mockRejectedValueOnce(fsError('EACCES', "permission denied, mkdir 'Sessions'"))
    await withSaveServer(async (base) => {
      const res = await save(base)
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: "EACCES: permission denied, mkdir 'Sessions'" })
    })
    await expect(fs.access(finalFile())).rejects.toThrow()
  })

  it('answers 500 and keeps an earlier export intact when the final rename is refused (EACCES)', async () => {
    await withSaveServer(async (base) => {
      expect((await save(base)).status).toBe(200) // the earlier export
    })
    // A refused rename stays refused: a one-off EACCES is retried on Windows.
    vi.spyOn(fs, 'rename').mockRejectedValue(fsError('EACCES', 'permission denied, rename'))
    await withSaveServer(async (base) => {
      const res = await save(base, 'a newer draft')
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'EACCES: permission denied, rename' })
    })
    expect(await fs.readFile(finalFile(), 'utf8')).toBe('# Chapter\n\nPC-Alpha rests.')
  })

  it('leaves no .tmp file behind after a refused rename', async () => {
    // A refused rename stays refused: a one-off EACCES is retried on Windows.
    vi.spyOn(fs, 'rename').mockRejectedValue(fsError('EACCES', 'permission denied, rename'))
    await withSaveServer(async (base) => {
      expect((await save(base)).status).toBe(500)
    })
    expect((await fs.readdir(sessionDir())).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })
})
