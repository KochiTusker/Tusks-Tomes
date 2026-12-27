// Characterises POST /api/lore/save-chronicle: the .docx lands in
// <lore>/Sessions/<campaign>/ through an atomic write.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import AdmZip from 'adm-zip'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

let WORK: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(os.tmpdir(), 'lore-route-test-'))
  await fs.mkdir(path.join(WORK, 'lore'), { recursive: true })
  process.env.TUSKS_LORE_DIR = path.join(WORK, 'lore')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  delete process.env.TUSKS_LORE_DIR
  vi.restoreAllMocks()
  await fs.rm(WORK, { recursive: true, force: true })
})

describe('POST /api/lore/save-chronicle', () => {
  it('never replaces a Word file that differs, and does not pile up the same one', async () => {
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use(express.json({ limit: '20mb' }))
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lore/save-chronicle`
    const save = async (chronicle: string, campaign = 'Campaign-Alpha', sessionNumber = 3) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ campaign, sessionNumber, chronicle }),
      })
      expect(res.status).toBe(200)
      return ((await res.json()) as { written: string }).written
    }
    try {
      const first = await save('PC-Alpha rests.')
      expect(await save('PC-Alpha rests.'), 'the same chronicle again').toBe(first)

      // Someone edits it in Word: any file whose text is not this chronicle's.
      const zip = new AdmZip(first)
      zip.updateFile('word/document.xml', Buffer.from(zip.readAsText('word/document.xml').replace('rests', 'sleeps')))
      zip.writeZip(first)
      const edited = await fs.readFile(first)

      const second = await save('PC-Alpha rests.')
      expect(path.basename(second)).toBe(path.basename(first).replace('.docx', ' (2).docx'))
      expect((await fs.readFile(first)).equals(edited)).toBe(true)

      // Names no disk takes as they are, and a session between two others.
      const places = await Promise.all(['長'.repeat(200), '..', 'CON'].map((name) => save('PC-Alpha rests.', name, 1.5)))
      expect(places.map((p) => path.basename(path.dirname(p)))).toEqual(['長'.repeat(85), 'Campaign', 'Campaign CON'])
      expect(path.basename(places[0])).toMatch(/^Session-01\.5-\d{4}-\d{2}-\d{2}-full\.docx$/)

      // Two at once, both new: neither takes the other's name.
      const both = await Promise.all([save('PC-Beta wakes.'), save('PC-Gamma wakes.')])
      expect(new Set(both).size).toBe(2)
      // One that is no Word file at all is left alone too.
      await fs.writeFile(second, 'not a zip')
      await save('PC-Alpha rests.')
      expect(await fs.readFile(second, 'utf8')).toBe('not a zip')
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('writes a .docx into Sessions/<campaign>/ and leaves no .tmp file', async () => {
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use(express.json({ limit: '20mb' }))
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/lore`
    try {
      const res = await fetch(`${base}/save-chronicle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ campaign: 'Campaign-Alpha', sessionNumber: 3, chronicle: '# Chapter\n\nPC-Alpha rests.' }),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; written: string }
      expect(body.ok).toBe(true)
      const bytes = await fs.readFile(body.written)
      expect(bytes.subarray(0, 2).toString()).toBe('PK')
      expect((await fs.readdir(path.dirname(body.written))).filter((n) => n.endsWith('.tmp'))).toEqual([])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
