// Campaigns against the whole app on a throw-away tree: real folders, real
// files, the real routes. What matters most here is what must NOT happen: an
// install with one campaign changes nowhere, and no file is ever lost.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { createSandbox, httpRequest, listen, type Sandbox } from '../../../testing/golden/harness.js'
import type { CampaignsReply, CampaignView } from '../../../../shared/contracts/campaigns.js'

const PORT = 5173
const renameFile = fs.rename.bind(fs)
let sandbox: Sandbox
let close: () => Promise<void>
let port: number
let configDir: string
let dataDir: string
let output: string

type Reply = { status: number; body: any }

async function api(method: string, url: string, body?: object): Promise<Reply> {
  const res = await httpRequest({ port, method, path: url, hostHeader: `127.0.0.1:${PORT}`, json: body })
  // A session's note is written once the answer is out.
  await (await import('../../library/index.js')).notesWritten()
  return { status: res.status, body: res.json ?? res.text }
}

async function boot(): Promise<void> {
  vi.resetModules()
  const { createApiApp } = await import('../../../index.js')
  const { loadAddons } = await import('../../../addons/loader.js')
  const appData = await import('../../../platform/appData.js')
  configDir = appData.configDir()
  dataDir = appData.dataDir()
  const app = createApiApp({ host: '127.0.0.1', port: PORT, lanWritesEnabled: false, bootId: 'campaigns' })
  await loadAddons(app)
  const srv = await listen(app)
  port = srv.port
  close = srv.close
}

/** Every file under `dir` with a checksum of its bytes. */
async function files(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile()) continue
    const abs = path.join(entry.parentPath, entry.name)
    out[path.relative(dir, abs).split(path.sep).join('/')] = createHash('sha256').update(await fs.readFile(abs)).digest('hex')
  }
  return out
}

/** Nothing in `before` is gone or changed, bar the files named. */
function expectKept(before: Record<string, string>, after: Record<string, string>, except: string[] = []): void {
  const kept = Object.fromEntries(Object.entries(before).filter(([name]) => !except.includes(name)))
  expect(after).toMatchObject(kept)
  for (const name of except) expect(Object.keys(after)).toContain(name)
}

const added = (before: Record<string, string>, after: Record<string, string>) =>
  Object.keys(after).filter((name) => !(name in before)).sort()

const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

const session = (campaign: string, sessionNumber: number, words = 'The company crossed the ford.') => ({
  campaign,
  sessionNumber,
  chronicle: words,
  groundedTranscript: `(DM) ${words}`,
})

const save = async (campaign: string, n: number, words?: string) =>
  (await api('POST', '/api/chronicle-library', session(campaign, n, words))).body as { id: string; campaignId?: string }

const saveWord = (campaign: string, n: number, words = 'The company crossed the ford.') =>
  api('POST', '/api/lore/save-chronicle', { campaign, sessionNumber: n, chronicle: words, mode: 'full' })

const list = async () => (await api('GET', '/api/campaigns')).body as CampaignsReply
const named = async (name: string) => (await list()).campaigns.find((c) => c.name === name) as CampaignView
const open = (id: string | null) => api('PUT', '/api/campaigns/open', { id })
const make = async (name: string, more: object = { home: 'own' }) => (await api('POST', '/api/campaigns', { name, ...more })).body as CampaignView

/** What a run begun now would read: the page names the open campaign. */
const shown = async () => documents((await api('GET', '/api/campaigns/open')).body.open?.id)
const documents = async (campaign?: string) => {
  const { body } = await api('GET', `/api/lore/documents${campaign ? `?campaign=${campaign}` : ''}`)
  return ((body.documents ?? []) as Array<{ relPath: string }>).map((d) => d.relPath).sort()
}

beforeEach(async () => {
  sandbox = await createSandbox('tt-campaigns-')
  output = sandbox.paths.lore
  vi.stubGlobal('fetch', async () => {
    throw new Error('network disabled')
  })
  await boot()
}, 60_000)

afterEach(async () => {
  await (await import('../../library/index.js')).notesWritten()
  await close()
  vi.unstubAllGlobals()
  await sandbox.restore()
})

