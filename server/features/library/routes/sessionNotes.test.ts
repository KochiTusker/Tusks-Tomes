// The Obsidian note kept beside every saved session, through the whole server:
// what is written where, what of the user's is never written over, and that the
// vault the links come from is only read. Placeholder names only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createSandbox, httpRequest, listen, type Sandbox } from '../../../testing/golden/harness.js'

const PORT = 5173
const CAMPAIGN = 'PC-Alpha Road'
let sandbox: Sandbox
let close: () => Promise<void>
let port: number
let notesWritten: () => Promise<void>

async function api(method: string, url: string, body?: object): Promise<any> {
  const res = await httpRequest({ port, method, path: url, hostHeader: `127.0.0.1:${PORT}`, json: body })
  expect(res.status, `${method} ${url}`).toBeLessThan(300)
  await notesWritten()
  return res.json
}

beforeEach(async () => {
  sandbox = await createSandbox('tt-notes-')
  vi.stubGlobal('fetch', async () => {
    throw new Error('network disabled')
  })
  vi.resetModules()
  const { createApiApp } = await import('../../../index.js')
  ;({ notesWritten } = await import('../index.js'))
  const { loadAddons } = await import('../../../addons/loader.js')
  const app = createApiApp({ host: '127.0.0.1', port: PORT, lanWritesEnabled: false, bootId: 'notes' })
  await loadAddons(app)
  const srv = await listen(app)
  port = srv.port
  close = srv.close
}, 60_000)

afterEach(async () => {
  await notesWritten()
  await close()
  vi.unstubAllGlobals()
  await sandbox.restore()
})

const inOutput = (...at: string[]) => path.join(sandbox.paths.lore, ...at)
const note = (name: string, campaign = CAMPAIGN) => fs.readFile(inOutput('Obsidian notes', campaign, name), 'utf8')
const notes = (...at: string[]) => fs.readdir(inOutput('Obsidian notes', ...(at.length ? at : [CAMPAIGN]))).then((n) => n.sort(), () => [])
const save = (more: object = {}) =>
  api('POST', '/api/chronicle-library', {
    campaign: CAMPAIGN,
    sessionNumber: 4,
    chronicle: 'NPC-Gamma opened the gate at Place-One.',
    groundedTranscript: '[PC-Alpha (Player 1)] Open it.\n[DM (Player 2)] It opens.',
    ...more,
  })
const change = (id: string, body: object) => api('PUT', `/api/chronicle-library/${id}`, body)
const short = (narrative: string) => ({ condensed: { narrative, bulletPoints: [] } })

