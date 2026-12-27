import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'chunk-replies-test-'))
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return { ...actual, chunkRepliesDir: () => path.join(WORK, 'chunk-replies') }
  })
})

afterEach(async () => {
  vi.doUnmock('../../../platform/appData.js')
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true })
})

async function withServer<T>(
  fn: (base: string) => Promise<T>,
  limits?: { maxEntries: number; maxBytes: number },
): Promise<T> {
  const mod = await import('./chunkReplies.js')
  const app = express()
  app.use('/api/chunk-replies', mod.chunkRepliesRouter(limits))
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/chunk-replies`
  try {
    return await fn(base)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const key = (c: string) => c.repeat(64)
const put = (base: string, k: string, text: unknown) =>
  fetch(`${base}/${k}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })

describe('/api/chunk-replies', () => {
  it('saves a reply, serves it back, counts it and forgets it', async () => {
    await withServer(async (base) => {
      expect((await fetch(`${base}/${key('a')}`)).status).toBe(404)
      expect((await put(base, key('a'), 'the answer')).status).toBe(200)
      expect(await (await fetch(`${base}/${key('a')}`)).json()).toEqual({ text: 'the answer' })
      expect(await (await fetch(base)).json()).toEqual({ count: 1, bytes: 10 })
      await fs.writeFile(path.join(WORK, 'chunk-replies', `${key('a')}.txt.abc123.tmp`), 'cut off')
      expect(await (await fetch(base, { method: 'DELETE' })).json()).toEqual({ cleared: 1 })
      expect(await fs.readdir(path.join(WORK, 'chunk-replies'))).toEqual([])
      expect((await fetch(`${base}/${key('a')}`)).status).toBe(404)
    })
  })

  it('answers an empty summary before anything is saved', async () => {
    await withServer(async (base) => {
      expect(await (await fetch(base)).json()).toEqual({ count: 0, bytes: 0 })
    })
  })

  it('refuses a key that is not 64 hex characters, so no file name comes from a request', async () => {
    await withServer(async (base) => {
      for (const bad of ['ABC', key('g'), '..%2F..%2Fsettings']) {
        expect((await fetch(`${base}/${bad}`)).status).toBe(400)
        expect((await put(base, bad, 'x')).status).toBe(400)
      }
      await expect(fs.readdir(path.join(WORK, 'chunk-replies'))).rejects.toThrow()
    })
  })

  it('refuses an empty or non-text reply', async () => {
    await withServer(async (base) => {
      expect((await put(base, key('a'), '')).status).toBe(400)
      expect((await put(base, key('a'), 42)).status).toBe(400)
    })
  })

  it('keeps under its ceiling by removing the least recently used replies', async () => {
    await withServer(
      async (base) => {
        await put(base, key('a'), 'first')
        await put(base, key('b'), 'second')
        // Make the second the least recently used.
        const old = new Date(Date.now() - 60_000)
        await fs.utimes(path.join(WORK, 'chunk-replies', `${key('b')}.txt`), old, old)
        await put(base, key('c'), 'third')
        expect((await fetch(`${base}/${key('a')}`)).status).toBe(200)
        expect((await fetch(`${base}/${key('b')}`)).status).toBe(404)
        expect((await fetch(`${base}/${key('c')}`)).status).toBe(200)
      },
      { maxEntries: 2, maxBytes: 1_000_000 },
    )
  })
})
