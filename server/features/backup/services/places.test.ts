// What Tomes puts in a backup, tried on a whole made-up installation: every
// stored file is either in it or left out on purpose, and no key ever is.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackupPoint, BackupStatus } from '../../../../shared/contracts/backup.js'
import { repoRoot } from '../../../platform/repoRoot.js'

let work: string
let server: Server | undefined
let base: string
const SECRET = 'made-up secret'

/** Load the app's own list with its storage under `<work>/<computer>`. */
async function open(computer: string): Promise<void> {
  server?.close()
  vi.resetModules()
  const real = await vi.importActual<typeof import('../../../platform/appData.js')>('../../../platform/appData.js')
  const dir = (kind: string) => () => path.join(work, computer, kind)
  const [config, data, cache] = ['config', 'data', 'cache'].map(dir)
  const file = (name: string) => () => path.join(config(), name)
  vi.doMock('../../../platform/appData.js', () => ({
    ...real,
    configDir: config,
    dataDir: data,
    cacheDir: cache,
    glossaryFile: file('glossary.json'),
    speakersFile: file('speakers.json'),
    personasFile: file('personas.json'),
    settingsFile: file('settings.json'),
    routingFile: file('routing.json'),
    profilesFile: file('profiles.json'),
    runsDir: file('runs'),
    runJobsDir: file('run-jobs'),
    sessionsRoot: () => process.env.TUSKS_SESSIONS_DIR || path.join(data(), 'sessions'),
    sessionLedgersDir: () => path.join(data(), 'session-ledgers'),
    sessionFactsDir: () => path.join(data(), 'session-facts'),
    sessionRollsDir: () => path.join(data(), 'session-rolls'),
    chronicleLibraryDir: () => path.join(data(), 'chronicle-library'),
  }))
  await write(`${computer}/program/package.json`, { version: '1.0.0' })
  vi.doMock('../../../platform/repoRoot.js', () => ({ repoRoot: () => path.join(work, computer, 'program') }))
  const { backupRouter } = await import('../index.js')
  const app = express().use('/api/backup', backupRouter())
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/backup`
}

const write = async (rel: string, body: unknown): Promise<void> => {
  const file = path.join(work, rel)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, typeof body === 'string' ? body : JSON.stringify(body))
}
const readJson = async (rel: string) => JSON.parse(await fs.readFile(path.join(work, rel), 'utf8'))

async function call(route: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(base + route, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}

/** Start a job and wait for how it ended. */
async function run(route: string, body: unknown = {}) {
  expect((await call(route, body)).status).toBe(202)
  return vi.waitFor(async () => {
    const status = (await call('/status')).body as unknown as BackupStatus
    expect(status.running).toBeNull()
    return status
  }, 5000)
}

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-places-'))
  vi.stubEnv('TUSKS_LORE_DIR', path.join(work, 'picked'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  await fs.mkdir(path.join(work, 'picked'))
  // A used installation.
  await write('pc/config/providers.enc', SECRET)
  await write('pc/config/.salt', SECRET)
  await write('pc/config/whisper-cpp.json', { binaryPath: '/programs/whisper' })
  await write('pc/config/diagnostics.log', SECRET)
  await write('pc/config/settings.json', { reassembleQuotes: true })
  await write('pc/config/routing.json', { version: 1 })
  await write('pc/config/profiles.json', { version: 1 })
  await write('pc/config/transcription-engine.json', { version: 1 })
  await write('pc/config/glossary.json', { version: 1, safeReplacements: [{ from: 'aa', to: 'PC-Alpha' }], contextualHints: [] })
  await write('pc/config/speakers.json', { version: 1, speakers: [{ discordUserId: '1', playerName: 'P', characterName: 'PC-Alpha' }] })
  await write('pc/config/personas.json', { selectedId: null, personas: [{ id: 'p1', name: 'Voice', prompts: { a: '1' } }] })
  await write('pc/config/runs/run-1.json', { runId: 'run-1', paused: true })
  await write('pc/config/run-jobs/job-1/run.json', { id: 'job-1', run: { id: 'job-1' }, state: 'done' })
  await write('pc/program/Sessions/Campaign-Alpha/Session-01.md', 'saved by hand')
  await write('pc/data/sessions/s1/manifest.json', { sessionId: 's1' })
  await write('pc/data/sessions/s1/audio/1/track.flac', 'audio')
  await write('pc/data/sessions/s1/loudness.json', { cache: true })
  await write('pc/data/session-ledgers/abc/session-1.json', { lines: ['x'] })
  await write('pc/data/session-facts/lists/a1.json', { version: 1, sources: 'both', off: [], counters: [], heroes: {} })
  await write('pc/data/session-rolls/names/a1.json', { links: { Alpha: 'PC-Alpha' } })
  await write('pc/data/input-copies/folders/Notes/a.md', 'lore')
  await write('picked/.tomes/chronicle-library/one.json', { id: 'one', chronicle: 'A' })
  await write('picked/Sessions/Campaign-Alpha/Session-01.docx', 'word')
  await write('picked/Transcripts/Campaign-Alpha/Session-01-transcript.md', 'text')
})

afterEach(async () => {
  server?.close()
  vi.unstubAllEnvs()
  vi.doUnmock('../../../platform/appData.js')
  vi.doUnmock('../../../platform/repoRoot.js')
  vi.restoreAllMocks()
  await fs.rm(work, { recursive: true, force: true })
})

const allText = async (dir: string) => {
  const out: string[] = []
  for (const e of await fs.readdir(path.join(work, dir), { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out.push(e.name, await fs.readFile(path.join(e.parentPath, e.name), 'utf8'))
  }
  return out.join('\n')
}

describe("Tomes' own list", () => {
  it('joins the track lists of a session, and no other file of it', async () => {
    const { tomesPlaces } = await import('./places.js')
    const recordings = (await tomesPlaces('an-id')).main[0].sources.find((s) => s.key === 'Recordings')
    expect(recordings?.mergeFile?.('s1/manifest.json')).toBeTypeOf('function')
    for (const rel of ['s1/transcripts/1/manifest.json', 's1/session.sbv', 'manifest.json']) expect(recordings?.mergeFile?.(rel)).toBeUndefined()
  })

  it('names every file Tomes stores, in the backup or left out on purpose', async () => {
    const { NOT_BACKED_UP, tomesPlaces } = await import('./places.js')
    const { main } = await tomesPlaces('an-id')
    const covered = new Set(main[0].sources.flatMap((s) => [path.basename(s.live), path.basename(path.dirname(s.live))]))
    const serverDir = path.join(repoRoot(), 'server')
    const names = (await fs.readdir(serverDir, { recursive: true })).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'))
    const code = (await Promise.all(names.map((n) => fs.readFile(path.join(serverDir, n), 'utf8')))).join('\n')
    const joins = [...code.matchAll(/path\.join\((?:(?:configDir|dataDir|cacheDir|repoRoot)\(\)|REPO_ROOT|path\.dirname\(absPath\)), ('[^']+'|[A-Z_]+)/g)].map((m) => m[1])
    const constants: Record<string, string> = {
      BROWSER_COPY_DIRNAME: 'input-copies',
      FILENAME: 'campaigns.json',
      INPUT_FOLDER_FILENAME: 'input-folder.json',
      LEGACY_VAULT_CONFIG_FILENAME: 'obsidian-vault.json',
    }
    const stored = [...new Set(joins.map((n) => constants[n] ?? n.replace(/'/g, '')))]
    const program = new Set(['scripts', '.git', 'package.json', 'package-lock.json', 'node_modules'])
    expect(stored.length).toBeGreaterThan(20)
    expect(stored.filter((name) => !program.has(name) && !covered.has(name) && !(name in NOT_BACKED_UP))).toEqual([])
  })

  it('backs up nothing until asked, then everything but keys, and brings it all back on a new computer', async () => {
    await open('pc')
    expect((await call('/status')).body).toMatchObject({ on: false, sameFolder: true, overdue: false })
    expect(await fs.readdir(path.join(work, 'picked'))).not.toContain('Records')

    const done = await run('/run')
    expect(done).toMatchObject({ on: true, overdue: false, problem: null })
    // Finished work, already in the folder, also gets a second copy.
    expect(await fs.readFile(path.join(work, 'pc/data/folder-copy/Sessions/Campaign-Alpha/Session-01.docx'), 'utf8')).toBe('word')
    const everything = await allText('picked')
    expect(everything).not.toContain(SECRET)
    expect(everything).not.toContain('/programs/whisper')
    expect(everything).not.toContain('loudness')

    // A new computer: Tomes has written its defaults, the folder is picked.
    await write('new/config/settings.json', { reassembleQuotes: false })
    await write('new/config/personas.json', { selectedId: null, personas: [] })
    await open('new')
    expect((await run('/run')).outcome?.problem?.code).toBe('other-backup')

    const points = (await call('/points')).body.points as BackupPoint[]
    expect(points).toHaveLength(1)
    const ask = { place: points[0].place, record: points[0].record }
    const seen = await run('/preview', ask)
    expect(seen.outcome?.preview?.damaged).toEqual([])
    const back = await run('/restore', { ...ask, token: seen.outcome!.preview!.token })
    expect(back.outcome?.problem).toBeUndefined()
    for (const rel of ['config/settings.json', 'config/glossary.json', 'config/personas.json', 'config/runs/run-1.json', 'config/run-jobs/job-1/run.json', 'program/Sessions/Campaign-Alpha/Session-01.md', 'data/sessions/s1/audio/1/track.flac', 'data/session-ledgers/abc/session-1.json', 'data/session-rolls/names/a1.json', 'data/session-facts/lists/a1.json']) {
      expect(await fs.readFile(path.join(work, 'new', rel), 'utf8'), rel).toBe(await fs.readFile(path.join(work, 'pc', rel), 'utf8'))
    }
    // And from then on it carries on as the same backup.
    expect((await run('/run')).outcome?.problem).toBeUndefined()
  })

  it('goes on after many changes to what Campaign Wrapped tracks', async () => {
    const kept = (n: number) => `pc/data/session-facts/lists/.backups/a1.json.${n}.bak`
    for (let n = 0; n < 10; n += 1) await write(kept(n), { version: 1 })
    await open('pc')
    expect((await run('/run')).outcome?.problem).toBeUndefined()
    for (let n = 0; n < 10; n += 1) {
      await fs.rm(path.join(work, kept(n)))
      await write(kept(n + 10), { version: 1 })
    }
    expect((await run('/run')).outcome?.problem).toBeUndefined()
  })

  it('brings back a yes to extra AI without what it covered, so one that costs is asked about again', async () => {
    await write('pc/config/settings.json', { campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.3 })
    await open('pc')
    await run('/run')
    await write('pc/config/settings.json', { campaignWrapped: true })
    const [point] = (await call('/points')).body.points as BackupPoint[]
    const ask = { place: point.place, record: point.record }
    const { outcome } = await run('/preview', ask)
    expect((await run('/restore', { ...ask, token: outcome!.preview!.token })).outcome?.problem).toBeUndefined()
    const { wrappedReads, wrappedReadsPaidBy, wrappedReadsUsd } = JSON.parse(await fs.readFile(path.join(work, 'pc/config/settings.json'), 'utf8'))
    expect({ wrappedReads, wrappedReadsPaidBy, wrappedReadsUsd }).toEqual({ wrappedReads: true, wrappedReadsPaidBy: [], wrappedReadsUsd: 0 })
  })

  it('never puts a note back among the notes read now', async () => {
    await open('pc')
    await run('/run')
    // Since then one note was changed in the person's folder, and one was deleted.
    await write('pc/data/input-copies/folders/Notes/b.md', 'new')
    await fs.rm(path.join(work, 'pc/data/input-copies/folders/Notes/a.md'))
    const [point] = (await call('/points')).body.points as BackupPoint[]
    const ask = { place: point.place, record: point.record }
    const { outcome } = await run('/preview', ask)
    expect((await run('/restore', { ...ask, token: outcome!.preview!.token })).outcome?.problem).toBeUndefined()
    expect(await fs.readdir(path.join(work, 'pc/data/input-copies/folders/Notes'))).toEqual(['b.md'])
  })

  it.each(['{"runSpendCapUsd": 5, "reassem', '[]'])('leaves a damaged settings file as it is, and says so: %s', async (damaged) => {
    await open('pc')
    await run('/run')
    await write('pc/config/settings.json', damaged)
    await write('pc/config/glossary.json', '{"version": 1, "safeRepl')
    const [point] = (await call('/points')).body.points as BackupPoint[]
    const ask = { place: point.place, record: point.record }
    const { outcome } = await run('/preview', ask)
    expect(outcome?.preview?.damagedHere).toEqual(['your settings'])
    expect((await run('/restore', { ...ask, token: outcome!.preview!.token })).outcome?.restore).toMatchObject({ added: 1, keptOurs: [], damagedHere: ['your settings'], notBack: [] })
    expect(await fs.readFile(path.join(work, 'pc/config/settings.json'), 'utf8')).toBe(damaged)
    // Also when the damaged one is what was backed up last.
    await run('/run')
    const [last] = (await call('/points')).body.points as BackupPoint[]
    expect((await run('/preview', { place: last.place, record: last.record })).outcome?.preview?.damagedHere).toEqual(['your settings'])
    // Nothing is guarded by the names, and the good copy is what the person came for.
    expect((await readJson('pc/config/glossary.json')).safeReplacements).toHaveLength(1)
  })

  describe('campaigns with folders of their own', () => {
    const made = (id: string, home: string, folder?: string) => ({ id, name: folder ?? id, createdAt: '2026-01-01T00:00:00.000Z', home, ...(folder ? { folder } : {}) })
    const LIST = [made('campaign-a', 'shared'), made('campaign-b', 'own', 'Campaign-Beta'), made('campaign-c', 'elsewhere')]
    const fill = async (dir: string, id: string) => {
      await write(`${dir}/campaign-folder.json`, { id, name: id, kind: 'campaign', layoutVersion: 1 })
      await write(`${dir}/Sessions/Session-01.docx`, `word of ${id}`)
      await write(`${dir}/Transcripts/Session-01-transcript.md`, `text of ${id}`)
      await write(`${dir}/.tomes/chronicle-library/${id}.json`, { id, campaignId: id })
    }
    beforeEach(async () => {
      await write('picked/.tomes/campaigns.json', { version: 1, campaigns: LIST })
      await write('pc/config/campaigns.json', { version: 1, campaigns: LIST, currentId: 'campaign-b', places: { 'campaign-c': { saveFolder: path.join(work, 'elsewhere') } } })
      await fill('picked/Campaign-Beta', 'campaign-b')
      await fill('elsewhere', 'campaign-c')
    })
    const keys = async (): Promise<string[]> => {
      const dir = path.join(work, 'picked/Records/tomes')
      const newest = (await fs.readdir(dir, { recursive: true })).filter((name) => name.endsWith('.json')).sort().at(-1)!
      return (JSON.parse(await fs.readFile(path.join(dir, newest), 'utf8')) as { files: Array<{ key: string }> }).files.map((f) => f.key)
    }
    const files = ['campaign-folder.json', 'Sessions/Session-01.docx', 'Transcripts/Session-01-transcript.md']

    it('are all in one backup, and come back on a new computer', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await open('pc')
      expect((await run('/run')).problem).toBeNull()

      await fs.rename(path.join(work, 'picked'), path.join(work, 'lost'))
      await fs.mkdir(path.join(work, 'picked'))
      await open('new')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      const { outcome } = await run('/preview', ask)
      // The one kept elsewhere has no folder on this computer yet.
      expect(outcome?.preview).toMatchObject({ damaged: [], noPlace: 4 })
      expect((await run('/restore', { ...ask, token: outcome!.preview!.token, acceptMissing: true })).outcome?.restore?.notBack).toHaveLength(4)
      // As the Folders screen does with the empty folder chosen for it.
      await write('elsewhere-new/campaign-folder.json', { id: 'campaign-c', name: 'campaign-c', kind: 'campaign', layoutVersion: 1 })
      await write('new/config/campaigns.json', { ...(await readJson('new/config/campaigns.json').catch(() => ({ version: 1 }))), places: { 'campaign-c': { saveFolder: path.join(work, 'elsewhere-new') } } })
      const rest = await run('/preview', ask)
      expect(rest.outcome?.preview).toMatchObject({ damaged: [], noPlace: 0 })
      expect((await run('/restore', { ...ask, token: rest.outcome!.preview!.token })).outcome?.restore?.notBack).toEqual([])
      for (const rel of [...files, '.tomes/chronicle-library/campaign-b.json']) {
        expect(await fs.readFile(path.join(work, 'picked/Campaign-Beta', rel), 'utf8'), rel).toBe(await fs.readFile(path.join(work, 'lost/Campaign-Beta', rel), 'utf8'))
      }
      for (const rel of files.slice(1)) expect(await fs.readFile(path.join(work, 'elsewhere-new', rel), 'utf8'), rel).toBe(await fs.readFile(path.join(work, 'elsewhere', rel), 'utf8'))
      expect((await readJson('picked/.tomes/campaigns.json')).campaigns).toEqual(LIST)
      expect((await run('/run')).outcome?.problem).toBeUndefined()
    })

    it('says when a folder is not known on this computer, instead of leaving its files out quietly', async () => {
      await open('pc')
      await run('/run')
      await open('new')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      expect((await run('/preview', ask)).outcome?.preview?.noPlace).toBe(4)
    })

    it('backs up the rest and says so when the drive with one of them is away, and gives one inside the picked folder a second copy', async () => {
      await open('pc')
      await run('/run')
      expect(await fs.readFile(path.join(work, 'pc/data/folder-copy/Campaigns/campaign-b/Sessions/Session-01.docx'), 'utf8')).toBe('word of campaign-b')
      await fs.rename(path.join(work, 'elsewhere'), path.join(work, 'away'))
      await write('picked/Sessions/Campaign-Alpha/Session-02.docx', 'two')
      expect((await run('/run')).outcome?.problem).toMatchObject({ code: 'incomplete', message: expect.stringContaining('campaign-c'), files: ['Campaigns/campaign-c'] })
      expect(await keys()).toEqual(expect.arrayContaining(['Sessions/Campaign-Alpha/Session-02.docx', 'Campaigns/campaign-c/Sessions/Session-01.docx']))
      await fs.rename(path.join(work, 'away'), path.join(work, 'elsewhere'))
      expect((await run('/run')).outcome?.problem).toBeUndefined()
    })

    it('says so when an empty folder is in the place of one that was never backed up', async () => {
      for (const [dir, key] of [['elsewhere', 'Campaigns/campaign-c'], ['picked/Campaign-Beta', 'Campaigns/campaign-b']]) {
        await fs.rename(path.join(work, dir), path.join(work, 'away'))
        await fs.mkdir(path.join(work, dir))
        await open('pc')
        expect((await run('/run')).outcome?.problem?.files).toEqual([key])
        await fs.rmdir(path.join(work, dir))
        await fs.rename(path.join(work, 'away'), path.join(work, dir))
      }
    })

    it('finds one by the file inside it: renamed, lost from the list, or a second one spelled the same', async () => {
      await fs.rename(path.join(work, 'picked/Campaign-Beta'), path.join(work, 'picked/Renamed'))
      await write('picked/.tomes/campaigns.json', '{ "campaigns": [')
      await fs.rm(path.join(work, 'pc/config/campaigns.json'))
      await fill('picked/renamed', 'campaign-d')
      await open('pc')
      expect((await run('/run')).outcome?.problem).toBeUndefined()
      const all = await keys()
      const sessions = all.filter((key) => key.endsWith('Session-01.docx') && !key.startsWith('Sessions/'))
      // One folder on a disk that ignores case.
      expect(sessions).toHaveLength((await fs.readdir(path.join(work, 'picked'))).filter((name) => /^renamed$/i.test(name)).length)
    })

    it('goes on with one that was renamed, and brings its files back to where it is now', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await open('pc')
      await run('/run')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      await fs.rename(path.join(work, 'picked/Campaign-Beta'), path.join(work, 'picked/Renamed'))
      expect((await run('/run')).outcome?.problem).toBeUndefined()
      await fs.rm(path.join(work, 'picked/Renamed/Sessions/Session-01.docx'))
      const { outcome } = await run('/preview', ask)
      expect(outcome?.preview).toMatchObject({ new: 1, noPlace: 0, damaged: [] })
      await run('/restore', { ...ask, token: outcome!.preview!.token })
      expect(await fs.readFile(path.join(work, 'picked/Renamed/Sessions/Session-01.docx'), 'utf8')).toBe('word of campaign-b')
      await expect(fs.access(path.join(work, 'picked/Campaign-Beta'))).rejects.toThrow()
    })

    it('backs up a folder whose own file is damaged, also beside a good copy of it, and says so', async () => {
      await fs.cp(path.join(work, 'picked/Campaign-Beta'), path.join(work, 'picked/Campaign-Beta - Copy'), { recursive: true })
      for (const dir of ['picked/Campaign-Beta', 'elsewhere']) {
        await write(`${dir}/campaign-folder.json`, '{ "id":')
        await write(`${dir}/Sessions/Session-02.docx`, 'newer')
      }
      await open('pc')
      const lost = async () => (await run('/run')).outcome?.problem?.files
      expect(await lost()).toEqual(['Campaigns/campaign-b', 'Campaigns/campaign-c'])
      expect(await keys()).toEqual(expect.arrayContaining(['b', 'b (Campaign-Beta - Copy)', 'c'].map((id) => `Campaigns/campaign-${id}/Sessions/Session-01.docx`)))
      expect((await keys()).filter((key) => key.endsWith('Session-02.docx'))).toHaveLength(2)
      // With the lists gone too, nobody knows whose the damaged one is.
      await fs.rm(path.join(work, 'picked/.tomes/campaigns.json'))
      await fs.rm(path.join(work, 'pc/config/campaigns.json'))
      await run('/run', { manyGone: true })
      expect(await lost()).toEqual(['Campaigns/Campaign-Beta'])
    })

    it('backs up one kept elsewhere without an Output folder', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      vi.stubEnv('TUSKS_LORE_DIR', '')
      await write('pc/config/campaigns.json', { version: 1, campaigns: [LIST[2]], places: { 'campaign-c': { saveFolder: path.join(work, 'elsewhere') } } })
      await open('pc')
      expect((await run('/run')).outcome?.problem).toBeUndefined()
      expect(await fs.readFile(path.join(work, 'drive/Campaigns/campaign-c/Sessions/Session-01.docx'), 'utf8')).toBe('word of campaign-c')
      await fs.rename(path.join(work, 'elsewhere'), path.join(work, 'away'))
      expect((await run('/run')).outcome?.problem?.files).toEqual(['Campaigns/campaign-c'])
    })

    it('never takes a copy in the picked folder for the one that is away', async () => {
      await open('pc')
      await run('/run')
      await fs.rename(path.join(work, 'elsewhere'), path.join(work, 'away'))
      await fs.mkdir(path.join(work, 'elsewhere'))
      await fill('picked/Old copy', 'campaign-c')
      expect((await run('/run')).outcome?.problem?.files).toEqual(['Campaigns/campaign-c'])
      expect(await keys()).toEqual(expect.arrayContaining(['Campaigns/campaign-c/Sessions/Session-01.docx', 'Campaigns/campaign-c (Old copy)/Sessions/Session-01.docx']))
    })

    it('asks about a deleted one once, like any other work', async () => {
      await open('pc')
      await run('/run')
      await fs.rm(path.join(work, 'picked/Campaign-Beta'), { recursive: true })
      expect((await run('/run')).outcome?.problem?.code).toBe('many-gone')
      expect((await run('/run', { manyGone: true })).outcome?.problem).toBeUndefined()
      expect((await run('/run')).outcome?.problem).toBeUndefined()
      expect(await fs.readdir(path.join(work, 'pc/data/folder-copy/Campaigns/campaign-b/Sessions'))).toEqual(['Session-01.docx'])
    })

    it('a new one under the old name of a renamed one hides neither, also in the second copy', async () => {
      await open('pc')
      await run('/run')
      await fs.rename(path.join(work, 'picked/Campaign-Beta'), path.join(work, 'picked/Renamed'))
      await fill('picked/Campaign-Beta', 'campaign-n')
      expect((await run('/run')).outcome?.problem).toBeUndefined()
      const points = (await call('/points')).body.points as BackupPoint[]
      const ask = { place: 'main', record: points.find((p) => p.place === 'main')!.record }
      for (const [dir, id] of [['Renamed', 'campaign-b'], ['Campaign-Beta', 'campaign-n']]) {
        await fs.rm(path.join(work, 'picked', dir, 'Sessions/Session-01.docx'))
        const { outcome } = await run('/preview', ask)
        expect(outcome?.preview).toMatchObject({ new: 1, damaged: [] })
        await run('/restore', { ...ask, token: outcome!.preview!.token })
        expect(await fs.readFile(path.join(work, 'picked', dir, 'Sessions/Session-01.docx'), 'utf8')).toBe(`word of ${id}`)
      }
    })

    it('says that the backup drive is away', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await open('pc')
      expect((await run('/run')).outcome?.problem?.code).toBe('unreachable')
    })

    it('names one kept elsewhere when this computer no longer knows where', async () => {
      await fs.rm(path.join(work, 'pc/config/campaigns.json'))
      await open('pc')
      expect((await run('/run')).outcome?.problem).toMatchObject({ message: expect.stringContaining('campaign-c'), files: ['Campaigns/campaign-c'] })
    })

    it('come back when the backup has only a damaged list of them', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await write('picked/.tomes/campaigns.json', '{ "campaigns": [')
      await open('pc')
      await run('/run')
      await fs.rm(path.join(work, 'picked'), { recursive: true })
      await fs.mkdir(path.join(work, 'picked'))
      await open('new')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      expect((await run('/preview', ask)).outcome?.preview).toMatchObject({ noPlace: 4, damaged: [] })
    })

    it('one made under the same name on two computers is one: what comes back goes to the folder it has here', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await open('pc')
      await run('/run')
      await fs.rm(path.join(work, 'picked'), { recursive: true })
      await fs.mkdir(path.join(work, 'picked'))
      await write('picked/.tomes/campaigns.json', { version: 1, campaigns: [made('campaign-z', 'own', 'Campaign-Beta')] })
      await write('picked/Campaign-Beta/campaign-folder.json', { id: 'campaign-z', name: 'Campaign-Beta', kind: 'campaign', layoutVersion: 1 })
      await open('new')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      const { outcome } = await run('/preview', ask)
      await run('/restore', { ...ask, token: outcome!.preview!.token, acceptMissing: true })
      expect(await fs.readFile(path.join(work, 'picked/Campaign-Beta/Sessions/Session-01.docx'), 'utf8')).toBe('word of campaign-b')
      expect((await readJson('picked/Campaign-Beta/campaign-folder.json')).id).toBe('campaign-z')
      expect((await run('/run', { join: true })).outcome?.problem?.files ?? []).toEqual(['Campaigns/campaign-c'])
    })

    it('come back from the backup of either computer that shares the folder', async () => {
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await open('pc')
      await run('/run')
      await fs.rm(path.join(work, 'picked'), { recursive: true })
      await fs.mkdir(path.join(work, 'picked'))
      await write('picked/.tomes/campaigns.json', { version: 1, campaigns: [made('campaign-e', 'own', 'Campaign-Epsilon')] })
      await fill('picked/Campaign-Epsilon', 'campaign-e')
      await open('new')
      await run('/run', { join: true })
      await fs.rm(path.join(work, 'picked'), { recursive: true })
      await fs.mkdir(path.join(work, 'picked'))
      await open('third')
      const points = (await call('/points')).body.points as BackupPoint[]
      expect(points.length).toBeGreaterThan(1)
      expect((await run('/preview', { place: 'main', record: points[0].record })).outcome?.preview).toMatchObject({ noPlace: 0, damaged: [] })
    })
  })

  it('brings finished work back from its own second copy when the picked folder lost it', async () => {
    await open('pc')
    await run('/run')
    await fs.rm(path.join(work, 'picked/Sessions/Campaign-Alpha/Session-01.docx'))
    const points = (await call('/points')).body.points as BackupPoint[]
    const ask = { place: 'main', record: points.find((p) => p.place === 'main')!.record }
    const { outcome } = await run('/preview', ask)
    expect(outcome!.preview).toMatchObject({ new: 1, damaged: [] })
    await run('/restore', { ...ask, token: outcome!.preview!.token })
    expect(await fs.readFile(path.join(work, 'picked/Sessions/Campaign-Alpha/Session-01.docx'), 'utf8')).toBe('word')
  })

  it('brings back the older version of a chronicle changed in the picked folder, or says it is only here', async () => {
    await open('pc')
    await run('/run')
    await write('picked/Sessions/Campaign-Alpha/Session-01.docx', 'edited')
    const record = ((await call('/points')).body.points as BackupPoint[]).find((p) => p.place === 'main')!.record
    const ask = { place: 'main', record }
    const kept = await run('/preview', ask)
    expect(kept.outcome!.preview).toMatchObject({ different: 1, changedSince: 0, damaged: [] })
    await run('/restore', { ...ask, token: kept.outcome!.preview!.token })
    const names = await fs.readdir(path.join(work, 'picked/Sessions/Campaign-Alpha'))
    expect(names).toHaveLength(2)
    expect(await fs.readFile(path.join(work, 'picked/Sessions/Campaign-Alpha/Session-01.docx'), 'utf8')).toBe('edited')
    // The second copy went with the computer: the file is not called damaged.
    await fs.rm(path.join(work, 'picked/Sessions/Campaign-Alpha', names.find((n) => n.includes('from backup'))!))
    await fs.rm(path.join(work, 'pc/data/folder-copy'), { recursive: true })
    expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ different: 0, changedSince: 1, damaged: [] })
  })

  it('a deleted original upload is no reason to stop, and stays in the backup', async () => {
    await write('pc/data/sessions/s1/original/craig.zip', 'z'.repeat(500))
    await open('pc')
    await run('/run')
    await fs.rm(path.join(work, 'pc/data/sessions/s1/original'), { recursive: true })
    expect((await run('/run')).outcome?.problem).toBeUndefined()
    expect(await fs.readdir(path.join(work, 'picked/Recordings/s1/original'))).toEqual(['craig.zip'])
  })

  describe('a folder a person can find their way in', () => {
    const ID = '1a2b3c4d-0000-4000-8000-000000000001'
    const FOLDER = `Recordings/2026-03-05 Harbour night (1a2b3c4d)`
    const told = Array.from({ length: 400 }, (_, i) => `word${i} said${(i * 7) % 31}`).join(' ')
    const manifest = { sessionId: ID, startedAt: '2026-03-06T10:00:00.000Z', recorded: { from: '2026-03-05T18:00:00.000Z' }, voiceChannelName: 'Harbour night' }
    const chronicle = { id: 'two', createdAt: '2026-03-06T12:00:00.000Z', campaign: 'Campaign <Alpha>', sessionNumber: 2, chronicle: 'B', originalTranscript: `PC-Alpha: ${told}`, groundedTranscript: `PC-Alpha: ${told}`, savedFile: 'Sessions/Campaign Alpha/Campaign Alpha - Session 2.md', noteFile: 'Obsidian notes/Campaign Alpha/Session 2.md' }
    const page = () => fs.readFile(path.join(work, 'picked/Contents.html'), 'utf8')
    beforeEach(async () => {
      await write(`pc/data/sessions/${ID}/manifest.json`, manifest)
      await write(`pc/data/sessions/${ID}/audio/1/track.flac`, 'audio of the harbour')
      await write(`pc/data/sessions/${ID}/original/craig 1#2.zip`, 'the zip')
      await write(`pc/data/sessions/${ID}/session.sbv`, `0:00:00.000,0:00:09.000\nPC-Alpha: ${told}\n`)
      await write('picked/.tomes/chronicle-library/two.json', chronicle)
      await write('pc/program/Sessions/Campaign Alpha/Campaign Alpha - Session 2.md', 'the whole story')
      await write('picked/Obsidian notes/Campaign Alpha/Session 2.md', 'the note')
      await write('picked/Transcripts/Campaign Alpha/Session-02-2026-03-06-transcript.md', 'corrected')
      await write('picked/Sessions/Campaign Alpha/Session-02-2026-03-07-full.docx', 'word')
    })

    it('has the full chronicles in sight, and recordings under a day and a name', async () => {
      await open('pc')
      expect((await run('/run')).problem).toBeNull()
      expect(await fs.readFile(path.join(work, 'picked/Full chronicles/Campaign Alpha/Campaign Alpha - Session 2.md'), 'utf8')).toBe('the whole story')
      expect(await fs.readFile(path.join(work, 'picked', FOLDER, 'audio/1/track.flac'), 'utf8')).toBe('audio of the harbour')
      // Neither app reads them back as notes.
      for (const dir of ['Full chronicles/Campaign Alpha', FOLDER]) expect(await fs.readdir(path.join(work, 'picked', dir))).toContain('.tusks-not-lore')
    })

    it('keeps a recording in one folder when it gets another name, and brings it back whole from any backup', async () => {
      await open('pc')
      await run('/run')
      await write(`pc/data/sessions/${ID}/manifest.json`, { ...manifest, voiceChannelName: 'Another name' })
      await write(`pc/data/sessions/${ID}/audio/2/late.flac`, 'late')
      expect((await run('/run')).problem).toBeNull()
      expect((await fs.readdir(path.join(work, 'picked/Recordings'))).sort()).toEqual([path.basename(FOLDER), 's1'])

      const points = (await call('/points')).body.points as BackupPoint[]
      for (const [i, { record }] of points.filter((p) => p.place === 'main').entries()) {
        await open(`new-${i}`)
        const ask = { place: 'main', record }
        const seen = await run('/preview', ask)
        expect(seen.outcome?.preview?.damaged).toEqual([])
        expect((await run('/restore', { ...ask, token: seen.outcome!.preview!.token })).outcome?.restore?.notBack).toEqual([])
        expect(await fs.readFile(path.join(work, `new-${i}/data/sessions`, ID, 'original/craig 1#2.zip'), 'utf8')).toBe('the zip')
      }
    })

    describe('of its own', () => {
      const SESSION = 'drive/Campaign Alpha/Session 02 - 2026-03-05'
      const list = async (dir: string) => (await fs.readdir(path.join(work, dir), { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(path.join(work, dir), path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort()
      beforeEach(async () => {
        vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
        await fs.mkdir(path.join(work, 'drive'))
      })
      const whole = [
        '.tusks-not-lore',
        'Chronicle/Campaign Alpha - Session 2.md',
        'Chronicle/Full chronicle.docx',
        'Chronicle/Obsidian note - Session 2.md',
        'Chronicle/Session-02-2026-03-07-full.docx',
        'Edited transcript/Session-02-2026-03-06-transcript.md',
        'Raw transcript/session.sbv',
        'Recording/audio/1/track.flac',
        'Recording/manifest.json',
        'Recording/original/craig 1#2.zip',
      ].sort()

      it('has everything of a session together, by campaign and day, with Word documents nobody saved', async () => {
        await open('pc')
        expect((await run('/run')).problem).toBeNull()
        expect(await list(SESSION)).toEqual(whole)
        expect(await fs.readFile(path.join(work, SESSION, 'Chronicle/Full chronicle.docx'), 'latin1')).toMatch(/^PK/)
        expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, replaced: 0 })
        const html = await fs.readFile(path.join(work, 'drive/Contents.html'), 'utf8')
        expect(html).toContain('>Full chronicle, as a Word document</a>')
        for (const [, link] of html.matchAll(/href="([^"]+)"/g)) await expect(fs.stat(path.join(work, 'drive', decodeURIComponent(link))), link).resolves.toBeTruthy()

        // All of it comes back where Tomes keeps it, and what is only copied out doesn't.
        vi.stubEnv('TUSKS_LORE_DIR', path.join(work, 'picked-new'))
        await fs.mkdir(path.join(work, 'picked-new'))
        await open('new')
        const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
        const seen = (await run('/preview', ask)).outcome!.preview!
        expect(seen).toMatchObject({ damaged: [], noPlace: 0 })
        expect((await run('/restore', { ...ask, token: seen.token })).outcome?.restore?.notBack).toEqual([])
        for (const rel of ['Sessions/Campaign Alpha/Session-02-2026-03-07-full.docx', 'Transcripts/Campaign Alpha/Session-02-2026-03-06-transcript.md', 'Obsidian notes/Campaign Alpha/Session 2.md', '.tomes/chronicle-library/two.json']) {
          expect(await fs.readFile(path.join(work, 'picked-new', rel)), rel).toEqual(await fs.readFile(path.join(work, 'picked', rel)))
        }
        expect(await list(`new/data/sessions/${ID}`)).toEqual((await list(`pc/data/sessions/${ID}`)))
        expect(await fs.readdir(path.join(work, 'new/data'))).not.toContain('word-copies')
      })

      it('takes a recording there once its chronicle is written, and to the right number once that is put right', async () => {
        await fs.rename(path.join(work, 'picked/.tomes/chronicle-library/two.json'), path.join(work, 'later.json'))
        await open('pc')
        await run('/run')
        expect(await list('drive/Recordings/2026-03-05 Harbour night (1a2b3c4d)')).toContain('original/craig 1#2.zip')
        await write('picked/.tomes/chronicle-library/two.json', { ...chronicle, sessionNumber: 38 })
        expect((await run('/run')).problem).toBeNull()
        expect(await list('drive/Campaign Alpha/Session 38 - 2026-03-05')).toContain('Recording/original/craig 1#2.zip')
        expect(await fs.readdir(path.join(work, 'drive/Recordings'))).toEqual(['s1'])
        await write('picked/.tomes/chronicle-library/two.json', chronicle)
        expect((await run('/run')).problem).toBeNull()
        expect(await list(SESSION)).toEqual(whole)
        expect(await fs.readdir(path.join(work, 'drive/Campaign Alpha'))).toEqual(['Session 02 - 2026-03-05'])
      })

      it("never moves another computer's finished work out of its Output folder", async () => {
        const T = 'Transcripts/Campaign Alpha/Session-02-2026-03-06-transcript.md'
        const file = (rel: string) => fs.readFile(path.join(work, rel), 'utf8').catch(() => 'gone')
        const mount = (lore: string, second: string) => (vi.stubEnv('TUSKS_LORE_DIR', path.join(work, lore)), vi.stubEnv('TUSKS_BACKUP_DIR', second && path.join(work, second)))
        // This one's second copy has a transcript whose chronicle isn't saved yet.
        await fs.rename(path.join(work, 'picked/.tomes/chronicle-library/two.json'), path.join(work, 'later.json'))
        await open('pc')
        expect((await run('/run')).problem).toBeNull()
        expect(await file(`drive/${T}`)).toBe('corrected')
        // Another takes that folder as its Output folder, and works there.
        mount('drive', '')
        await open('desk')
        const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
        await run('/restore', { ...ask, token: (await run('/preview', ask)).outcome!.preview!.token })
        expect((await run('/run')).problem).toBeNull()
        // The first one's chronicle is saved, and then its transcript is edited.
        mount('picked', 'drive')
        await write('picked/.tomes/chronicle-library/two.json', chronicle)
        await open('pc')
        expect((await run('/run')).problem).toBeNull()
        expect(await file(`drive/${T}`)).toBe('corrected')
        expect(await list(SESSION)).toContain('Edited transcript/Session-02-2026-03-06-transcript.md')
        expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, replaced: 0 })
        mount('drive', '')
        await open('desk')
        expect((await run('/run')).problem).toBeNull()
      })

      it('knows a transcript by its words when its file has the number from before', async () => {
        const folder = 'picked/Transcripts/Campaign Alpha'
        await fs.rm(path.join(work, folder), { recursive: true })
        await write(`${folder}/Session-38-2026-03-06-transcript.md`, `# Campaign Alpha: Session 38 (cleaned transcript)\n\nPC-Alpha: ${told}\n`)
        await write(`${folder}/Session-39-2026-03-06-transcript.md`, '# Campaign Alpha: Session 39 (cleaned transcript)\n\nPC-Alpha: Another evening.\n')
        await open('pc')
        await run('/run')
        expect((await list(SESSION)).filter((f) => f.startsWith('Edited'))).toEqual(['Edited transcript/Session-38-2026-03-06-transcript.md'])
        expect(await list('drive/Transcripts/Campaign Alpha')).toEqual(['Session-39-2026-03-06-transcript.md'])
      })

      it('comes back into an Output folder, where nothing is missing', async () => {
        await open('pc')
        await run('/run')
        vi.stubEnv('TUSKS_BACKUP_DIR', '')
        vi.stubEnv('TUSKS_LORE_DIR', path.join(work, 'drive'))
        await open('new')
        const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
        const seen = (await run('/preview', ask)).outcome!.preview!
        expect(seen).toMatchObject({ damaged: [], noPlace: 0 })
        expect((await run('/restore', { ...ask, token: seen.token })).outcome?.restore?.notBack).toEqual([])
        expect(await fs.readFile(path.join(work, 'new/data/sessions', ID, 'original/craig 1#2.zip'), 'utf8')).toBe('the zip')
        expect((await run('/run')).problem).toBeNull()
        expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, replaced: 0 })
      })

      it('finds a deleted recording in an earlier backup, when a better one took its place', async () => {
        const better = '9f8e7d6c-0000-4000-8000-000000000002'
        await open('pc')
        await run('/run')
        await write(`pc/data/sessions/${better}/manifest.json`, { ...manifest, sessionId: better })
        await write(`pc/data/sessions/${better}/original/craig 1#2.zip`, 'a better zip')
        await write(`pc/data/sessions/${better}/audio/1/track.flac`, 'better audio')
        await write(`pc/data/sessions/${better}/session.sbv`, `0:00:00.000,0:00:09.000\nPC-Alpha: ${told}\n`)
        await run('/run')
        await fs.rm(path.join(work, 'pc/data/sessions', ID), { recursive: true })
        await run('/run', { manyGone: true })
        const points = ((await call('/points')).body.points as BackupPoint[]).filter((p) => p.place === 'main')
        expect(points).toHaveLength(3)
        await open('new')
        for (const { record } of points) expect((await run('/preview', { place: 'main', record })).outcome!.preview!.damaged).toEqual([])
      })

      it('gives each transcript to its own session when two of one day had their numbers swapped', async () => {
        const folder = 'picked/Transcripts/Campaign Alpha'
        const other = 'PC-Alpha: Another evening altogether.'
        const text = (n: number, words: string) => `# Campaign Alpha: Session ${n} (cleaned transcript)\n\n${words}\n`
        await write(`${folder}/Session-02-2026-03-06-transcript.md`, text(2, other))
        await write(`${folder}/Session-03-2026-03-06-transcript.md`, text(3, `PC-Alpha: ${told}`))
        await write('picked/.tomes/chronicle-library/three.json', { ...chronicle, id: 'three', sessionNumber: 3, originalTranscript: other, groundedTranscript: other, savedFile: undefined, noteFile: undefined })
        await open('pc')
        await run('/run')
        expect((await list(SESSION)).filter((f) => f.startsWith('Edited'))).toEqual(['Edited transcript/Session-03-2026-03-06-transcript.md'])
        expect((await list('drive/Campaign Alpha/Session 03 - 2026-03-06')).filter((f) => f.startsWith('Edited'))).toEqual(['Edited transcript/Session-02-2026-03-06-transcript.md'])
      })

      it('gives two recordings of one evening a folder each', async () => {
        const second = '9f8e7d6c-0000-4000-8000-000000000002'
        await write(`pc/data/sessions/${second}/manifest.json`, { ...manifest, sessionId: second, voiceChannelName: 'Harbour night again' })
        await write(`pc/data/sessions/${second}/original/craig 1#2.zip`, 'another zip')
        await write(`pc/data/sessions/${second}/session.sbv`, `0:00:00.000,0:00:09.000\nPC-Alpha: ${told}\n`)
        await open('pc')
        expect((await run('/run')).problem).toBeNull()
        const zips = (await list(SESSION)).filter((f) => f.endsWith('.zip'))
        expect(zips).toEqual(['Recording/2026-03-05 Harbour night (1a2b3c4d)/original/craig 1#2.zip', 'Recording/2026-03-05 Harbour night again (9f8e7d6c)/original/craig 1#2.zip'])
      })

      it('keeps a campaign out of the folders the backup uses itself', async () => {
        await write('picked/.tomes/chronicle-library/two.json', { ...chronicle, campaign: 'Records' })
        await open('pc')
        expect((await run('/run')).problem).toBeNull()
        expect(await fs.readdir(path.join(work, 'drive/Campaign Records'))).toEqual(['Session 02 - 2026-03-05'])
      })
    })

    it('has a page that puts a recording with the chronicle written from it, and every link on it opens', async () => {
      await write('pc/data/sessions/s1/manifest.json', { sessionId: 's1', startedAt: '2026-02-01T10:00:00.000Z', voiceChannelName: '<script>alert(1)</script>' })
      await open('pc')
      await run('/run')
      const html = await page()
      expect(html).not.toContain('<script')
      expect(html).toContain('<h2>Campaign &lt;Alpha&gt;</h2>')
      const [, evening] = /<h3>Session 2 <small>played 5 March 2026<\/small><\/h3>(.*?)<\/section>/s.exec(html) ?? []
      for (const what of ['Full chronicle', 'Word document you saved: Session-02-2026-03-07-full.docx', 'Obsidian note', 'Transcript with names corrected', 'Recording as you uploaded it', 'Audio, a track for each speaker', 'Transcript as it was heard']) expect(evening).toContain(`>${what}</a>`)
      expect(html.slice(html.indexOf('Recordings without a chronicle'))).toContain('1 February 2026')
      const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => decodeURIComponent(m[1].replaceAll('&#39;', "'").replaceAll('&amp;', '&')))
      expect(links.length).toBeGreaterThan(8)
      for (const link of links) await expect(fs.stat(path.join(work, 'picked', link)), link).resolves.toBeTruthy()
    })

    it('finds the full chronicles of a session saved before Tomes noted which file was whose', async () => {
      const { savedFile: _, ...older } = chronicle
      await write('picked/.tomes/chronicle-library/two.json', older)
      await write('pc/program/Sessions/Campaign Alpha/Campaign Alpha - Session 2 (2).md', 'told again')
      await write('pc/program/Sessions/Campaign Alpha/Campaign Alpha - Session 20.md', 'another evening')
      await open('pc')
      await run('/run')
      const [, evening] = /<h3>Session 2 .*?<\/h3>(.*?)<\/section>/s.exec(await page()) ?? []
      expect(evening).toContain('>Full chronicle: Campaign Alpha - Session 2.md</a>')
      expect(evening).toContain('>Full chronicle: Campaign Alpha - Session 2 (2).md</a>')
      expect(evening).not.toContain('Session 20')
    })

    it('is told again only when something changed, and never written over a page of the person', async () => {
      await write('picked/Contents.html', 'my own page')
      await open('pc')
      await run('/run')
      expect(await page()).toBe('my own page')
      const ours = path.join(work, 'picked/Contents (Tomes).html')
      const { mtimeMs } = await fs.stat(ours)
      expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, replaced: 0 })
      expect((await fs.stat(ours)).mtimeMs).toBe(mtimeMs)
      await fs.writeFile(ours, 'mine too')
      expect((await run('/run')).problem).toBeNull()
      expect(await fs.readFile(ours, 'utf8')).toBe('mine too')
    })

    it('is a finished backup when the page can not be made', async () => {
      const said = vi.spyOn(console, 'error').mockImplementation(() => {})
      await open('pc')
      await run('/run')
      await fs.rm(path.join(work, 'picked/Contents.html'))
      await fs.mkdir(path.join(work, 'picked/Contents.html'))
      await fs.mkdir(path.join(work, 'picked/Contents (Tomes).html'))
      await write('picked/.tomes/chronicle-library/one.json', { id: 'one', chronicle: 'C' })
      const done = await run('/run')
      expect(done.problem).toBeNull()
      expect(done.outcome?.backup).toBeTruthy()
      said.mockRestore()
    })

    it('leaves recordings where they are when they lie in the folder itself under another address', async () => {
      await fs.rename(path.join(work, 'pc/data/sessions'), path.join(work, 'picked/Recordings'))
      await fs.symlink(path.join(work, 'picked/Recordings'), path.join(work, 'linked'))
      vi.stubEnv('TUSKS_SESSIONS_DIR', path.join(work, 'linked'))
      const { startedAt: _a, recorded: _b, ...undated } = manifest
      await write(`linked/${ID}/manifest.json`, undated)
      await open('pc')
      await run('/run')
      await write(`linked/${ID}/manifest.json`, manifest)
      for (let i = 0; i < 3; i++) await run('/run')
      expect((await fs.readdir(path.join(work, 'linked'))).sort()).toEqual([ID, 's1'].sort())
      expect(await fs.readFile(path.join(work, 'linked', ID, 'audio/1/track.flac'), 'utf8')).toBe('audio of the harbour')
    })

    it('leaves recordings where they are when they lie in the folder itself', async () => {
      await fs.rename(path.join(work, 'pc/data/sessions'), path.join(work, 'picked/Recordings'))
      vi.stubEnv('TUSKS_SESSIONS_DIR', path.join(work, 'picked/Recordings'))
      await open('pc')
      expect((await run('/run')).problem).toBeNull()
      expect(await fs.readFile(path.join(work, 'picked/Recordings', ID, 'audio/1/track.flac'), 'utf8')).toBe('audio of the harbour')
      expect((await fs.readdir(path.join(work, 'picked/Recordings'))).sort()).toEqual([ID, 's1'].sort())
    })
  })

  describe('a copy of the notes folder', () => {
    const COPY = 'picked/Notes copy/My vault'
    const notes = async (computer = 'pc', folder = 'vault/My vault') => write(`${computer}/config/input-folder.json`, { path: path.join(work, folder), name: 'My vault', readAt: '' })
    const listed = async (dir: string) => (await fs.readdir(path.join(work, dir), { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(path.join(work, dir), path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort()
    const text = (rel: string) => fs.readFile(path.join(work, rel), 'utf8')
    beforeEach(async () => {
      await write('vault/My vault/Places/Harbour.md', 'a harbour town')
      await write('vault/My vault/Maps/town.png', 'a picture')
      await write('vault/My vault/.obsidian/plugins/sync/data.json', SECRET)
      await write('vault/My vault/.env', SECRET)
      await fs.symlink(path.join(work, 'pc/config'), path.join(work, 'vault/My vault/link'))
      await notes()
      await write('pc/config/settings.json', { copyNotes: true })
    })

    it('is made only when asked for', async () => {
      await write('pc/config/settings.json', {})
      await open('pc')
      await run('/run')
      expect(await fs.readdir(path.join(work, 'picked'))).not.toContain('Notes copy')
    })

    it('holds every file but hidden ones, takes only what changed after that, and never touches the notes', async () => {
      const before = await listed('vault/My vault')
      await open('pc')
      expect((await run('/run')).problem).toBeNull()
      expect((await listed(COPY)).filter((f) => f !== '.tusks-not-lore')).toEqual(['Maps/town.png', 'Places/Harbour.md'])
      expect(await listed(COPY)).toContain('.tusks-not-lore')
      expect(await listed('vault/My vault')).toEqual(before)
      expect(await allText('picked')).not.toContain(SECRET)

      await write('vault/My vault/Places/Harbour.md', 'a harbour town, burnt down')
      await fs.rm(path.join(work, 'vault/My vault/Maps/town.png'))
      expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, replaced: 1 })
      expect(await text(`${COPY}/Places/Harbour.md`)).toBe('a harbour town, burnt down')
      // Nothing is deleted there, and the version before is kept.
      expect(await text(`${COPY}/Maps/town.png`)).toBe('a picture')
      expect(await allText('picked/Earlier versions')).toContain('a harbour town')
    })

    it('keeps what the person wrote in the copy', async () => {
      await open('pc')
      await run('/run')
      await write(`${COPY}/Places/Harbour.md`, 'my own words in the copy')
      await write('vault/My vault/Places/Harbour.md', 'changed in the vault too')
      expect((await run('/run')).problem).toBeNull()
      expect(await text(`${COPY}/Places/Harbour.md`)).toBe('my own words in the copy')
      expect(await allText(COPY)).toContain('changed in the vault too')
      expect(await text('vault/My vault/Places/Harbour.md')).toBe('changed in the vault too')
    })

    it('stays, and the backup goes on, while the notes are away or once it is unticked', async () => {
      await open('pc')
      await run('/run')
      await fs.rename(path.join(work, 'vault'), path.join(work, 'unplugged'))
      expect((await run('/run')).problem).toBeNull()
      await write('pc/config/settings.json', {})
      expect((await run('/run')).problem).toBeNull()
      expect(await text(`${COPY}/Places/Harbour.md`)).toBe('a harbour town')
      await fs.rename(path.join(work, 'unplugged'), path.join(work, 'vault'))
      await write('pc/config/settings.json', { copyNotes: true })
      expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0 })
    })

    it('is never brought back into a notes folder, and is not called missing', async () => {
      await open('pc')
      await run('/run')
      await notes('new', 'other vault')
      await write('other vault/Own.md', 'own')
      await write('new/config/settings.json', { copyNotes: true })
      await open('new')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      const seen = (await run('/preview', { ...ask, includeRemoved: true })).outcome!.preview!
      expect(seen).toMatchObject({ noPlace: 0, damaged: [], notInBackup: [] })
      expect((await run('/restore', { ...ask, includeRemoved: true, token: seen.token })).outcome?.restore?.notBack).toEqual([])
      expect(await listed('other vault')).toEqual(['Own.md'])
      expect((await run('/run')).problem).toBeNull()
    })

    it('is not made of a folder the backup lies in, or of one inside it', async () => {
      for (const folder of ['.', 'picked', 'picked/Lore']) {
        await fs.mkdir(path.join(work, folder), { recursive: true })
        await notes('pc', folder)
        await open('pc')
        expect((await run('/run')).problem, folder).toBeNull()
        expect(await fs.readdir(path.join(work, 'picked')), folder).not.toContain('Notes copy')
      }
    })

    it('leaves out a backup folder it meets under another address, as in Docker', async () => {
      await write('vault/My vault/Tomes/campaign-folder.json', { id: 'x', name: 'Tomes', kind: 'main', layoutVersion: 1 })
      await write('vault/My vault/Tomes/Recordings/a/track.flac', 'audio')
      await open('pc')
      expect((await run('/run')).problem).toBeNull()
      expect((await listed(COPY)).join()).not.toContain('track.flac')
    })

    it('has a folder for each campaign whose notes are named alike', async () => {
      await write('vault/two/My vault/Other.md', 'other')
      await write('picked/.tomes/campaigns.json', { version: 1, campaigns: [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Campaign Alpha', createdAt: '', home: 'shared' }, { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'Campaign Beta', createdAt: '', home: 'shared' }] })
      const places = { 'aaaaaaaa-0000-4000-8000-000000000001': { notes: { path: path.join(work, 'vault/My vault'), name: 'My vault', readAt: '' } }, 'aaaaaaaa-0000-4000-8000-000000000002': { notes: { path: path.join(work, 'vault/two/My vault'), name: 'My vault', readAt: '' } } }
      await write('pc/config/campaigns.json', { version: 1, currentId: 'aaaaaaaa-0000-4000-8000-000000000001', places })
      await open('pc')
      expect((await run('/run')).problem).toBeNull()
      expect((await fs.readdir(path.join(work, 'picked/Notes copy'))).sort()).toEqual(['My vault (Campaign Alpha)', 'My vault (Campaign Beta)'])
    })
  })

  it('keeps backing up when its own notes are damaged', async () => {
    await open('pc')
    await run('/run')
    await write('pc/config/backup.json', '{"version":1,"on":tr')
    expect((await call('/status')).body).toMatchObject({ on: true, overdue: true })
    expect((await run('/run')).outcome?.problem).toBeUndefined()
  })

  it('counts no copy in its own storage as a backup, and takes one in a folder named for it', async () => {
    vi.stubEnv('TUSKS_KEPT_INSIDE', '1')
    await open('pc')
    expect((await call('/status')).body.inside).toEqual({ copyFolder: '', copyFolderBefore: '', notesFolder: '', outputFolder: '', savedFolder: '', startLine: '' })
    expect((await run('/run')).outcome?.problem?.code).toBe('no-folder')
    expect((await call('/points')).status).toBe(409)

    vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
    vi.stubEnv('TUSKS_BACKUP_DIR_LABEL', 'D:\\Drive\\Tomes')
    await fs.mkdir(path.join(work, 'drive'))
    const status = await run('/run')
    expect(status.outcome?.problem).toBeUndefined()
    expect(status).toMatchObject({ sameFolder: false, inside: { copyFolder: 'D:\\Drive\\Tomes' } })
    expect(await fs.readdir(path.join(work, 'drive'))).toEqual(expect.arrayContaining(['Recordings', 'Sessions', '.tomes']))
  })

  it('leaves the older version of an edited chronicle in the backup, gives it an id of its own when asked for, and joins names on a used computer', async () => {
    vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
    await fs.mkdir(path.join(work, 'drive'))
    await open('pc')
    expect((await call('/status')).body.sameFolder).toBe(false)
    await run('/run')
    await write('picked/.tomes/chronicle-library/one.json', { id: 'one', chronicle: 'B' })
    await write('pc/config/glossary.json', { version: 1, safeReplacements: [{ from: 'bb', to: 'PC-Beta' }], contextualHints: [] })
    const [point] = (await call('/points')).body.points as BackupPoint[]
    const ask = { place: point.place, record: point.record }
    const left = (await run('/preview', ask)).outcome!.preview!
    expect(left).toMatchObject({ older: 1, different: 0, includeOlder: false })
    expect((await run('/restore', { ...ask, token: left.token })).outcome?.restore).toMatchObject({ older: 1, keptBoth: 0 })
    expect(await fs.readdir(path.join(work, 'picked/.tomes/chronicle-library'))).toEqual(['one.json'])
    // The older words are still to be had.
    const withOlder = { ...ask, includeOlder: true }
    const { outcome } = await run('/preview', withOlder)
    expect(outcome!.preview).toMatchObject({ older: 0, different: 1, includeOlder: true })
    expect((await run('/restore', { ...withOlder, token: outcome!.preview!.token })).outcome?.restore?.keptBoth).toBe(1)
    const library = await fs.readdir(path.join(work, 'picked/.tomes/chronicle-library'))
    const second = library.find((n) => n.startsWith('one-restored-'))!
    expect(await readJson(`picked/.tomes/chronicle-library/${second}`)).toEqual({ id: second.replace('.json', ''), chronicle: 'A' })
    expect((await readJson('picked/.tomes/chronicle-library/one.json')).chronicle).toBe('B')
    expect((await readJson('pc/config/glossary.json')).safeReplacements.map((r: { from: string }) => r.from)).toEqual(['bb', 'aa'])
  })

  describe('an older backup and a chronicle that changed since', () => {
    const LIB = 'picked/.tomes/chronicle-library'
    const TWO = { id: 'two', createdAt: '2026-12-01T10:00:00.000Z', campaign: 'Alpha', sessionNumber: 2, chronicle: 'The ford', noteFile: 'Obsidian notes/Alpha/Session 2.md', noteMark: 'first' }
    /** Back up `TWO`, change what is here, and look at that backup again. */
    async function afterwards(change: () => Promise<void>, computer = 'pc') {
      // Apart from the finished work, so every computer can read what was backed up.
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await write(`${LIB}/two.json`, TWO)
      await open('pc')
      await run('/run')
      await change()
      if (computer !== 'pc') await open(computer)
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[]).find((p) => p.place === 'main')!.record }
      const preview = (await run('/preview', ask)).outcome!.preview!
      await run('/restore', { ...ask, token: preview.token })
      return { preview, library: (await fs.readdir(path.join(work, LIB))).sort() }
    }

    it('adds no second one when it only gained something or was filed elsewhere, on any computer', async () => {
      const { preview, library } = await afterwards(
        () => write(`${LIB}/two.json`, { ...TWO, campaign: 'Beta', campaignId: 'b', sessionNumber: 7, movedFrom: [{ campaign: 'Alpha', sessionNumber: 2 }], noteFile: 'Obsidian notes/Beta/Session 7.md', noteMark: 'second', originalTranscript: 'words', recordedMinutes: 90, extras: { quotes: [] } }),
        'other',
      )
      expect(preview).toMatchObject({ different: 0, older: 0 })
      expect(library).toEqual(['one.json', 'two.json'])
    })

    it('leaves the older note of an edited one in the backup too, but never one another computer changed', async () => {
      const notes = 'picked/Obsidian notes/Alpha'
      const edit = async () => {
        await write(`${LIB}/two.json`, { ...TWO, chronicle: 'The ford, edited' })
        await fs.writeFile(path.join(work, notes, 'Session 2.md'), 'The ford, edited')
      }
      await fs.mkdir(path.join(work, notes), { recursive: true })
      await fs.writeFile(path.join(work, notes, 'Session 2.md'), 'The ford')
      expect((await afterwards(edit)).preview).toMatchObject({ different: 0, older: 2 })
      expect(await fs.readdir(path.join(work, notes))).toEqual(['Session 2.md'])
      await open('other')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[]).find((p) => p.place === 'main')!.record }
      expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ different: 2, older: 0 })
    })

    it('knows a moved one by where it went, and brings it back when that has gone', async () => {
      const list = [{ id: 'a', name: 'Alpha', createdAt: '', home: 'shared' }, { id: 'b', name: 'Beta', createdAt: '', home: 'own', folder: 'Beta' }]
      const move = async () => {
        await write('picked/.tomes/campaigns.json', { version: 1, campaigns: list })
        await write('pc/config/campaigns.json', { version: 1, campaigns: list, currentId: 'a', places: {} })
        await write('picked/Beta/campaign-folder.json', { id: 'b', name: 'Beta', kind: 'campaign', layoutVersion: 1 })
        await write('picked/Beta/.tomes/chronicle-library/two.json', { ...TWO, campaign: 'Beta', campaignId: 'b', chronicle: 'The ford, edited', movedAt: '2026-12-02T10:00:00.000Z' })
        await write(`${LIB}/two.json`, { ...TWO, movedTo: 'b' })
      }
      const moved = await afterwards(move)
      expect(moved.preview).toMatchObject({ different: 0, older: 1 })
      expect(moved.library).toEqual(['one.json', 'two.json'])
      // Marked copies in a backup are no chronicles of their own.
      await run('/run')
      const newest = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[]).find((p) => p.place === 'main')!.record }
      await write('picked/Beta/.tomes/chronicle-library/two.json', { ...TWO, campaign: 'Beta', campaignId: 'b', chronicle: 'Edited again', movedAt: '2026-12-03T10:00:00.000Z' })
      expect((await run('/preview', newest)).outcome!.preview).toMatchObject({ different: 0, older: 1 })
      await fs.rm(path.join(work, 'picked/Beta/.tomes/chronicle-library/two.json'))
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[]).filter((p) => p.place === 'main').at(-1)!.record }
      expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ different: 1, older: 0 })
      await write('picked/Beta/.tomes/chronicle-library/two.json', '{"id":"two","chron')
      expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ different: 1, older: 0 })
    })

    it('keeps an edit made here beside the one another computer moved to a folder of its own', async () => {
      const list = [{ id: 'a', name: 'Alpha', createdAt: '', home: 'shared' }, { id: 'b', name: 'Beta', createdAt: '', home: 'own', folder: 'Beta' }]
      const theirs = { ...TWO, campaign: 'Beta', campaignId: 'b', movedAt: '2026-12-02T10:00:00.000Z' }
      vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
      await fs.mkdir(path.join(work, 'drive'))
      await write('picked/.tomes/campaigns.json', { version: 1, campaigns: list })
      await write('picked/Beta/campaign-folder.json', { id: 'b', name: 'Beta', kind: 'campaign', layoutVersion: 1 })
      await write('picked/Beta/.tomes/chronicle-library/two.json', theirs)
      await write(`${LIB}/two.json`, { ...TWO, movedTo: 'b' })
      await open('pc')
      await run('/run')
      const { listCampaigns } = await import('../../campaigns/index.js')
      const { readLibrary } = await import('../../library/index.js')
      const back = async (computer: string, chronicle: string) => {
        await fs.rm(path.join(work, 'picked'), { recursive: true })
        await write(`${LIB}/two.json`, { ...TWO, chronicle })
        await write('picked/.tomes/campaigns.json', { version: 1, campaigns: [list[0]] })
        await open(computer)
        const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
        const preview = (await run('/preview', ask)).outcome!.preview!
        await run('/restore', { ...ask, token: preview.token, acceptMissing: true })
        await listCampaigns()
        const { chronicles } = await readLibrary()
        return { preview, texts: chronicles.filter((c) => c.id.startsWith('two')).map((c) => [c.campaign, c.chronicle]).sort() }
      }
      const edited = await back('second', 'Edited on the second computer')
      expect(edited.texts).toEqual([['Alpha', 'Edited on the second computer'], ['Beta', 'The ford']])
      // Not touched here, it goes along with the move.
      expect((await back('third', TWO.chronicle)).texts).toEqual([['Beta', 'The ford']])
    })

    it('keeps both when another computer with the same settings folder wrote the backup', async () => {
      const edit = (chronicle: string) => write(`${LIB}/two.json`, { ...TWO, chronicle })
      await afterwards(async () => {
        await fs.cp(path.join(work, 'pc'), path.join(work, 'twin'), { recursive: true })
        await edit('Written on the twin')
        await open('twin')
        await run('/run')
        await edit('Written here')
      })
      await open('pc')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
      expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ different: 1, older: 0 })
    })

    it('keeps both when it was edited on another computer, or can no longer be read here', async () => {
      const other = await afterwards(() => write(`${LIB}/two.json`, { ...TWO, chronicle: 'Written there' }), 'other')
      expect(other.preview).toMatchObject({ different: 1, older: 0 })
      expect(other.library).toHaveLength(3)
      await write(`${LIB}/two.json`, '{"id":"two","chron')
      await open('pc')
      const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[]).find((p) => p.place === 'main')!.record }
      expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ older: 0 })
    })
  })

  it('does not bring back a run whose chronicle has been written', async () => {
    const begun = '2026-12-01T10:00:00.000Z'
    await write('pc/config/run-jobs/job-2/run.json', { id: 'job-2', run: { id: 'job-2' }, state: 'waiting-for-answers', createdAt: begun, progress: { rawTranscript: 'words of two' } })
    await write('pc/config/run-jobs/job-3/run.json', { id: 'job-3', run: { id: 'job-3' }, state: 'paused', createdAt: begun, progress: { rawTranscript: 'words of three' } })
    await write('pc/config/runs/run-2.json', { runId: 'run-2', createdAt: begun, refinementState: { rawTranscript: 'words of two' } })
    await open('pc')
    await run('/run')
    for (const gone of ['run-jobs/job-2', 'run-jobs/job-3', 'runs/run-2.json']) await fs.rm(path.join(work, 'pc/config', gone), { recursive: true })
    await write('picked/.tomes/chronicle-library/two.json', { id: 'two', createdAt: '2026-12-01T12:00:00.000Z', chronicle: 'Written', originalTranscript: 'words of two' })
    const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
    const { outcome } = await run('/preview', ask)
    expect(outcome!.preview).toMatchObject({ new: 1, written: 2 })
    expect((await run('/restore', { ...ask, token: outcome!.preview!.token })).outcome?.restore).toMatchObject({ added: 1, written: 2 })
    expect((await fs.readdir(path.join(work, 'pc/config/run-jobs'))).sort()).toEqual(['job-1', 'job-3'])
    expect(await fs.readdir(path.join(work, 'pc/config/runs'))).toEqual(['run-1.json'])
    expect((await run('/preview', { ...ask, includeOlder: true })).outcome!.preview).toMatchObject({ new: 2, written: 0 })
    // A Reforge of another chronicle of that evening is not what it was for.
    await write('picked/.tomes/chronicle-library/two.json', { id: 'two', createdAt: '2026-12-01T12:00:00.000Z', chronicle: 'Again', originalTranscript: 'words of two', provider: 'gemini-reforge' })
    expect((await run('/preview', ask)).outcome!.preview).toMatchObject({ new: 2, written: 0 })
  })

  it('gives the older version of a paused run an id of its own', async () => {
    await open('pc')
    await run('/run')
    await write('pc/config/runs/run-1.json', { runId: 'run-1', paused: true, further: true })
    await write('pc/config/run-jobs/job-1/run.json', { id: 'job-1', run: { id: 'job-1' }, state: 'running' })
    const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
    const { outcome } = await run('/preview', ask)
    await run('/restore', { ...ask, token: outcome!.preview!.token })
    const second = async (dir: string) => (await fs.readdir(path.join(work, dir))).find((n) => n.includes('-restored-'))!
    const runFile = await second('pc/config/runs')
    expect(await readJson(`pc/config/runs/${runFile}`)).toEqual({ runId: runFile.replace('.json', ''), paused: true })
    const job = await second('pc/config/run-jobs')
    expect(await readJson(`pc/config/run-jobs/${job}/run.json`)).toEqual({ id: job, run: { id: job }, state: 'done' })
  })

  it('gives the older version of a made Wrapped an id of its own, so that both open', async () => {
    await open('pc')
    await write('pc/data/session-facts/made/w-1.json', { version: 1, id: 'w-1', tone: 'dark' })
    await run('/run')
    await write('pc/data/session-facts/made/w-1.json', { version: 1, id: 'w-1', tone: 'filthy' })
    const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
    const { outcome } = await run('/preview', ask)
    await run('/restore', { ...ask, token: outcome!.preview!.token })
    const files = (await fs.readdir(path.join(work, 'pc/data/session-facts/made'))).filter((n) => n.endsWith('.json')).sort()
    expect(files).toEqual([expect.stringMatching(/^w-1-restored-\w+\.json$/), 'w-1.json'])
    expect(await readJson(`pc/data/session-facts/made/${files[0]}`)).toEqual({ version: 1, id: files[0].replace('.json', ''), tone: 'dark' })
  })

  it('leaves a run that went on since the backup alone, also while it is still going', async () => {
    const save = (state: string, minute: number) =>
      write('pc/config/run-jobs/job-1/run.json', { id: 'job-1', run: { id: 'job-1' }, state, progress: { updatedAt: `2026-12-22T10:0${minute}:00.000Z` } })
    await open('pc')
    await save('running', 1)
    await run('/run')
    await save('running', 2)
    const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
    const { outcome } = await run('/preview', ask)
    await save('done', 3)
    const back = await run('/restore', { ...ask, token: outcome!.preview!.token })
    expect(back.outcome?.restore).toMatchObject({ added: 0, keptBoth: 0 })
    expect(await fs.readdir(path.join(work, 'pc/config/run-jobs'))).toEqual(['job-1'])
    expect((await readJson('pc/config/run-jobs/job-1/run.json')).state).toBe('done')
  })

  it('leaves out the mark of an upload under way, and tells the app when files are back', async () => {
    await write('pc/data/sessions/s1/importing-123', '')
    await write('pc/data/sessions/s1/original/importing-123', 'half')
    await write('pc/data/sessions/s1/original/craig.zip', 'zip')
    await open('pc')
    await run('/run')
    expect(await fs.readdir(path.join(work, 'picked/Recordings/s1'))).not.toContain('importing-123')
    expect(await fs.readdir(path.join(work, 'picked/Recordings/s1/original'))).toEqual(['craig.zip'])
    const told = vi.fn(async () => {})
    ;(await import('../index.js')).whenRestored(told)
    const ask = { place: 'main', record: ((await call('/points')).body.points as BackupPoint[])[0].record }
    const { outcome } = await run('/preview', ask)
    expect(told).not.toHaveBeenCalled()
    await run('/restore', { ...ask, token: outcome!.preview!.token })
    expect(told).toHaveBeenCalledOnce()
  })

  it('backs up nothing while the folder with the finished work is unplugged', async () => {
    vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'drive'))
    await fs.mkdir(path.join(work, 'drive'))
    await open('pc')
    await run('/run')
    await fs.rename(path.join(work, 'picked'), path.join(work, 'unplugged'))
    expect((await run('/run')).outcome?.problem).toMatchObject({ code: 'unreachable', message: expect.stringContaining('finished work') })
    await fs.rename(path.join(work, 'unplugged'), path.join(work, 'picked'))
    expect((await run('/run')).outcome?.backup).toMatchObject({ added: 0, removedInApp: 0 })
  })

  it.skipIf(process.platform === 'win32')('names a file it cannot copy once, and says what the backup did', async () => {
    await write('picked/Sessions/Campaign-Alpha/a\\b.docx', 'word')
    await open('pc')
    const { outcome } = await run('/run')
    expect(outcome?.problem).toMatchObject({ code: 'incomplete', files: ['Sessions/Campaign-Alpha/a\\b.docx'] })
    expect(outcome?.problem?.message).not.toMatch(/second copy/)
    expect(outcome?.backup?.files).toBeGreaterThan(5)
  })

  it('keeps a second copy of whatever lies in the backup folder itself, however it is spelled', async () => {
    vi.resetModules()
    const { tomesPlaces } = await import('./places.js')
    const spare = async () => (await tomesPlaces('id')).spare?.sources.map((s) => s.key) ?? []
    expect(await spare()).not.toContain('Recordings')
    vi.stubEnv('TUSKS_SESSIONS_DIR', path.join(work, 'picked', 'Recordings'))
    expect(await spare()).toContain('Recordings')
    await fs.symlink(path.join(work, 'picked'), path.join(work, 'other-name'))
    vi.stubEnv('TUSKS_BACKUP_DIR', path.join(work, 'other-name'))
    expect(await spare()).toEqual(expect.arrayContaining(['Sessions', 'Recordings']))
    expect((await tomesPlaces('id')).sameFolder).toBe(true)
  })

  it('stops when the drive the recordings are on is missing, at the first backup too', async () => {
    vi.stubEnv('TUSKS_SESSIONS_DIR', path.join(work, 'no-such-drive', 'sessions'))
    vi.doUnmock('../../../platform/appData.js')
    vi.resetModules()
    const { tomesPlaces } = await import('./places.js')
    const { requireNeeded } = await import('./compare.js')
    await expect(requireNeeded((await tomesPlaces('id')).main[0])).rejects.toMatchObject({ code: 'unreachable', message: expect.stringContaining('your recordings') })
  })

  it('answers in plain sentences, and refuses a second job and a path that is not a record', async () => {
    await open('pc')
    await run('/run')
    expect((await call('/preview', {})).status).toBe(404)
    expect((await run('/preview', { place: 'main', record: '../../pc/config/providers.enc' })).outcome?.problem?.code).toBe('no-backup')
    const both = await Promise.all([call('/run', {}), call('/run', {})])
    expect(both.map((r) => r.status).sort()).toEqual([202, 409])
    await vi.waitFor(async () => expect((await call('/status')).body.running).toBeNull())
  })
})