describe('the note of a saved session', () => {
  it('is there with the session, without players, and is not read as lore', async () => {
    const saved = await save({ extras: { jests: [], gore: [], quotes: [{ speaker: 'PC-Alpha (Player 1)', line: 'Open it.' }] } })
    expect((await api('GET', `/api/chronicle-library/${saved.id}`)).noteFile).toBe(`Obsidian notes/${CAMPAIGN}/Session 4.md`)
    const text = await note('Session 4.md')
    expect(text).toContain('previous: "[[Session 3]]"\nnext: "[[Session 5]]"')
    expect(text).toContain('## Chronicle\n\nNPC-Gamma opened')
    expect(text).toContain('- **PC-Alpha:** "Open it."')
    expect(text).not.toContain('Player 1')
    const lore = (await api('GET', '/api/lore/documents')).documents as Array<{ relPath: string }>
    expect(lore.filter((d) => d.relPath.includes('Obsidian notes'))).toEqual([])
  })

  it('holds the short version once there is one, in the same file', async () => {
    const { id } = await save()
    await change(id, short('The gate, in short.'))
    expect(await notes()).toEqual(['Session 4.md'])
    const text = await note('Session 4.md')
    expect(text).toContain('## Chronicle\n\nThe gate, in short.')
    expect(text).not.toContain('NPC-Gamma opened')
  })

  it('is handed to the page word for word, or with the full chronicle', async () => {
    const { id } = await save()
    await change(id, short('The gate, in short.'))
    const got = await api('GET', `/api/chronicle-library/${id}/note`)
    expect(got).toEqual({ name: 'Session 4.md', text: await note('Session 4.md') })
    const whole = await api('GET', `/api/chronicle-library/${id}/note?whole=1`)
    expect(whole.text).toContain('## Chronicle\n\nNPC-Gamma opened')
    expect(whole.text).toContain('## Condensed Chronicle\n\nThe gate, in short.')
    // Also with the notes in the folder turned off, and nothing is written for it.
    await api('POST', '/api/settings', { sessionNotes: false })
    await fs.rm(inOutput('Obsidian notes', CAMPAIGN, 'Session 4.md'))
    expect(await api('GET', `/api/chronicle-library/${id}/note`)).toEqual(got)
    expect(await notes()).toEqual([])
    const missing = await httpRequest({ port, method: 'GET', path: '/api/chronicle-library/nobody/note', hostHeader: `127.0.0.1:${PORT}` })
    expect(missing.status).toBe(404)
  })

  it('never writes over an edited note, nor over the note of another chronicle of that session', async () => {
    const { id } = await save()
    await fs.writeFile(inOutput('Obsidian notes', CAMPAIGN, 'Session 4.md'), 'My own words.')
    await change(id, short('The gate, in short.'))
    await save({ chronicle: 'Told again.' })
    expect(await notes()).toEqual(['Session 4 (2).md', 'Session 4 (3).md', 'Session 4.md'])
    expect(await note('Session 4.md')).toBe('My own words.')
    // The numbered one is its own from then on.
    await change(id, short('Shorter.'))
    expect(await note('Session 4 (2).md')).toContain('Shorter.')
    expect(await notes()).toHaveLength(3)
  })

  it('leaves a note the user moved away until the session says something new', async () => {
    const { id } = await save()
    await fs.rm(inOutput('Obsidian notes', CAMPAIGN, 'Session 4.md'))
    await change(id, { savedFile: 'elsewhere.md' })
    expect(await notes()).toEqual([])
    await change(id, { chronicle: 'Put right.' })
    expect(await note('Session 4.md')).toContain('Put right.')
  })

  it('links the notes of the vault in use, and only reads it', async () => {
    const vault = path.join(sandbox.root, 'vault')
    const files: Record<string, string> = {
      '.obsidian/app.json': '{}',
      'People/NPC-Gamma.md': '---\ntype: npc\n---\nA gatekeeper.',
      'Places/Place-One.md': '---\ntype: location\n---\nA gate.',
      'People/PC-Alpha (Player 1).md': '---\ntype: pc\naliases: [PC-Alpha]\n---\nA rider.',
    }
    for (const [at, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(vault, at)), { recursive: true })
      await fs.writeFile(path.join(vault, at), text)
    }
    await api('PUT', '/api/input-folder', { path: vault })
    await save()
    const text = await note('Session 4.md')
    expect(text).toContain('[[NPC-Gamma]] opened the gate at [[Place-One]].')
    expect(text).toContain('npcs:\n  - "[[NPC-Gamma]]"\nlocations:\n  - "[[Place-One]]"\n')
    const now = (await fs.readdir(vault, { recursive: true, withFileTypes: true })).filter((e) => e.isFile())
    expect(text).toContain('characters:\n  - "PC-Alpha"\n')
    expect(text).not.toContain('Player 1')
    expect(now).toHaveLength(4)
    for (const [at, was] of Object.entries(files)) expect(await fs.readFile(path.join(vault, at), 'utf8')).toBe(was)
  })

  it('follows a session to a campaign with a folder of its own', async () => {
    const { id } = await save()
    const beta = await api('POST', '/api/campaigns', { name: 'PC-Beta Deep', home: 'own' })
    await api('POST', `/api/campaigns/${beta.id}/sessions`, { sessionId: id })
    expect(await fs.readFile(inOutput('PC-Beta Deep', 'Obsidian notes', 'Session 4.md'), 'utf8')).toContain('campaign: "PC-Beta Deep"')
    expect(await notes()).toEqual([])
  })

  it('goes along when the number is put right, and an edited one stays', async () => {
    const { id } = await save()
    await change(id, { sessionNumber: 5 })
    expect(await notes()).toEqual(['Session 5.md'])
    await save({ chronicle: 'The real fourth.' })
    expect(await note('Session 4.md')).toContain('The real fourth.')
    await fs.appendFile(inOutput('Obsidian notes', CAMPAIGN, 'Session 5.md'), 'Mine.')
    await change(id, { sessionNumber: 6 })
    expect(await notes()).toEqual(['Session 4.md', 'Session 5.md', 'Session 6.md'])
  })

  it('gives two sessions with the same words a note each', async () => {
    await save()
    const { id } = await save()
    await change(id, { chronicle: 'Told again.' })
    expect(await note('Session 4.md')).toContain('NPC-Gamma opened')
    expect(await note('Session 4 (2).md')).toContain('Told again.')
  })

  it('leaves a folder of that name as the lore it was, and marks only its own part', async () => {
    await fs.mkdir(inOutput('Obsidian notes'), { recursive: true })
    await fs.writeFile(inOutput('Obsidian notes', 'Lore.md'), '# Place-One\nA gate.')
    await save()
    const lore = (await api('GET', '/api/lore/documents')).documents as Array<{ relPath: string }>
    expect(lore.map((d) => d.relPath).filter((p) => p.includes('Obsidian notes'))).toEqual(['Obsidian notes/Lore.md'])
  })

  it('does the same in a campaign with a folder of its own', async () => {
    const beta = await api('POST', '/api/campaigns', { name: 'PC-Beta Deep', home: 'own' })
    await fs.mkdir(inOutput('PC-Beta Deep', 'Obsidian notes'), { recursive: true })
    await fs.writeFile(inOutput('PC-Beta Deep', 'Obsidian notes', 'Lore.md'), '# Place-One\nA gate.')
    const { id } = await save({ campaign: 'PC-Beta Deep' })
    await change(id, { chronicle: 'Told again.' })
    expect(await fs.readdir(inOutput('PC-Beta Deep', 'Obsidian notes', 'Sessions'))).toEqual(['.tusks-not-lore', 'Session 4.md'])
    const lore = (await api('GET', `/api/lore/documents?campaign=${beta.id}`)).documents as Array<{ relPath: string }>
    expect(lore.map((d) => d.relPath)).toEqual(['Obsidian notes/Lore.md'])
  })

  it('is written for a record that lost a list', async () => {
    await save({ extras: { quotes: [{ line: 'Open it.' }] }, condensed: { narrative: 'In short.' } })
    expect(await note('Session 4.md')).toContain('In short.')
  })

  it('writes none when turned off, and gives a session without a number its day', async () => {
    const { createdAt } = await save({ sessionNumber: 0 })
    expect(await notes()).toEqual([`Session of ${createdAt.slice(0, 10)}.md`])
    await api('POST', '/api/settings', { sessionNotes: false })
    await save()
    expect(await notes()).toHaveLength(1)
  })
})