describe('an install that has never kept campaigns apart', () => {
  const OLD_ID = '2026-01-05T10-00-00-000Z-aaaaaa'
  beforeEach(async () => {
    await api('GET', '/api/lore/status')
    await write(path.join(output, 'Sessions', 'PC-Alpha Road', 'Session-01-2026-01-05-full.docx'), 'an edited Word file')
    await write(path.join(output, 'World', 'Harbour.md'), '# Harbour\nA port.')
    await write(path.join(output, 'Transcripts', 'PC-Alpha Road', 'Session-01-2026-01-05-transcript.md'), 'words')
    await write(
      path.join(output, '.tomes', 'chronicle-library', `${OLD_ID}.json`),
      JSON.stringify({ id: OLD_ID, createdAt: '2026-01-05T10:00:00.000Z', ...session('PC-Alpha Road', 1) }),
    )
  })

  it('reads and lists as before, and writes nothing by being looked at', async () => {
    const before = await files(sandbox.root)
    expect(await documents()).toContain('World/Harbour.md')
    const { body } = await api('GET', '/api/chronicle-library')
    expect(body.chronicles).toHaveLength(1)
    expect(body.chronicles[0]).not.toHaveProperty('campaignId')
    expect((await api('GET', '/api/campaigns/open')).body).toEqual({ open: null })
    expect(await files(sandbox.root)).toEqual(before)
  })

  it('saves the next session where it always went, beside the untouched old ones', async () => {
    const before = await files(output)
    const saved = await save('PC-Alpha Road', 2)
    expect(saved.campaignId).toMatch(/^campaign-[0-9a-f]{16}$/)
    const word = await saveWord('PC-Alpha Road', 2)
    expect(word.body.relativeToLore).toMatch(/^Sessions\/PC-Alpha Road\/Session-02-/)
    const after = await files(output)
    expectKept(before, after)
    const day = new Date().toISOString().slice(0, 10)
    expect(added(before, after)).toEqual([
      '.tomes/campaigns.json',
      `.tomes/chronicle-library/${saved.id}.json`,
      'Obsidian notes/.tusks-not-lore',
      'Obsidian notes/PC-Alpha Road/Session 2.md',
      `Sessions/PC-Alpha Road/Session-02-${day}-full.docx`,
      `Transcripts/PC-Alpha Road/.tusks-not-lore`.replace('PC-Alpha Road/', ''),
      `Transcripts/PC-Alpha Road/Session-02-${day}-transcript.md`,
    ].sort())
  })

  it('gives a differently typed name the same id and keeps its folder as typed', async () => {
    const first = await save('PC-Alpha Road', 2)
    const second = await save('pc-alpha  road', 3)
    expect(second.campaignId).toBe(first.campaignId)
    expect(Object.keys(await files(output)).some((f) => f.startsWith('Transcripts/pc-alpha  road/') || f.startsWith('Transcripts/pc-alpha road/'))).toBe(true)
  })

  it('turned on, still reads the same notes and lore, and changes no file but its own', async () => {
    const notes = path.join(sandbox.root, 'notes')
    await write(path.join(notes, 'People.md'), '# PC-Alpha')
    await api('PUT', '/api/input-folder', { path: notes })
    const loreBefore = await documents()
    const [outputBefore, notesBefore] = [await files(output), await files(notes)]

    const campaign = await named('PC-Alpha Road')
    expect((await open(campaign.id)).body.open.name).toBe('PC-Alpha Road')

    expect(await documents()).toEqual(loreBefore)
    expect(await documents(campaign.id)).toEqual(loreBefore)
    expect((await api('GET', '/api/input-folder')).body.path).toBe(notes)
    expect(added(outputBefore, await files(output))).toEqual(['.tomes/campaigns.json'])
    expectKept(outputBefore, await files(output))
    expect(await files(notes)).toEqual(notesBefore)

    await open(null)
    expect((await api('GET', '/api/input-folder')).body.path).toBe(notes)
    expect(await documents()).toEqual(loreBefore)
  })

  it('reads the same Output folder documents on and off, with no notes folder', async () => {
    const loreBefore = await documents()
    await open((await named('PC-Alpha Road')).id)
    expect(await shown()).toEqual(loreBefore)
  })

  describe('opening another names the one played now', () => {
    let notes: string
    let beta: CampaignView
    const openOver = (playedNow: object) => api('PUT', '/api/campaigns/open', { id: beta.id, playedNow })
    beforeEach(async () => {
      notes = path.join(sandbox.root, 'notes')
      await write(path.join(notes, 'People.md'), '# PC-Alpha')
      await api('PUT', '/api/input-folder', { path: notes })
      beta = await make('PC-Beta Deep')
    })

    it('which keeps the Input folder in use, and the other gets none', async () => {
      const [outputBefore, notesBefore] = [await files(output), await files(notes)]
      expect((await openOver({ campaign: 'PC-Alpha Road' })).body.open.name).toBe('PC-Beta Deep')
      expect((await named('PC-Alpha Road')).notes?.path).toBe(notes)
      expect((await named('PC-Beta Deep')).notes).toBeNull()
      expect(await shown()).toEqual([])
      expectKept(outputBefore, await files(output), ['.tomes/campaigns.json'])
      expect(await files(notes)).toEqual(notesBefore)
    })

    it('and lists it when its name was only typed', async () => {
      await openOver({ campaign: 'PC-Gamma' })
      expect(await named('PC-Gamma')).toMatchObject({ home: 'shared', notes: { path: notes } })
    })

    it('which goes back to a folder of its own that it had before', async () => {
      await openOver({ campaign: 'PC-Alpha Road' })
      await open(null)
      const other = path.join(sandbox.root, 'other-notes')
      await write(path.join(other, 'Else.md'), '# Else')
      await api('PUT', '/api/input-folder', { path: other })
      await openOver({ campaign: 'PC-Alpha Road' })
      expect((await named('PC-Alpha Road')).notes?.path).toBe(notes)
    })

    it('which gets no folder that is another\'s, after a stop in between', async () => {
      await openOver({ campaign: 'PC-Alpha Road' })
      await open(null)
      expect((await api('GET', '/api/input-folder')).body.path).toBe(notes)
      const alpha = await named('PC-Alpha Road')
      await api('PUT', '/api/campaigns/open', { id: alpha.id, playedNow: { campaign: 'PC-Beta Deep' } })
      expect((await named('PC-Beta Deep')).notes).toBeNull()
      expect((await named('PC-Alpha Road')).notes?.path).toBe(notes)
    })

    it('and gives nobody a folder that may be another\'s, now or at the next switch', async () => {
      const alpha = await named('PC-Alpha Road')
      const over = (id: string, campaign?: string) => api('PUT', '/api/campaigns/open', { id, playedNow: campaign && { campaign } })
      expect((await list()).inputFolderStays).toBe(true)
      await over(alpha.id, 'PC-Beta Deep')
      await over(beta.id)
      await over(alpha.id)
      expect((await list()).campaigns.map((c) => c.notes)).toEqual([null, null])
    })

    it('and says so once no folder stays with the one played now', async () => {
      await api('PUT', '/api/input-folder', { path: '' })
      await openOver({ campaign: 'PC-Alpha Road' })
      await open(null)
      await api('PUT', '/api/input-folder', { path: notes })
      const said = await list()
      await openOver({ campaign: 'PC-Alpha Road' })
      expect([said.inputFolderStays, (await named('PC-Alpha Road')).notes]).toEqual([false, null])
    })

    it('and does neither when the other is gone from the list', async () => {
      const before = await files(output)
      expect((await api('PUT', '/api/campaigns/open', { id: 'campaign-gone', playedNow: { campaign: 'PC-Gamma' } })).status).not.toBe(200)
      expect(await files(output)).toEqual(before)
      expect((await openOver({ campaign: 7 })).status).toBe(400)
      expect((await api('GET', '/api/campaigns/open')).body.open).toBeNull()
    })
  })
})

