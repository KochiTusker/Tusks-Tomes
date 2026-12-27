import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'

const { dir } = vi.hoisted(() => ({ dir: { path: '' } }))
vi.mock('env-paths', () => ({
  // Getters: appData asks for its folders when it is imported, before there is one.
  default: () => ({
    get config() { return dir.path },
    get data() { return dir.path },
    get cache() { return dir.path },
  }),
}))
vi.mock('../slog.js', () => ({ slog: () => undefined }))

import { savedFilesRouter } from './savedFiles.js'
import { speakersRouter } from '../../features/corrections/routes/speakers.js'
import { clearKey, loadKeys, setKey, summarize } from '../../features/providers/services/crypto/keyStore.js'
import { writeInputFolder } from '../../features/lore/services/source/inputFolder.js'

let server: Server
let base = ''

beforeAll(async () => {
  dir.path = await fs.mkdtemp(path.join(os.tmpdir(), 'saved-files-'))
  const app = express()
  app.use(express.json())
  app.use('/api/saved-files', savedFilesRouter())
  app.use('/api/speakers', speakersRouter())
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  server.close()
  await fs.rm(dir.path, { recursive: true, force: true })
})
beforeEach(async () => {
  for (const name of await fs.readdir(dir.path)) await fs.rm(path.join(dir.path, name), { recursive: true, force: true })
})

const at = (name: string) => path.join(dir.path, name)
const kept = async (name: string) => (await fs.readdir(dir.path)).filter((f) => f.startsWith(`${name}.damaged-`))
const problems = async () => (await (await fetch(`${base}/api/saved-files`)).json()).problems
const reset = (id: string) => fetch(`${base}/api/saved-files/${id}/reset`, { method: 'POST' })
const putSpeakers = () =>
  fetch(`${base}/api/speakers`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, speakers: [] }),
  })

describe('saved files that cannot be used', () => {
  it('reports nothing on a first start', async () => {
    expect(await problems()).toEqual([])
  })

  it('names a damaged speaker list, refuses to read it, and starts fresh with the old one kept', async () => {
    await fs.writeFile(at('speakers.json'), '{ "speakers": [')
    expect(await problems()).toEqual([{ id: 'speakers', problem: 'damaged' }])
    const read = await fetch(`${base}/api/speakers`)
    expect(read.status).toBe(500)
    expect((await read.json()).error).toContain('speakers.json')
    expect((await reset('speakers')).status).toBe(200)
    expect(await problems()).toEqual([])
    const [copy] = await kept('speakers.json')
    expect(await fs.readFile(at(copy), 'utf8')).toBe('{ "speakers": [')
  })

  it('keeps a damaged speaker list when a save replaces it', async () => {
    await fs.writeFile(at('speakers.json'), 'not json')
    expect((await putSpeakers()).status).toBe(200)
    expect(await kept('speakers.json')).toHaveLength(1)
  })

  it('never saves over a list that will not open', async () => {
    // A folder in its place fails to open for every user, root included.
    await fs.mkdir(at('speakers.json'))
    expect(await problems()).toEqual([{ id: 'speakers', problem: 'unreadable' }])
    const save = await putSpeakers()
    expect(save.status).toBe(500)
    expect((await save.json()).error).toContain('Nothing was changed')
    expect((await reset('speakers')).status).toBe(409)
    expect((await fs.stat(at('speakers.json'))).isDirectory()).toBe(true)
  })

  it('refuses to reset a good file, a file with its own way out, and an unknown name', async () => {
    await fs.writeFile(at('speakers.json'), '{"version":1,"speakers":[]}')
    expect((await reset('speakers')).status).toBe(409)
    await fs.writeFile(at('providers.enc'), 'rubbish')
    expect((await reset('keys')).status).toBe(409)
    expect((await reset('constructor')).status).toBe(404)
    expect(await fs.readFile(at('providers.enc'), 'utf8')).toBe('rubbish')
  })

  it('treats keys that cannot be unlocked as none, and keeps the old file when a new one is saved', async () => {
    const locked = JSON.stringify({ version: 1, iv: 'AAAAAAAAAAAAAAAA', authTag: 'AAAAAAAAAAAAAAAAAAAAAA==', ciphertext: 'AAAA' })
    await fs.writeFile(at('providers.enc'), locked)
    expect((await summarize()).configured).toEqual([])
    expect(await problems()).toEqual([{ id: 'keys', problem: 'damaged' }])
    await setKey('openrouter', 'sk-or-placeholder')
    expect(await loadKeys()).toEqual({ openrouter: 'sk-or-placeholder' })
    expect(await problems()).toEqual([])
    const [copy] = await kept('providers.enc')
    expect(await fs.readFile(at(copy), 'utf8')).toBe(locked)
  })

  it('refuses to change keys whose file will not open', async () => {
    await fs.mkdir(at('providers.enc'))
    await expect(setKey('openrouter', 'x')).rejects.toThrow('Nothing was changed')
    await expect(clearKey('openrouter')).rejects.toThrow('Nothing was changed')
  })

  it('names a damaged Input folder choice and keeps it when another is saved', async () => {
    await fs.writeFile(at('input-folder.json'), '{')
    expect(await problems()).toEqual([{ id: 'inputFolder', problem: 'damaged' }])
    await writeInputFolder({ path: '', name: '', readAt: '' })
    expect(await kept('input-folder.json')).toHaveLength(1)
    expect(await problems()).toEqual([])
  })
})
