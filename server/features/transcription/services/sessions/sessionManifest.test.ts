// A recording whose record was cut short or edited is still listed, with every
// part a reader counts on: one of them must not stop the page from opening.
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ root: '' }))
vi.mock('../../../../platform/appData.js', async (original) => ({
  ...(await original<typeof import('../../../../platform/appData.js')>()),
  sessionsRoot: () => at.root,
}))
const { initManifest, listSessions, readManifest } = await import('./sessionManifest.js')

beforeEach(async () => {
  at.root = await fs.mkdtemp(path.join(os.tmpdir(), 'tomes-manifest-'))
})
afterEach(() => fs.rm(at.root, { recursive: true, force: true }))

async function saved(id: string, text: string) {
  await fs.mkdir(path.join(at.root, id))
  await fs.writeFile(path.join(at.root, id, 'manifest.json'), text)
}

it('a record with parts missing is listed with those parts empty', async () => {
  await saved('s1', '{"sessionId":"s1"}')
  await saved('s2', '{"sessionId":"s2","participants":null,"processing":{"sbvPath":"s2.sbv"}}')
  const listed = await listSessions()
  expect(listed.map((m) => [m.sessionId, m.participants, m.processing]).sort()).toEqual([
    ['s1', [], { transcribedAt: null, sbvPath: null }],
    ['s2', [], { transcribedAt: null, sbvPath: 's2.sbv' }],
  ])
})

it('a record that is not a record at all is left out', async () => {
  await saved('s1', '[]')
  await saved('s2', '"text"')
  expect(await listSessions()).toEqual([])
})

it('a whole record is read exactly as it was saved', async () => {
  const made = await initManifest({ sessionId: 's1', guildId: 'g', voiceChannelId: 'v', voiceChannelName: 'Table', startedAt: '2026-01-01T12:00:00.000Z' })
  expect(await readManifest('s1')).toEqual(made)
})