describe('campaigns kept apart', () => {
  let alpha: CampaignView
  let alphaNotes: string
  beforeEach(async () => {
    await api('GET', '/api/lore/status')
    await save('PC-Alpha Road', 1)
    alphaNotes = path.join(sandbox.root, 'alpha-notes')
    await write(path.join(alphaNotes, 'People.md'), '# PC-Alpha')
    await api('PUT', '/api/input-folder', { path: alphaNotes })
    alpha = await named('PC-Alpha Road')
    await open(alpha.id)
  })

  it('switches the notes and the save folders together, and back', async () => {
    const beta = await make('PC-Beta Deep')
    await open(beta.id)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
    expect(await shown()).toEqual([])

    const betaNotes = path.join(sandbox.root, 'beta-notes')
    await write(path.join(betaNotes, 'Caves.md'), '# Caves')
    await api('PUT', '/api/input-folder', { path: betaNotes })
    const saved = await save('PC-Beta Deep', 1)
    await saveWord('PC-Beta Deep', 1)
    expect((await api('GET', '/api/lore/status')).body.campaign).toEqual({ path: path.join(output, 'PC-Beta Deep'), within: 'PC-Beta Deep', sessionsCount: 1 })
    const own = Object.keys(await files(path.join(output, 'PC-Beta Deep')))
    expect(own).toEqual(
      expect.arrayContaining([
        'campaign-folder.json',
        `.tomes/chronicle-library/${saved.id}.json`,
        expect.stringMatching(/^Sessions\/Session-01-/),
        expect.stringMatching(/^Transcripts\/Session-01-/),
      ]),
    )

    await open(alpha.id)
    expect(await shown()).toEqual(['People.md'])
    // A run of the other campaign, still going, reads its own.
    expect(await documents(beta.id)).toEqual(['Caves.md'])
    await open(beta.id)
    expect(await shown()).toEqual(['Caves.md'])
    expect((await list()).campaigns.map((c) => c.sessions)).toEqual([1, 1])
    expect((await api('GET', '/api/chronicle-library')).body.chronicles).toHaveLength(2)
  })

  it('files a session by the campaign its run began with, whichever is open and whatever name it carries', async () => {
    const beta = await make('PC-Beta Deep')
    await open(alpha.id)
    const run = { ...session('a name of before', 1), campaignId: beta.id }
    const { body } = await api('POST', '/api/chronicle-library', run)
    expect(body).toMatchObject({ campaign: 'PC-Beta Deep', campaignId: beta.id })
    expect(Object.keys(await files(path.join(output, 'PC-Beta Deep')))).toContain(`.tomes/chronicle-library/${body.id}.json`)
    expect((await list()).campaigns.map((c) => c.sessions)).toEqual([1, 1])
  })

  it('keeps what one campaign saved out of the lore of another', async () => {
    const beta = await make('PC-Beta Deep')
    await saveWord('PC-Beta Deep', 1)
    await saveWord('PC-Alpha Road', 1)
    await save('PC-Gamma', 1)
    await saveWord('PC-Gamma', 1)
    await api('PUT', '/api/input-folder', { path: '' })
    const mine = await documents(alpha.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatch(/^Sessions\/PC-Alpha Road\//)
    expect((await documents(beta.id)).every((d) => d.startsWith('Sessions/Session-01-'))).toBe(true)
  })

  it('refuses a name in use and folders it must not write to', async () => {
    const refused = async (body: object) => (await api('POST', '/api/campaigns', body)).status
    expect(await refused({ name: ' pc-alpha  ROAD', home: 'own' })).toBe(409)
    expect(await refused({ name: ' ', home: 'own' })).toBe(409)
    expect(await refused({ name: 'PC-Delta' })).toBe(400)
    for (const folder of [output, path.join(output, 'Sessions'), alphaNotes, path.dirname(output), dataDir, 'relative', path.join(sandbox.root, 'missing')]) {
      expect(await refused({ name: 'PC-Delta', home: 'elsewhere', folder }), folder).toBe(409)
    }
    expect((await files(alphaNotes))).not.toHaveProperty('campaign-folder.json')
  })

  it('never takes over a folder that is already there', async () => {
    await write(path.join(output, 'PC-Beta Deep', 'mine.txt'), 'mine')
    const beta = await make('PC-Beta Deep')
    expect(beta.folder).toBe('PC-Beta Deep (2)')
    expect((await make('Sessions')).folder).toBe('Sessions (2)')
    expect(Object.keys(await files(path.join(output, 'PC-Beta Deep')))).toEqual(['mine.txt'])
  })

  it('with its folder away, keeps the session, saves no Word file and reads nobody else\'s lore', async () => {
    const drive = path.join(sandbox.root, 'drive')
    await fs.mkdir(drive)
    const beta = await make('PC-Beta Deep', { home: 'elsewhere', folder: drive })
    const first = await save('PC-Beta Deep', 1)
    await fs.rename(drive, `${drive}-unplugged`)
    // An empty folder where the drive was, as a computer or Docker may leave.
    await fs.mkdir(drive)

    const second = await save('PC-Beta Deep', 2)
    expect((await saveWord('PC-Beta Deep', 2)).status).toBe(409)
    expect((await api('GET', `/api/lore/documents?campaign=${beta.id}`)).status).toBe(500)
    expect(await files(drive)).toEqual({})
    expect((await named('PC-Beta Deep')).reachable).toBe(false)
    expect((await api('GET', `/api/chronicle-library/${second.id}`)).status).toBe(200)

    await fs.rmdir(drive)
    await fs.rename(`${drive}-unplugged`, drive)
    const ids = (await api('GET', `/api/campaigns/${beta.id}/sessions`)).body.chronicles.map((c: { id: string }) => c.id)
    expect(ids.sort()).toEqual([first.id, second.id].sort())

    // The transcript that had nowhere to go is written at the next save.
    const transcripts = async () => (await fs.readdir(path.join(drive, 'Transcripts'))).filter((n) => n.startsWith('Session-02'))
    expect(await transcripts()).toEqual([])
    await api('PUT', `/api/chronicle-library/${second.id}`, { extras: {} })
    expect(await transcripts()).toHaveLength(1)
  })

  it('finds a folder kept elsewhere again, and takes no other for it', async () => {
    const drive = path.join(sandbox.root, 'drive')
    await fs.mkdir(drive)
    const beta = await make('PC-Beta Deep', { home: 'elsewhere', folder: drive })
    await fs.rename(drive, `${drive}2`)
    expect((await api('PUT', '/api/campaigns/folder', { id: beta.id, folder: alphaNotes })).status).toBe(409)
    expect((await api('PUT', '/api/campaigns/folder', { id: beta.id, folder: `${drive}2` })).status).toBe(200)
    expect((await named('PC-Beta Deep')).reachable).toBe(true)
    // An empty one never takes the place of a known one, which may be back later.
    // On a computer that knows none, it is where a backup brings it back to.
    const empty = path.join(sandbox.root, 'empty')
    await fs.mkdir(empty)
    expect((await api('PUT', '/api/campaigns/folder', { id: beta.id, folder: empty })).status).toBe(409)
    const local = path.join(configDir, 'campaigns.json')
    await fs.writeFile(local, JSON.stringify({ ...JSON.parse(await fs.readFile(local, 'utf8')), places: {} }))
    expect((await api('PUT', '/api/campaigns/folder', { id: beta.id, folder: empty })).status).toBe(200)
    expect(JSON.parse(await fs.readFile(path.join(empty, 'campaign-folder.json'), 'utf8'))).toMatchObject({ id: beta.id })
    expect((await named('PC-Beta Deep')).reachable).toBe(true)
  })

  it('finds its campaigns again when the list is lost', async () => {
    const beta = await make('PC-Beta Deep')
    const saved = await save('PC-Beta Deep', 1)
    await fs.rm(path.join(output, '.tomes', 'campaigns.json'))
    await fs.rm(path.join(configDir, 'campaigns.json'))
    const again = await named('PC-Beta Deep')
    expect(again).toMatchObject({ id: beta.id, home: 'own', folder: 'PC-Beta Deep', sessions: 1 })
    expect((await named('PC-Alpha Road')).id).toBe(alpha.id)
    expect((await api('GET', `/api/chronicle-library/${saved.id}`)).status).toBe(200)
  })

  it('keeps a damaged list beside the new one', async () => {
    await fs.writeFile(path.join(output, '.tomes', 'campaigns.json'), '{ "campaigns": [')
    expect((await api('GET', '/api/saved-files')).body.problems).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'campaigns' })]))
    await make('PC-Beta Deep')
    const names = Object.keys(await files(path.join(output, '.tomes')))
    expect(names.some((n) => n.startsWith('campaigns.json.damaged'))).toBe(true)
    expect((await named('PC-Alpha Road')).id).toBe(alpha.id)
  })

  it('keeps the notes copy of a campaign that is not open', async () => {
    const plan = async (name: string) =>
      api('POST', '/api/input-folder/copy/plan', { name, isObsidianVault: false, files: [{ path: 'A.md', size: 3, modifiedMs: 1 }] })
    const read = async (name: string) => {
      const { uploadId } = (await plan(name)).body
      await api('POST', '/api/input-folder/copy/files', { uploadId, files: [{ path: 'A.md', text: 'abc', modifiedMs: 1 }] })
      return api('POST', '/api/input-folder/copy/finish', { uploadId })
    }
    expect((await read('Alpha copy')).status).toBe(200)
    const beta = await make('PC-Beta Deep')
    await open(beta.id)
    expect((await plan('Alpha copy')).status).toBe(400)
    expect((await read('Beta copy')).status).toBe(200)
    await api('PUT', '/api/input-folder', { path: '' })
    await open(alpha.id)
    expect(await shown()).toEqual(['A.md'])
  })
})

describe('moving a session', () => {
  let alpha: CampaignView
  let beta: CampaignView
  beforeEach(async () => {
    await api('GET', '/api/lore/status')
    await save('PC-Alpha Road', 9)
    alpha = await named('PC-Alpha Road')
    await open(alpha.id)
    beta = await make('PC-Beta Deep')
  })
  const move = (to: string, body: object) => api('POST', `/api/campaigns/${to}/sessions`, body)

  it('files it there, copies its files and deletes nothing but the note it makes anew', async () => {
    const { id } = await save('PC-Alpha Road', 4)
    const word = (await saveWord('PC-Alpha Road', 4)).body.written as string
    const edited = path.join(path.dirname(word), 'Session-04-2026-02-02-full.docx')
    await fs.copyFile(word, edited)
    await fs.appendFile(edited, 'edited')
    await api('PUT', '/api/session-ledgers', { campaign: 'PC-Alpha Road', sessionNumber: 4, lines: ['The ford was crossed.'] })
    const before = await files(sandbox.root)

    const { body } = await move(beta.id, { sessionId: id })
    expect(body).toMatchObject({ ok: true, notCopied: [] })
    expect(body.copied).toHaveLength(3)

    const after = await files(sandbox.root)
    const left = Object.keys(before).filter((f) => f.endsWith(`${id}.json`))
    const ledger = Object.keys(before).filter((f) => f.endsWith('session-4.json'))
    expect([left.length, ledger.length]).toEqual([1, 1])
    // The ledger it leaves behind is set aside under another name, as it was.
    // Its note goes along: nobody had changed it.
    const note = Object.keys(before).filter((f) => f.endsWith('Obsidian notes/PC-Alpha Road/Session 4.md'))
    expect(note).toHaveLength(1)
    const { [ledger[0]]: ledgerSum, [note[0]]: _note, ...others } = before
    expect(Object.keys(after)).not.toContain(note[0])
    expectKept(others, after, left)
    expect(Object.values(after)).toContain(ledgerSum)
    expect((await api('GET', `/api/chronicle-library/${id}`)).body).toMatchObject({ campaign: 'PC-Beta Deep', campaignId: beta.id, chronicle: 'The company crossed the ford.' })
    expect((await api('GET', '/api/chronicle-library')).body.chronicles).toHaveLength(2)
    expect((await api('GET', `/api/campaigns/${beta.id}/sessions`)).body.chronicles).toHaveLength(1)
    const seed = async (campaign: string) => (await api('GET', `/api/session-ledgers/seed?campaign=${encodeURIComponent(campaign)}&session=5`)).body.kind
    expect([await seed('PC-Beta Deep'), await seed('PC-Alpha Road')]).toEqual(['saved', 'none'])

    // And home again: one session, never two.
    expect((await move(alpha.id, { sessionId: id })).body.ok).toBe(true)
    expect((await api('GET', '/api/chronicle-library')).body.chronicles).toHaveLength(2)
    expect((await api('GET', `/api/chronicle-library/${id}`)).body.campaign).toBe('PC-Alpha Road')
    expectKept(others, await files(sandbox.root), left)
  })

  it.each(['PC-Alpha rode.', 'PC-Alpha (Player 1) rode.'])('puts the new campaign in a Word file that reads "%s"', async (words) => {
    const { id } = (
      await api('POST', '/api/chronicle-library', {
        ...session('PC-Alpha Road', 4, 'PC-Alpha (Player 1) rode.'),
        groundedTranscript: '[PC-Alpha (Player 1)] I ride.',
      })
    ).body
    await saveWord('PC-Alpha Road', 4, words)
    const { body } = await move(beta.id, { sessionId: id })
    const text = new AdmZip((body.copied as string[]).find((f) => f.endsWith('.docx'))).readAsText('word/document.xml')
    expect(text).toContain('PC-Beta Deep')
    expect(text).toContain(words)
  })

  it('asks before giving a campaign two sessions of one number', async () => {
    const one = await save('PC-Alpha Road', 4, 'One.')
    const two = await save('PC-Beta Deep', 4, 'Two.')
    const before = await files(sandbox.root)
    expect((await move(beta.id, { sessionId: one.id })).body).toEqual({ ok: false, reason: 'number-taken', sessionNumber: 4 })
    expect(await files(sandbox.root)).toEqual(before)
    expect((await move(beta.id, { sessionId: one.id, keepBoth: true })).body.ok).toBe(true)
    const texts = await Promise.all([one, two].map(async ({ id }) => (await api('GET', `/api/chronicle-library/${id}`)).body.chronicle))
    expect(texts).toEqual(['One.', 'Two.'])
    // Its note, which nobody had changed, went along.
    const { 'lore/Obsidian notes/PC-Alpha Road/Session 4.md': _note, ...others } = before
    expectKept(others, await files(sandbox.root), Object.keys(before).filter((f) => f.endsWith(`${one.id}.json`)))
  })

  it('names a Word file it can\'t tell apart from another session\'s, and leaves it', async () => {
    const { id } = await save('PC-Alpha Road', 4, 'One.')
    await save('PC-Alpha Road', 4, 'Another telling.')
    await saveWord('PC-Alpha Road', 4, 'Another telling.')
    const { body } = await move(beta.id, { sessionId: id })
    expect(body.notCopied).toHaveLength(1)
    expect(body.copied).toHaveLength(1)
  })

  it('moves nothing when the other folder is away', async () => {
    const { id } = await save('PC-Alpha Road', 4)
    await fs.rename(path.join(output, 'PC-Beta Deep'), path.join(sandbox.root, 'gone'))
    const before = await files(sandbox.root)
    expect((await move(beta.id, { sessionId: id })).status).toBe(500)
    expect(await files(sandbox.root)).toEqual(before)
  })

  it('never writes over a ledger, there and back again', async () => {
    const one = await save('PC-Alpha Road', 4, 'One.')
    await save('PC-Beta Deep', 4, 'Two.')
    const ledger = (campaign: string, line: string) => api('PUT', '/api/session-ledgers', { campaign, sessionNumber: 4, lines: [line] })
    await ledger('PC-Alpha Road', 'Alpha crossed the ford.')
    await ledger('PC-Beta Deep', 'Beta dug a well.')
    await move(beta.id, { sessionId: one.id, keepBoth: true })
    await move(alpha.id, { sessionId: one.id })
    const seed = async (campaign: string) => JSON.stringify((await api('GET', `/api/session-ledgers/seed?campaign=${encodeURIComponent(campaign)}&session=5`)).body)
    expect(await seed('PC-Alpha Road')).toContain('Alpha crossed the ford.')
    expect(await seed('PC-Beta Deep')).toContain('Beta dug a well.')
  })

  const evening = (chronicleIds: string[], campaign: string, id = 's-1') => ({
    chronicleIds, campaign, foundrySessions: [id], startedAt: '2027-01-08T19:00:00Z', fileName: 'dice.csv',
    csv: ['session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note',
      `${id},e1,2027-01-08 19:00:00,0,start,,Table-GM,,,,,,,,,,"Tusk session file version 1, foundry, started 2027-01-08 19:00:00 UTC"`,
      `${id},e2,,10,roll,Old Stabby,Player-Two,attack,Longsword,17,12,Monster-One,,,,,`].join('\r\n'),
    warnings: [], speakers: ['PC-Beta (Player-Two)'], times: 'order', offset: 0,
    reading: { turns: [], parts: 0, unread: 0, rejected: 0, model: '' },
    result: { turns: [], unmatched: [], loose: [] },
  })
  const dice = async () => (await api('GET', '/api/session-rolls')).body.evenings as Array<{ id: string; campaign: string }>
  const names = async (campaign: string) => (await api('GET', `/api/session-rolls/names?campaign=${encodeURIComponent(campaign)}`)).body
  const moveTo = (to: string, sessionId: string, more = {}) => api('POST', `/api/campaigns/${to}/sessions`, { sessionId, ...more })

  it('takes its dice along, with who is who in them and nobody else', async () => {
    const its = await save('Salt Crown', 7)
    expect((await api('PUT', '/api/session-rolls', evening([its.id], 'Salt Crown'))).status).toBe(200)
    await api('PUT', '/api/session-rolls/names', { campaign: 'Salt Crown', links: { 'Old Stabby': 'PC-Beta (Player-Two)', Elsewhere: 'dm' }, dm: 'DM-One' })
    const deep = await make('Deep Road')
    await moveTo(deep.id, its.id)
    expect((await dice()).map((e) => e.campaign)).toEqual(['Deep Road'])
    expect(await names('Deep Road')).toEqual({ links: { 'Old Stabby': 'PC-Beta (Player-Two)' }, dm: 'DM-One' })
    expect((await names('Salt Crown')).links).toHaveProperty('Elsewhere')
    // Back again: what was chosen in the campaign itself stands, and what it lacks is filled in.
    await api('PUT', '/api/session-rolls/names', { campaign: 'Salt Crown', links: { 'Old Stabby': 'dm' } })
    await moveTo((await named('Salt Crown')).id, its.id)
    expect((await dice()).map((e) => e.campaign)).toEqual(['Salt Crown'])
    expect(await names('Salt Crown')).toEqual({ links: { 'Old Stabby': 'dm' }, dm: 'DM-One' })
  })

  it('files dice that were still being read when the session moved with the session', async () => {
    const its = await save('Salt Crown', 7)
    await api('PUT', '/api/session-rolls/names', { campaign: 'Salt Crown', links: { 'Old Stabby': 'PC-Beta (Player-Two)' } })
    await api('PUT', '/api/session-rolls/names', { campaign: 'Deep Road', links: { Own: 'dm' } })
    await moveTo((await make('Deep Road')).id, its.id)
    await api('PUT', '/api/session-rolls', evening([its.id], 'Salt Crown'))
    expect((await dice()).map((e) => e.campaign)).toEqual(['Deep Road'])
    expect((await names('Deep Road')).links).toEqual({ Own: 'dm', 'Old Stabby': 'PC-Beta (Player-Two)' })
  })

  it('leaves the dice where they are while a chronicle of theirs is out of reach', async () => {
    await make('Deep Road')
    const [first, reforged] = [await save('Deep Road', 7), await save('Salt Crown', 7, 'Told again.')]
    await api('PUT', '/api/session-rolls', evening([first.id, reforged.id], 'Deep Road'))
    await renameFile(path.join(output, 'Deep Road'), path.join(output, '..', 'away'))
    await api('PUT', '/api/session-rolls', evening([first.id, reforged.id], 'Deep Road'))
    await moveTo((await named('PC-Beta Deep')).id, reforged.id)
    expect((await dice())[0].campaign).toBe('Deep Road')
    await renameFile(path.join(output, '..', 'away'), path.join(output, 'Deep Road'))
  })

  it('writes over no list of names it can\'t read', async () => {
    const its = await save('Salt Crown', 7)
    await api('PUT', '/api/session-rolls', evening([its.id], 'Salt Crown'))
    await api('PUT', '/api/session-rolls/names', { campaign: 'Salt Crown', links: { 'Old Stabby': 'dm' } })
    const folder = path.join(dataDir, 'session-rolls', 'names')
    const [first] = await fs.readdir(folder)
    await api('PUT', '/api/session-rolls/names', { campaign: 'Deep Road', links: { Own: 'dm' } })
    const damaged = path.join(folder, (await fs.readdir(folder)).find((f) => f !== first)!)
    await fs.writeFile(damaged, '{"links":{"Own"')
    await moveTo((await make('Deep Road')).id, its.id)
    expect((await dice()).map((e) => e.campaign)).toEqual(['Deep Road'])
    expect(await fs.readFile(damaged, 'utf8')).toBe('{"links":{"Own"')
    // Chosen afresh there: the damaged list is kept beside the new one.
    await api('PUT', '/api/session-rolls/names', { campaign: 'Deep Road', links: { New: 'dm' } })
    const kept = (await fs.readdir(folder)).find((f) => f.includes('.damaged-'))!
    expect(await fs.readFile(path.join(folder, kept), 'utf8')).toBe('{"links":{"Own"')
  })

  it('keeps dice and who is who together when a campaign has another name', async () => {
    const its = await save('Salt Crown', 7)
    // Named before the dice were ever read, and before the campaign was listed.
    await api('PUT', '/api/session-rolls', evening([its.id], 'Salt Crown'))
    await api('PUT', '/api/session-rolls/names', { campaign: 'Salt Crown', links: { 'Old Stabby': 'dm' } })
    const { id } = await named('Salt Crown')
    expect((await dice())[0]).toMatchObject({ campaign: 'Salt Crown', campaignId: id })
    for (const file of [path.join(output, '.tomes', 'campaigns.json'), path.join(configDir, 'campaigns.json')]) {
      await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replaceAll('Salt Crown', 'Silver Crown'))
    }
    expect(await names('Silver Crown')).toEqual({ links: { 'Old Stabby': 'dm' } })
    expect((await api('GET', `/api/session-rolls/names?campaign=Salt%20Crown&campaignId=${id}`)).body).toEqual({ links: { 'Old Stabby': 'dm' } })
  })

  it('leaves the dice while another chronicle of that evening stays', async () => {
    const [first, reforged] = [await save('Salt Crown', 7), await save('Salt Crown', 7, 'Told again.')]
    await api('PUT', '/api/session-rolls', evening([first.id, reforged.id], 'Salt Crown'))
    const deep = await make('Deep Road')
    await moveTo(deep.id, reforged.id)
    expect((await dice())[0].campaign).toBe('Salt Crown')
    // On to a third campaign, and back: the original has still not moved.
    await moveTo((await make('Far Coast')).id, reforged.id)
    expect((await dice())[0].campaign).toBe('Salt Crown')
    await moveTo(deep.id, reforged.id)
    await moveTo(deep.id, first.id, { keepBoth: true })
    expect((await dice())[0].campaign).toBe('Deep Road')
  })

  it('says that the list is not whole while a campaign can\'t be reached', async () => {
    const deep = await make('Deep Road')
    const its = await save('Deep Road', 1)
    expect((await api('GET', '/api/chronicle-library')).body).not.toHaveProperty('partial')
    await renameFile(deep.saveFolder ?? path.join(output, 'Deep Road'), path.join(output, '..', 'away'))
    const { body } = await api('GET', '/api/chronicle-library')
    expect(body.partial).toBe(true)
    expect(body.chronicles.map((c: { id: string }) => c.id)).not.toContain(its.id)
    await renameFile(path.join(output, '..', 'away'), path.join(output, 'Deep Road'))
    expect((await api('GET', '/api/chronicle-library')).body).not.toHaveProperty('partial')
    // The Output folder itself.
    await renameFile(output, `${output}-away`)
    expect((await api('GET', '/api/chronicle-library')).body.partial).toBe(true)
    await renameFile(`${output}-away`, output)
  })

  it('a rename to another campaign writes no transcript over that campaign\'s own', async () => {
    const [its, other] = [await save('Salt Crown', 7, 'The ford.'), await save('Deep Road', 7, 'The mine.')]
    const before = await files(path.join(output, 'Transcripts', 'Deep Road'))
    await api('PUT', `/api/chronicle-library/${its.id}`, { campaign: 'Deep Road', sessionNumber: 7, groundedTranscript: '(DM) The ford.' })
    const after = await files(path.join(output, 'Transcripts', 'Deep Road'))
    expectKept(before, after)
    expect(added(before, after)).toHaveLength(1)
    expect((await api('GET', `/api/chronicle-library/${other.id}`)).body.groundedTranscript).toBe('(DM) The mine.')
  })

  it('never gives one campaign the folder of another opened while it was being looked at', async () => {
    const [alphaNotes, betaNotes] = [path.join(sandbox.root, 'slow-alpha'), path.join(sandbox.root, 'beta-notes')]
    await write(path.join(alphaNotes, 'A.md'), 'a')
    await write(path.join(betaNotes, 'B.md'), 'b')
    const alpha = await make('PC-Slow')
    await open(alpha.id)
    await api('PUT', '/api/input-folder', { path: alphaNotes })
    await open(beta.id)
    await api('PUT', '/api/input-folder', { path: betaNotes })

    const stat = fs.stat.bind(fs)
    for (const ask of [
      () => api('POST', '/api/input-folder/refresh', { campaign: alpha.id }),
      () => api('PUT', '/api/input-folder', { path: alphaNotes, campaign: alpha.id }),
    ]) {
      await open(alpha.id)
      let switched = false
      const slow = vi.spyOn(fs, 'stat').mockImplementation(async (p, ...rest) => {
        if (p === alphaNotes && !switched) {
          switched = true
          await open(beta.id)
        }
        return stat(p as string, ...(rest as []))
      })
      await ask()
      slow.mockRestore()
      expect(switched).toBe(true)
      expect((await api('GET', '/api/input-folder')).body).toMatchObject({ path: betaNotes, count: 1 })
    }
    // A yes about one campaign's folder is no answer for the one open now.
    expect((await api('POST', '/api/input-folder/refresh', { campaign: alpha.id, replace: true })).status).toBe(400)
  })

  it('remembers where a session came from when it is filed under a campaign that did not exist', async () => {
    const its = await save('Salt Crown', 7, 'The ford.')
    const { body } = await api('PUT', `/api/chronicle-library/${its.id}`, { campaign: 'Brand New', sessionNumber: 7 })
    expect(body).toMatchObject({ campaign: 'Brand New', movedFrom: [{ campaign: 'Salt Crown', sessionNumber: 7 }] })
    // The same campaign typed another way is no move.
    const again = await api('PUT', `/api/chronicle-library/${its.id}`, { campaign: 'brand new', sessionNumber: 7 })
    expect(again.body.movedFrom).toHaveLength(1)
  })

  it('leaves out a Word file that an earlier session of that number left behind', async () => {
    const first = await save('PC-Alpha Road', 4, 'One.')
    await saveWord('PC-Alpha Road', 4, 'One.')
    await move(beta.id, { sessionId: first.id })
    const second = await save('PC-Alpha Road', 4, 'Two.')
    const gamma = await make('PC-Gamma')
    const { body } = await move(gamma.id, { sessionId: second.id })
    expect(body.notCopied).toHaveLength(1)
    expect(Object.keys(await files(path.join(output, 'PC-Gamma', 'Sessions')))).toEqual([])
  })

  it('writes no transcript over another session\'s after a move', async () => {
    const one = await save('PC-Alpha Road', 4, 'One.')
    await save('PC-Beta Deep', 4, 'Two.')
    await move(beta.id, { sessionId: one.id, keepBoth: true })
    const dir = path.join(output, 'PC-Beta Deep', 'Transcripts')
    const before = await files(dir)
    await api('PUT', `/api/chronicle-library/${one.id}`, { groundedTranscript: '(DM) One, repaired.' })
    const own = Object.keys(before).filter((name) => name.endsWith('(2).md'))
    expect(own).toHaveLength(1)
    const after = await files(dir)
    expectKept(before, after, own)
    expect(Object.keys(after)).toEqual(Object.keys(before))
    expect(await fs.readFile(path.join(dir, own[0]), 'utf8')).toContain('One, repaired.')
  })

  it('brings back a session\'s own ledger, not one that was there', async () => {
    const one = await save('PC-Alpha Road', 4, 'One.')
    const two = await save('PC-Beta Deep', 4, 'Two.')
    for (const [campaign, line] of [['PC-Alpha Road', 'Alpha crossed the ford.'], ['PC-Beta Deep', 'Beta dug a well.']]) {
      await api('PUT', '/api/session-ledgers', { campaign, sessionNumber: 4, lines: [line] })
    }
    await move(beta.id, { sessionId: one.id, keepBoth: true })
    await api('DELETE', `/api/chronicle-library/${two.id}`)
    await move(alpha.id, { sessionId: one.id })
    const seed = await api('GET', '/api/session-ledgers/seed?campaign=PC-Alpha%20Road&session=5')
    expect(JSON.stringify(seed.body)).toContain('Alpha crossed the ford.')
  })

  it('keeps an edit saved at the same moment', async () => {
    const { id } = await save('PC-Alpha Road', 4)
    for (let n = 0; n < 10; n += 1) {
      const [edit] = await Promise.all([
        api('PUT', `/api/chronicle-library/${id}`, { chronicle: `Edit ${n}.` }),
        move(n % 2 ? alpha.id : beta.id, { sessionId: id }),
      ])
      expect(edit.status).toBe(200)
      const now = (await api('GET', `/api/chronicle-library/${id}`)).body
      expect([now.chronicle, now.campaignId]).toEqual([`Edit ${n}.`, n % 2 ? alpha.id : beta.id])
    }
  })
})

describe('when something goes wrong, or is switched half way', () => {
  let alpha: CampaignView
  let beta: CampaignView
  let alphaNotes: string
  let betaNotes: string
  beforeEach(async () => {
    await api('GET', '/api/lore/status')
    await save('PC-Alpha Road', 1)
    alphaNotes = path.join(sandbox.root, 'alpha-notes')
    betaNotes = path.join(sandbox.root, 'beta-notes')
    await write(path.join(alphaNotes, 'Alpha.md'), '# A')
    await write(path.join(betaNotes, 'Beta.md'), '# B')
    await api('PUT', '/api/input-folder', { path: alphaNotes })
    alpha = await named('PC-Alpha Road')
    await open(alpha.id)
    beta = await make('PC-Beta Deep')
  })
  const giveBetaNotes = async () => {
    await open(beta.id)
    await api('PUT', '/api/input-folder', { path: betaNotes })
  }

  it('does not hand one campaign\'s notes to another when it is stopped and begun again', async () => {
    await open(null)
    await open(beta.id)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
    expect(await documents(beta.id)).toEqual([])
    await open(alpha.id)
    expect(await documents(alpha.id)).toEqual(['Alpha.md'])
  })

  it('a run keeps its lore after campaigns are not kept apart any more', async () => {
    await giveBetaNotes()
    await open(alpha.id)
    await open(null)
    expect(await documents(beta.id)).toEqual(['Beta.md'])
    expect(await documents(alpha.id)).toEqual(['Alpha.md'])
  })

  it('a run begun before campaigns were kept apart keeps the lore it began with', async () => {
    await giveBetaNotes()
    expect(await documents()).toEqual(['Alpha.md'])
    expect(await documents(beta.id)).toEqual(['Beta.md'])
    await open(null)
    expect(await documents()).toEqual(['Alpha.md'])
  })

  it('answers the lore of a campaign for a run begun under its earlier id', async () => {
    await giveBetaNotes()
    const list = path.join(output, '.tomes', 'campaigns.json')
    const saved = JSON.parse(await fs.readFile(list, 'utf8'))
    await fs.writeFile(list, JSON.stringify({ ...saved, campaigns: saved.campaigns.map((c: { id: string }) => (c.id === beta.id ? { ...c, earlierIds: ['campaign-before'] } : c)) }))
    expect(await documents(beta.id)).not.toEqual([])
    expect(await documents('campaign-before')).toEqual(await documents(beta.id))
  })

  it('answers no lore for a campaign that is not in the list', async () => {
    expect((await api('GET', '/api/lore/documents?campaign=campaign-gone')).status).toBe(500)
  })

  it('a switch that can\'t be written changes nothing', async () => {
    await giveBetaNotes()
    const failing = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === path.join(configDir, 'campaigns.json')) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      return renameFile(from, to)
    })
    expect((await open(alpha.id)).status).toBe(500)
    failing.mockRestore()
    expect((await api('POST', '/api/input-folder/refresh')).body.path).toBe(betaNotes)
    expect([await documents(alpha.id), await documents(beta.id)]).toEqual([['Alpha.md'], ['Beta.md']])
    await open(alpha.id)
    expect((await api('GET', '/api/input-folder')).body.path).toBe(alphaNotes)
  })

  it('every campaign keeps its notes while another Output folder is in use', async () => {
    await giveBetaNotes()
    const other = path.join(sandbox.root, 'other-output')
    await fs.mkdir(other)
    process.env.TUSKS_LORE_DIR = other
    await save('PC-Gamma', 1)
    expect((await api('GET', '/api/campaigns/open')).body.open).toBeNull()
    process.env.TUSKS_LORE_DIR = output
    expect([await documents(alpha.id), await documents(beta.id)]).toEqual([['Alpha.md'], ['Beta.md']])
  })

  it('reads the notes again as soon as their drive is back', async () => {
    await giveBetaNotes()
    await open(alpha.id)
    await fs.rename(betaNotes, `${betaNotes}-away`)
    await open(beta.id)
    expect((await api('GET', '/api/input-folder')).body).toMatchObject({ path: betaNotes, missing: true })
    expect(await documents(beta.id)).toEqual([])
    await fs.rename(`${betaNotes}-away`, betaNotes)
    expect(await documents(beta.id)).toEqual(['Beta.md'])
  })

  it('a folder still being read in the browser never becomes the notes of a campaign opened meanwhile', async () => {
    const plan = async () =>
      (await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', isObsidianVault: false, files: [{ path: 'A.md', size: 3, modifiedMs: 1 }] })).body
    const send = async (uploadId: string) => api('POST', '/api/input-folder/copy/files', { uploadId, files: [{ path: 'A.md', text: 'abc', modifiedMs: 1 }] })
    const { uploadId } = await plan()
    await send(uploadId)
    await open(beta.id)
    expect((await api('POST', '/api/input-folder/copy/finish', { uploadId })).status).toBe(400)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
  })

  it('a folder read in the browser can be refreshed once campaigns are not kept apart', async () => {
    await open(null)
    const read = async () => {
      const plan = await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', isObsidianVault: false, files: [{ path: 'A.md', size: 3, modifiedMs: 1 }] })
      expect(plan.status).toBe(200)
      const { uploadId } = plan.body
      await api('POST', '/api/input-folder/copy/files', { uploadId, files: [{ path: 'A.md', text: 'abc', modifiedMs: 1 }] })
      return (await api('POST', '/api/input-folder/copy/finish', { uploadId })).status
    }
    expect(await read()).toBe(200)
    await open(alpha.id)
    await open(null)
    expect(await read()).toBe(200)
  })

  it('gives a campaign with its own folder nobody\'s notes when this computer\'s record is lost or damaged', async () => {
    for (const lose of [() => fs.rm(path.join(configDir, 'campaigns.json')), () => fs.writeFile(path.join(configDir, 'campaigns.json'), '{ "places":')]) {
      await lose()
      await list()
      await open(beta.id)
      expect(await documents(beta.id)).toEqual([])
      expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
    }
  })

  it('remembers for each campaign what it left out of a folder used before', async () => {
    await open(alpha.id)
    await fs.mkdir(path.join(alphaNotes, 'Secrets'))
    await fs.writeFile(path.join(alphaNotes, 'Secrets', 'Hush.md'), 'Not for the players.')
    expect((await api('POST', '/api/input-folder/folders', { skip: ['Secrets'], read: [] })).status).toBe(200)
    await api('PUT', '/api/input-folder', { path: '' })
    await api('PUT', '/api/input-folder', { path: alphaNotes, replace: true })
    expect(await documents(alpha.id)).toEqual(['Alpha.md'])
  })

  it('takes no other folder mounted at the same place for a campaign\'s notes', async () => {
    await open(null)
    await fs.rm(path.join(configDir, 'campaigns.json'))
    // As an earlier version saved it: no note of which folder was mounted.
    await fs.writeFile(path.join(configDir, 'input-folder.json'), JSON.stringify({ path: alphaNotes, name: 'n', readAt: '' }))
    process.env.TUSKS_INPUT_DIR = alphaNotes
    process.env.TUSKS_INPUT_DIR_LABEL = 'one'
    try {
      await open(alpha.id)
      expect(await documents(alpha.id)).toEqual(['Alpha.md'])
      process.env.TUSKS_INPUT_DIR_LABEL = 'two'
      expect(await documents(alpha.id)).toEqual([])
      expect((await api('GET', '/api/input-folder')).body.missing).toBe(true)
    } finally {
      delete process.env.TUSKS_INPUT_DIR
      delete process.env.TUSKS_INPUT_DIR_LABEL
    }
  })

  it('refuses a folder chosen for a campaign that is not open any more', async () => {
    const chosen = { path: alphaNotes, campaign: alpha.id }
    expect((await api('PUT', '/api/input-folder', chosen)).status).toBe(200)
    await open(beta.id)
    expect((await api('PUT', '/api/input-folder', chosen)).status).toBe(400)
    const plan = await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', files: [], campaign: alpha.id })
    expect(plan.status).toBe(400)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
  })

  it('refuses a folder chosen with no campaign open once one is', async () => {
    await open(null)
    const chosen = { path: alphaNotes, campaign: '' }
    expect((await api('PUT', '/api/input-folder', chosen)).status).toBe(200)
    await open(beta.id)
    expect((await api('PUT', '/api/input-folder', chosen)).status).toBe(400)
    expect((await api('POST', '/api/input-folder/refresh', { campaign: '' })).status).toBe(400)
    expect((await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', files: [], campaign: '' })).status).toBe(400)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
  })

  it('a page left behind cannot end the upload of the campaign open now', async () => {
    await open(beta.id)
    const { uploadId } = (await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', files: [], campaign: beta.id })).body
    expect((await api('POST', '/api/input-folder/copy/plan', { name: 'Copy', files: [], campaign: alpha.id })).status).toBe(400)
    expect((await api('POST', '/api/input-folder/copy/finish', { uploadId })).status).toBe(200)
  })

  it('keeps every browser copy while the record of whose they are is damaged', async () => {
    const copies = path.join(dataDir, 'input-copies', 'folders')
    await write(path.join(copies, 'Of another', 'A.md'), 'abc')
    await fs.writeFile(path.join(configDir, 'campaigns.json'), '{ "places":')
    expect((await api('PUT', '/api/input-folder', { path: alphaNotes })).status).toBe(200)
    expect(Object.keys(await files(copies))).toEqual(['Of another/A.md'])
  })

  it('keeps notes the user stopped using stopped', async () => {
    await api('PUT', '/api/input-folder', { path: '' })
    await open(beta.id)
    await open(alpha.id)
    expect((await api('GET', '/api/input-folder')).body.set).toBe(false)
  })

  it.each(['', '{ "id":', JSON.stringify({ id: 'x', name: 'y', kind: 'campaign', layoutVersion: 99 })])(
    'keeps a campaign folder whose file says %j out of other campaigns',
    async (text) => {
      await saveWord('PC-Beta Deep', 1)
      await fs.writeFile(path.join(output, 'PC-Beta Deep', 'campaign-folder.json'), text)
      await api('PUT', '/api/input-folder', { path: '' })
      expect(await documents(alpha.id)).toEqual([])
      await open(null)
      await api('PUT', '/api/input-folder', { path: '' })
      expect(await documents()).toEqual([])
    },
  )

  it('one campaign\'s broken library stops nobody from saving, its own sessions included', async () => {
    const own = path.join(output, 'PC-Beta Deep', '.tomes')
    await fs.rename(own, `${own}-aside`).catch(() => {})
    await fs.writeFile(own, 'not a folder')
    const a = await save('PC-Alpha Road', 2)
    const b = await save('PC-Beta Deep', 1)
    expect((await api('GET', '/api/chronicle-library')).body.chronicles).toHaveLength(3)
    await fs.rm(own)
    for (const { id } of [a, b]) expect((await api('GET', `/api/chronicle-library/${id}`)).status).toBe(200)
    expect((await named('PC-Beta Deep')).sessions).toBe(1)
  })

  it('finds a campaign\'s folder again when the user renames it', async () => {
    const saved = await save('PC-Beta Deep', 1)
    await fs.rename(path.join(output, 'PC-Beta Deep'), path.join(output, 'Renamed'))
    expect(await named('PC-Beta Deep')).toMatchObject({ folder: 'Renamed', reachable: true, sessions: 1 })
    expect((await api('GET', `/api/chronicle-library/${saved.id}`)).status).toBe(200)
  })

  it('leaves other campaigns\' chronicles out when the notes folder holds the Output folder', async () => {
    await saveWord('PC-Alpha Road', 1)
    await saveWord('PC-Gamma', 1)
    await write(path.join(output, 'World', 'Harbour.md'), '# Harbour')
    await api('PUT', '/api/input-folder', { path: output })
    const day = new Date().toISOString().slice(0, 10)
    expect(await documents(alpha.id)).toEqual([`Sessions/PC-Alpha Road/Session-01-${day}-full.docx`, 'World/Harbour.md'])
    expect((await api('GET', '/api/input-folder')).body.count).toBe(2)
  })

  it.each([`${'a'.repeat(79)}.b`, '.CON', '...'])('makes a folder it can find again for %j', async (name) => {
    expect((await make(name)).id).toBeTruthy()
    expect((await named(name)).reachable).toBe(true)
  })
})
