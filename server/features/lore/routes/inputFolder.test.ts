import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Route tests for the Input folder: choosing one, reading it again, the vault
// map, and a folder read in the browser. Tomes only ever reads the Input
// folder: the vault map and layout land in the app's directories and the
// Output folder, never in it. configDir/cacheDir/dataDir are redirected to a
// temp dir.

let WORK: string
let VAULT: string
let LORE: string
const savedLoreDir = process.env.TUSKS_LORE_DIR

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'input-route-'))
  VAULT = await fs.mkdtemp(path.join(tmpdir(), 'input-vault-'))
  // An Output folder of the test's own, so the vault layout file is written
  // there and never into a real Tusk's Lore folder beside the checkout.
  LORE = await fs.mkdtemp(path.join(tmpdir(), 'input-lore-'))
  await fs.writeFile(path.join(LORE, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
  process.env.TUSKS_LORE_DIR = LORE
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return {
      ...actual,
      configDir: () => WORK,
      cacheDir: () => WORK,
      dataDir: () => WORK,
    }
  })
})

afterEach(async () => {
  vi.doUnmock('../../../platform/appData.js')
  vi.resetModules()
  if (savedLoreDir === undefined) delete process.env.TUSKS_LORE_DIR
  else process.env.TUSKS_LORE_DIR = savedLoreDir
  await fs.rm(WORK, { recursive: true, force: true })
  await fs.rm(VAULT, { recursive: true, force: true })
  await fs.rm(LORE, { recursive: true, force: true })
})

/** Choose a folder as the Input folder, as the setting is stored. A vault
 *  holds an `.obsidian` folder; any other folder does not. */
async function writeConfig(extra: Record<string, unknown> = {}, obsidian = true): Promise<void> {
  const folder = (extra.path as string | undefined) ?? VAULT
  if (obsidian) await fs.mkdir(path.join(folder, '.obsidian'), { recursive: true })
  await fs.writeFile(
    path.join(WORK, 'input-folder.json'),
    JSON.stringify({ path: VAULT, name: 'Vault-Alpha', readAt: '', ...extra }),
  )
}

async function withInputServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const mod = await import('./inputFolder.js')
  const app = express()
  app.use('/api/input-folder', mod.inputFolderRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${addr.port}/api/input-folder`
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('the vault map routes', () => {
  async function seedVault(): Promise<void> {
    await fs.mkdir(path.join(VAULT, '01 - Sessions'), { recursive: true })
    await fs.mkdir(path.join(VAULT, '02 - NPCs'), { recursive: true })
    await fs.writeFile(
      path.join(VAULT, '01 - Sessions', 'Session 01.md'),
      `---\ntype: session\n---\n## Recap\nA private recap that must never leave the vault.\n`,
    )
    await fs.writeFile(path.join(VAULT, '02 - NPCs', 'PC-Alpha.md'), `---\ntype: npc\n---\nBody.\n`)
  }

  const MAP = {
    folders: [{ path: '01 - Sessions', purpose: 'One note per session.', consultWhen: 'The table recalls earlier play.' }],
    sessionNumbering: 'Session NN.',
    sessionSummaryHeading: 'Recap',
    noteKinds: [],
  }

  it('reports the structure, no map and stale before a map is written', async () => {
    await writeConfig()
    await seedVault()
    await withInputServer(async (base) => {
      const res = await fetch(`${base}/vault-map`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { structure: { folders: Array<{ path: string; headings: string[] }> }; fingerprint: string; map: unknown; stale: boolean }
      expect(body.stale).toBe(true)
      expect(body.map).toBeNull()
      expect(body.fingerprint).toMatch(/^[0-9a-f]{16}$/)
      expect(body.structure.folders.map((f) => f.path)).toEqual(['01 - Sessions', '02 - NPCs'])
      expect(body.structure.folders[0].headings).toEqual(['Recap'])
      expect(JSON.stringify(body)).not.toContain('private recap')
    })
  })

  it('stores a map against the current fingerprint, outside the vault, and is fresh after', async () => {
    await writeConfig()
    await seedVault()
    await withInputServer(async (base) => {
      const { fingerprint } = (await (await fetch(`${base}/vault-map`)).json()) as { fingerprint: string }
      const put = await fetch(`${base}/vault-map`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint, map: MAP }),
      })
      expect(put.status).toBe(200)
      const after = (await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean; map: { map: typeof MAP } }
      expect(after.stale).toBe(false)
      expect(after.map.map.folders[0].path).toBe('01 - Sessions')
      // Nothing new in the vault: the map lives in cacheDir.
      expect((await fs.readdir(VAULT)).sort()).toEqual(['.obsidian', '01 - Sessions', '02 - NPCs'])

      // A new note in an existing folder does not make the map stale…
      await fs.writeFile(path.join(VAULT, '01 - Sessions', 'Session 02.md'), `---\ntype: session\n---\n## Recap\n`)
      expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(false)
      // …a new folder does.
      await fs.mkdir(path.join(VAULT, '03 - Locations'))
      await fs.writeFile(path.join(VAULT, '03 - Locations', 'Tarnwick.md'), `---\ntype: location\n---\n`)
      expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(true)
    })
  })

  it('refuses a map written for a shape the vault no longer has', async () => {
    await writeConfig()
    await seedVault()
    await withInputServer(async (base) => {
      const res = await fetch(`${base}/vault-map`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: 'not-the-current-one', map: MAP }),
      })
      expect(res.status).toBe(409)
    })
  })

  it('refuses a body with no usable map', async () => {
    await writeConfig()
    await seedVault()
    await withInputServer(async (base) => {
      const res = await fetch(`${base}/vault-map`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: 'x', map: { folders: [] } }),
      })
      expect(res.status).toBe(400)
    })
  })

  it('puts a stored map first in the lore documents', async () => {
    await writeConfig()
    await seedVault()
    await withInputServer(async (base) => {
      const { fingerprint } = (await (await fetch(`${base}/vault-map`)).json()) as { fingerprint: string }
      await fetch(`${base}/vault-map`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint, map: MAP }),
      })
    })
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const { port } = server.address() as AddressInfo
      const body = (await (await fetch(`http://127.0.0.1:${port}/api/lore/documents`)).json()) as {
        documents: Array<{ id: string; name: string; text: string }>
      }
      expect(body.documents[0].id).toBe('__vault-map__')
      expect(body.documents[0].name).toBe('Vault map')
      expect(body.documents[0].text).toContain('- 01 - Sessions: One note per session.')
      expect(body.documents.filter((d) => d.id === '__vault-map__')).toHaveLength(1)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
  const ROLE_MAP = {
    folders: [
      { path: '01 - Sessions', purpose: 'One note per session.', consultWhen: 'Earlier play comes up.', role: 'session-log' },
      { path: '02 - NPCs', purpose: 'People.', consultWhen: 'A person comes up.', role: 'canon' },
      { path: 'Drafts', purpose: 'Unused drafts.', consultWhen: 'Never.', role: 'exclude' },
    ],
    sessionNumbering: 'Session NN.',
    sessionSummaryHeading: 'Recap',
    noteKinds: [],
  }

  const MAP_FOR_B = {
    folders: [{ path: 'Drafts', purpose: 'Hero notes.', consultWhen: 'A hero comes up.' }],
    sessionNumbering: '',
    sessionSummaryHeading: '',
    noteKinds: [],
  }

  async function putMap(base: string, map: unknown): Promise<Response> {
    const { fingerprint } = (await (await fetch(`${base}/vault-map`)).json()) as { fingerprint: string }
    return fetch(`${base}/vault-map`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint, map }),
    })
  }

  async function withLoreServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const { port } = server.address() as AddressInfo
      return await fn(`http://127.0.0.1:${port}/api/lore`)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  it('shows the map pass every folder, including the ones the built-in list skips', async () => {
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Templates'))
    await fs.writeFile(path.join(VAULT, 'Templates', 'NPC.md'), `---\ntype: npc\n---\nBlank.\n`)
    await fs.mkdir(path.join(VAULT, 'graphify-out'))
    await fs.writeFile(path.join(VAULT, 'graphify-out', 'GRAPH_REPORT.md'), 'Tooling.\n')
    await withInputServer(async (base) => {
      const body = (await (await fetch(`${base}/vault-map`)).json()) as { structure: { folders: Array<{ path: string }> } }
      expect(body.structure.folders.map((f) => f.path)).toEqual(['01 - Sessions', '02 - NPCs', 'Templates'])
    })
  })

  it('writes the folder roles to the lore folder as the vault layout file, never into the vault', async () => {
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Drafts'))
    await fs.writeFile(path.join(VAULT, 'Drafts', 'Unused.md'), `---\ntype: npc\n---\nA draft.\n`)
    // A folder the built-in list skips, which the model gives no role.
    await fs.mkdir(path.join(VAULT, 'Templates'))
    await fs.writeFile(path.join(VAULT, 'Templates', 'NPC Template.md'), `---\ntype: npc\n---\nBlank.\n`)
    const roles = { '01 - Sessions': 'session-log', '02 - NPCs': 'canon', Drafts: 'exclude', Templates: 'exclude' }
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    const layout = JSON.parse(await fs.readFile(path.join(LORE, '.tusks-vault-layout.json'), 'utf8'))
    expect(layout).toMatchObject({ version: 1, writtenBy: 'tusks-tomes', roles })
    expect(typeof layout.builtAt).toBe('string')
    expect((await fs.readdir(VAULT)).sort()).toEqual(['.obsidian', '01 - Sessions', '02 - NPCs', 'Drafts', 'Templates'])
    // No temp file is left beside it.
    expect((await fs.readdir(LORE)).sort()).toEqual(['.tusks-vault-layout.json', 'tusks-lore.json'])

    // Read back: the excluded folder leaves the lore, the index and the map,
    // and the roles reach the client.
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string; text: string }> }
      expect(docs.documents.map((d) => d.id)).not.toContain('Drafts/Unused.md')
      expect(docs.documents.map((d) => d.id)).toContain('02 - NPCs/PC-Alpha.md')
      expect(docs.documents[0].id).toBe('__vault-map__')
      expect(docs.documents[0].text).not.toContain('Drafts')
      const index = (await (await fetch(`${base}/index`)).json()) as {
        layout?: { roles: Record<string, string> }
        index: { byEntity: Record<string, unknown> }
      }
      expect(index.layout?.roles).toEqual(roles)
      expect(Object.keys(index.index.byEntity).sort()).toEqual(['PC-Alpha', 'Session 01'])
    })
  })

  it('ignores a layout file once the vault it was written for is no longer the source', async () => {
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Templates'))
    await fs.writeFile(path.join(VAULT, 'Templates', 'NPC.md'), `---\ntype: npc\n---\nBlank.\n`)
    // A layout in the lore folder, but no map stored for this vault: it was
    // written for some other vault.
    await fs.writeFile(
      path.join(LORE, '.tusks-vault-layout.json'),
      JSON.stringify({ version: 1, writtenBy: 'tusks-tomes', builtAt: 'x', roles: { '01 - Sessions': 'exclude' } }),
    )
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
      expect(docs.documents.map((d) => d.id)).toEqual(['01 - Sessions/Session 01.md', '02 - NPCs/PC-Alpha.md'])
      expect('layout' in ((await (await fetch(`${base}/index`)).json()) as object)).toBe(false)
    })
  })

  it('applies a layout only to the vault whose current map wrote it', async () => {
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Drafts'))
    await fs.writeFile(path.join(VAULT, 'Drafts', 'Unused.md'), `---\ntype: npc\n---\nA draft.\n`)
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    // A second vault, mapped without roles: no layout of its own is written,
    // and the first vault's layout must not govern it.
    const other = await fs.mkdtemp(path.join(tmpdir(), 'obsidian-vault-b-'))
    try {
      await fs.mkdir(path.join(other, '.obsidian'))
      await fs.mkdir(path.join(other, 'Drafts'))
      await fs.writeFile(path.join(other, 'Drafts', 'Hero.md'), `---\ntype: npc\n---\nA hero.\n`)
      await fs.mkdir(path.join(other, 'Templates'))
      await fs.writeFile(path.join(other, 'Templates', 'T.md'), `---\ntype: npc\n---\nBlank.\n`)
      await writeConfig({ path: other })
      await withInputServer(async (base) => {
        expect((await putMap(base, MAP_FOR_B)).status).toBe(200)
      })
      await withLoreServer(async (base) => {
        const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
        expect(docs.documents.map((d) => d.id)).toEqual(['__vault-map__', 'Drafts/Hero.md'])
      })
      // A third vault's roles replace the file; switching back to the first
      // vault, whose map is still current, writes its roles again at the next
      // map check, with no AI call.
      await fs.writeFile(
        path.join(LORE, '.tusks-vault-layout.json'),
        JSON.stringify({ version: 1, writtenBy: 'tusks-tomes', builtAt: 'elsewhere', roles: { X: 'exclude' } }),
      )
      await writeConfig()
      await withLoreServer(async (base) => {
        const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
        expect(docs.documents.map((d) => d.id)).toContain('Drafts/Unused.md')
      })
      await withInputServer(async (base) => {
        expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(false)
      })
      await withLoreServer(async (base) => {
        const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
        expect(docs.documents.map((d) => d.id)).not.toContain('Drafts/Unused.md')
      })
    } finally {
      await fs.rm(other, { recursive: true, force: true })
    }
  })

  it('reads the vault as before when the lore folder has no layout file, or an unreadable one', async () => {
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Templates'))
    await fs.writeFile(path.join(VAULT, 'Templates', 'NPC.md'), `---\ntype: npc\n---\nBlank.\n`)
    for (const content of [null, '{ not json', JSON.stringify({ version: 2, roles: { Templates: 'canon' } })]) {
      if (content !== null) await fs.writeFile(path.join(LORE, '.tusks-vault-layout.json'), content)
      await withLoreServer(async (base) => {
        const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
        expect(docs.documents.map((d) => d.id)).toEqual(['01 - Sessions/Session 01.md', '02 - NPCs/PC-Alpha.md'])
        const index = (await (await fetch(`${base}/index`)).json()) as Record<string, unknown>
        expect('layout' in index).toBe(false)
      })
    }
  })

  it('writes no layout file when the lore folder is inside the vault, or there is none', async () => {
    await writeConfig()
    await seedVault()
    const inVault = path.join(VAULT, 'Lore')
    await fs.mkdir(inVault)
    await fs.writeFile(path.join(inVault, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
    process.env.TUSKS_LORE_DIR = inVault
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])

    process.env.TUSKS_LORE_DIR = path.join(WORK, 'no-such-lore')
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
  })

  it('writes no layout file into the vault through a symlink on either side', async () => {
    await seedVault()
    const inVault = path.join(VAULT, 'Lore')
    await fs.mkdir(inVault)
    await fs.writeFile(path.join(inVault, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
    // The lore folder is a link to a folder inside the vault. On Windows a
    // junction, which needs no administrator rights; realpath follows both.
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    const loreLink = path.join(WORK, 'lore-link')
    await fs.symlink(inVault, loreLink, linkType)
    process.env.TUSKS_LORE_DIR = loreLink
    await writeConfig()
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])

    // The vault path is a link, and the lore folder sits inside the real vault.
    const vaultLink = path.join(WORK, 'vault-link')
    await fs.symlink(VAULT, vaultLink, linkType)
    process.env.TUSKS_LORE_DIR = inVault
    await writeConfig({ path: vaultLink })
    await withInputServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])
  })
})


describe('the Input folder', () => {
  const post = (base: string, route: string, body: unknown) =>
    fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const put = (base: string, route: string, body: unknown) =>
    fetch(`${base}${route}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  async function withLoreServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const { port } = server.address() as AddressInfo
      return await fn(`http://127.0.0.1:${port}/api/lore`)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  it('is unset to begin with, and says so', async () => {
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: false, path: '', missing: false, kind: null })
    })
  })

  it('is chosen in place, read as a vault when it holds .obsidian, and never written to', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.mkdir(path.join(VAULT, 'NPCs'))
    await fs.writeFile(path.join(VAULT, 'NPCs', 'PC-Alpha.md'), '---\ntype: npc\naliases: [Alpha]\n---\nBody.')
    const before = (await fs.readdir(VAULT, { recursive: true })).sort()
    await withInputServer(async (base) => {
      const res = await put(base, '/', { path: VAULT })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ ok: true, set: true, kind: 'obsidian-vault', count: 1, browserCopy: false, missing: false })
      expect(await post(base, '/refresh', {})).toMatchObject({ status: 200 })
    })
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { source: string; documents: Array<{ id: string }> }
      expect(docs.source).toBe('obsidian-vault')
      expect(docs.documents.map((d) => d.id)).toEqual(['NPCs/PC-Alpha.md'])
    })
    expect((await fs.readdir(VAULT, { recursive: true })).sort()).toEqual(before)
  })

  it('reads any other folder of files with the document reader, still without writing to it', async () => {
    const plain = await fs.mkdtemp(path.join(tmpdir(), 'input-plain-'))
    try {
      await fs.writeFile(path.join(plain, 'Notes.txt'), 'Place-Delta is a city.')
      await fs.writeFile(path.join(plain, 'Lore.md'), '---\nentities:\n  - name: PC-Alpha\n    type: character\n---\n# PC-Alpha')
      await withInputServer(async (base) => {
        expect(await (await put(base, '/', { path: plain })).json()).toMatchObject({ kind: 'folder', count: 2 })
      })
      await withLoreServer(async (base) => {
        const docs = (await (await fetch(`${base}/documents`)).json()) as { source: string; documents: Array<{ id: string }> }
        expect(docs.source).toBe('input-folder')
        expect(docs.documents.map((d) => d.id)).toEqual(['Lore.md', 'Notes.txt'])
        const index = (await (await fetch(`${base}/index`)).json()) as { source: string; index: { byEntity: Record<string, unknown> } }
        expect(index.source).toBe('input-folder')
        expect(Object.keys(index.index.byEntity)).toEqual(['PC-Alpha'])
      })
      expect((await fs.readdir(plain)).sort()).toEqual(['Lore.md', 'Notes.txt'])
    } finally {
      await fs.rm(plain, { recursive: true, force: true })
    }
  })

  // A player's folder can carry accents, a dollar sign, an apostrophe and a hash. The choice is
  // saved, read back and walked as a path, and the name must come back byte for byte.
  it.each(['Grimoire Ünïcødé $ash', "Café's $1 #2"])('saves, reads back and lists the folder "%s"', async (name) => {
    const plain = path.join(WORK, 'Lore', name)
    await fs.mkdir(path.join(plain, 'Places'), { recursive: true })
    await fs.writeFile(path.join(plain, 'Notes.txt'), 'Place-Delta is a city.')
    await fs.writeFile(path.join(plain, 'Places', 'Café $1.md'), '---\nentities:\n  - name: PC-Alpha\n    type: character\n---\n# PC-Alpha')
    await withInputServer(async (base) => {
      const saved = (await (await put(base, '/', { path: plain })).json()) as { ok: boolean; path: string; kind: string; count: number }
      expect(saved).toMatchObject({ ok: true, kind: 'folder', count: 2 })
      expect(Buffer.from(saved.path, 'utf8').equals(Buffer.from(plain, 'utf8'))).toBe(true)
      // Read back from the stored setting rather than from the answer to the save.
      const again = (await (await fetch(base)).json()) as { set: boolean; path: string; missing: boolean }
      expect(again).toMatchObject({ set: true, missing: false })
      expect(Buffer.from(again.path, 'utf8').equals(Buffer.from(plain, 'utf8'))).toBe(true)
    })
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { source: string; documents: Array<{ id: string }> }
      expect(docs.source).toBe('input-folder')
      expect(docs.documents.map((d) => d.id).sort()).toEqual(['Notes.txt', 'Places/Café $1.md'])
    })
  })

  it('says so, never blocks, when the Output folder is the Input folder or inside it', async () => {
    const plain = await fs.mkdtemp(path.join(tmpdir(), 'input-overlap-'))
    try {
      await fs.writeFile(path.join(plain, 'Notes.txt'), 'Place-Delta is a city.')
      await withInputServer(async (base) => {
        // Output elsewhere: no warning.
        expect(await (await put(base, '/', { path: plain })).json()).toMatchObject({ ok: true, outputInsideInput: false })
      })
      // Output inside Input.
      const inside = path.join(plain, 'Chronicles')
      await fs.mkdir(inside)
      await fs.writeFile(path.join(inside, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
      process.env.TUSKS_LORE_DIR = inside
      await withInputServer(async (base) => {
        expect(await (await fetch(base)).json()).toMatchObject({ set: true, outputInsideInput: true })
      })
      // Output is the Input folder itself.
      await fs.writeFile(path.join(plain, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
      process.env.TUSKS_LORE_DIR = plain
      await withInputServer(async (base) => {
        expect(await (await fetch(base)).json()).toMatchObject({ outputInsideInput: true })
      })
    } finally {
      await fs.rm(plain, { recursive: true, force: true })
    }
  })

  it("carries the owner's own name for the Output folder when the launcher gave one, as a label only", async () => {
    const saved = process.env.TUSKS_LORE_DIR_LABEL
    try {
      await withInputServer(async (base) => {
        expect(await (await fetch(base)).json()).toMatchObject({ outputHostLabel: '' })
        process.env.TUSKS_LORE_DIR_LABEL = '  D:/Campaign/Tusks-Lore '
        expect(await (await fetch(base)).json()).toMatchObject({ outputHostLabel: 'D:/Campaign/Tusks-Lore' })
      })
    } finally {
      if (saved === undefined) delete process.env.TUSKS_LORE_DIR_LABEL
      else process.env.TUSKS_LORE_DIR_LABEL = saved
    }
  })

  it("carries the owner's own name for the mounted Input folder, and for no other folder", async () => {
    const saved = { dir: process.env.TUSKS_INPUT_DIR, label: process.env.TUSKS_INPUT_DIR_LABEL }
    try {
      await writeConfig()
      process.env.TUSKS_INPUT_DIR_LABEL = ' D:/Campaign/Notes '
      await withInputServer(async (base) => {
        delete process.env.TUSKS_INPUT_DIR
        expect(await (await fetch(base)).json()).toMatchObject({ inputHostLabel: '' })
        process.env.TUSKS_INPUT_DIR = VAULT
        expect(await (await fetch(base)).json()).toMatchObject({ inputHostLabel: 'D:/Campaign/Notes' })
        process.env.TUSKS_INPUT_DIR = path.join(WORK, 'elsewhere')
        expect(await (await fetch(base)).json()).toMatchObject({ inputHostLabel: '' })
      })
    } finally {
      for (const [k, v] of [['TUSKS_INPUT_DIR', saved.dir], ['TUSKS_INPUT_DIR_LABEL', saved.label]] as const) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  it('misses no notes when the pasted line names none, and finds them again when it does', async () => {
    const names = ['TUSKS_INPUT_DIR', 'TUSKS_INPUT_DIR_LABEL', 'TUSKS_START_LINE'] as const
    const saved = names.map((name) => process.env[name])
    const mount = await fs.mkdtemp(path.join(tmpdir(), 'input-line-'))
    try {
      await writeConfig({ path: mount, name: 'obsidian-vault', readAt: '', mountSeen: 'D:/Campaign/Notes' })
      Object.assign(process.env, { TUSKS_INPUT_DIR: mount, TUSKS_INPUT_DIR_LABEL: 'D:/Campaign/Notes', TUSKS_START_LINE: 'docker compose up' })
      await withInputServer(async (base) => {
        expect(await (await fetch(base)).json()).toMatchObject({ set: true })
        process.env.TUSKS_INPUT_DIR_LABEL = ''
        expect(await (await fetch(base)).json()).toMatchObject({ set: false, missing: false })
        await fs.writeFile(path.join(mount, 'Notes.md'), 'Place-Delta is a city.')
        process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Campaign/Notes'
        expect(await (await fetch(base)).json()).toMatchObject({ set: true, missing: false, path: mount })
      })
    } finally {
      names.forEach((name, i) => {
        if (saved[i] === undefined) delete process.env[name]
        else process.env[name] = saved[i]
      })
      await fs.rm(mount, { recursive: true, force: true })
    }
  })

  it('compares host folder labels for the Output-inside-Input warning when both are set', async () => {
    const saved = {
      loreDir: process.env.TUSKS_LORE_DIR,
      loreLabel: process.env.TUSKS_LORE_DIR_LABEL,
      inputDir: process.env.TUSKS_INPUT_DIR,
      inputLabel: process.env.TUSKS_INPUT_DIR_LABEL,
    }
    const separateOut = await fs.mkdtemp(path.join(tmpdir(), 'input-host-out-'))
    const separateIn = await fs.mkdtemp(path.join(tmpdir(), 'input-host-in-'))
    try {
      await fs.writeFile(path.join(separateOut, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
      await fs.writeFile(path.join(separateIn, 'Notes.txt'), 'Place-Delta is a city.')
      process.env.TUSKS_LORE_DIR = separateOut
      process.env.TUSKS_INPUT_DIR = separateIn
      await writeConfig({ path: separateIn, name: 'obsidian-vault', readAt: '' })

      await withInputServer(async (base) => {
        // Real directories are separate, but host labels overlap (Output inside Input).
        process.env.TUSKS_LORE_DIR_LABEL = 'D:\\Campaign\\Vault\\Tusks-Lore'
        process.env.TUSKS_INPUT_DIR_LABEL = 'D:\\Campaign\\Vault'
        expect(await (await fetch(base)).json()).toMatchObject({
          outputInsideInput: true,
          outputHostLabel: 'D:\\Campaign\\Vault\\Tusks-Lore',
          inputHostLabel: 'D:\\Campaign\\Vault',
        })

        // Same folder on the host (different case and slash style).
        process.env.TUSKS_LORE_DIR_LABEL = 'd:/campaign/vault'
        expect(await (await fetch(base)).json()).toMatchObject({ outputInsideInput: true })

        // Separate folders on the host.
        process.env.TUSKS_LORE_DIR_LABEL = 'D:\\Campaign\\Tusks-Lore'
        expect(await (await fetch(base)).json()).toMatchObject({ outputInsideInput: false })

        // POSIX host labels (e.g. macOS/Linux Docker host).
        process.env.TUSKS_LORE_DIR_LABEL = '/vaults/Vault-Alpha/Tusks-Lore'
        process.env.TUSKS_INPUT_DIR_LABEL = '/vaults/Vault-Alpha'
        expect(await (await fetch(base)).json()).toMatchObject({ outputInsideInput: true })

        // When the Input folder is NOT the mounted one (e.g. a browser copy),
        // the mounted Input label does not apply, so container paths are compared.
        process.env.TUSKS_INPUT_DIR = path.join(WORK, 'other-mount')
        process.env.TUSKS_LORE_DIR_LABEL = 'D:\\Campaign\\Vault\\Tusks-Lore'
        process.env.TUSKS_INPUT_DIR_LABEL = 'D:\\Campaign\\Vault'
        expect(await (await fetch(base)).json()).toMatchObject({
          outputInsideInput: false,
          inputHostLabel: '',
        })
      })
    } finally {
      for (const [k, v] of [
        ['TUSKS_LORE_DIR', saved.loreDir],
        ['TUSKS_LORE_DIR_LABEL', saved.loreLabel],
        ['TUSKS_INPUT_DIR', saved.inputDir],
        ['TUSKS_INPUT_DIR_LABEL', saved.inputLabel],
      ] as const) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      await fs.rm(separateOut, { recursive: true, force: true })
      await fs.rm(separateIn, { recursive: true, force: true })
    }
  })

  it('refuses a path that is not an absolute readable folder', async () => {
    await withInputServer(async (base) => {
      expect((await put(base, '/', { path: 'relative/dir' })).status).toBe(400)
      expect((await put(base, '/', { path: path.join(WORK, 'nope') })).status).toBe(400)
      expect((await put(base, '/', {})).status).toBe(400)
    })
  })

  it('walks the folder once per read, not on every status request', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), 'Body.')
    await withInputServer(async (base) => {
      expect(await (await put(base, '/', { path: VAULT })).json()).toMatchObject({ count: 1 })
      await fs.writeFile(path.join(VAULT, 'PC-Beta.md'), 'Body.')
      // Same read, same answer: the folder is not walked again.
      expect(await (await fetch(base)).json()).toMatchObject({ count: 1 })
      expect(await (await fetch(base)).json()).toMatchObject({ count: 1 })
      // Reading it again, or choosing it again, counts afresh.
      expect(await (await post(base, '/refresh', {})).json()).toMatchObject({ count: 2 })
      await fs.writeFile(path.join(VAULT, 'PC-Gamma.md'), 'Body.')
      expect(await (await fetch(base)).json()).toMatchObject({ count: 2 })
      expect(await (await put(base, '/', { path: VAULT })).json()).toMatchObject({ count: 3 })
    })
  })

  describe('compared with what was last read', () => {
    /** A folder of notes of its own, away from the ones the suite makes. */
    async function notesIn(name: string, count: number, text: (i: number) => string): Promise<string> {
      const dir = path.join(WORK, name)
      await fs.mkdir(dir, { recursive: true })
      for (let i = 0; i < count; i++) await fs.writeFile(path.join(dir, `Session ${i}.md`), text(i))
      return dir
    }
    const alpha = (i: number) => 'a'.repeat(100 + i)
    const beta = (i: number) => 'b'.repeat(900 + i)
    const json = async (res: Response) => (await res.json()) as Record<string, unknown>

    it('says what was added, changed and removed, before Refresh and after it', async () => {
      const dir = await notesIn('Alpha', 8, alpha)
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        await fs.writeFile(path.join(dir, 'New.md'), 'new')
        await fs.writeFile(path.join(dir, 'Session 1.md'), 'edited')
        await fs.rm(path.join(dir, 'Session 2.md'))
        ;(await import('../services/source/inputStatus.js')).forgetInputStatusCache()
        const counts = { added: 1, changed: 1, removed: 1 }
        expect(await json(await fetch(base))).toMatchObject({ count: 8, changes: counts })
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ read: counts, changes: { added: 0, changed: 0, removed: 0 } })
      })
    })

    it('takes a folder that moved for the same notes, without asking', async () => {
      const dir = await notesIn('Alpha', 8, alpha)
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        await fs.rename(dir, path.join(WORK, 'Moved'))
        expect(await json(await fetch(base))).toMatchObject({ missing: true, name: 'Alpha' })
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ missing: true })
        await fs.writeFile(path.join(WORK, 'Moved', 'New.md'), 'new')
        const res = await put(base, '/', { path: path.join(WORK, 'Moved') })
        expect(res.status).toBe(200)
        expect(await json(res)).toMatchObject({ missing: false, count: 9, read: { added: 1, changed: 0, removed: 0 } })
      })
    })

    it('changes nothing for a very different folder until told to', async () => {
      const [dir, other] = [await notesIn('Alpha', 8, alpha), await notesIn('Beta', 8, beta)]
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        const res = await put(base, '/', { path: other })
        expect(res.status).toBe(409)
        expect(await json(res)).toMatchObject({ different: { kept: 0, before: 8, now: 8, sameFolder: false } })
        expect(await json(await fetch(base))).toMatchObject({ path: dir, changes: { added: 0, changed: 0, removed: 0 } })
        expect((await put(base, '/', { path: other, replace: true })).status).toBe(200)
        expect(await json(await fetch(base))).toMatchObject({ path: other, changes: { different: false, before: 8 } })
        // Neither folder was written to.
        for (const d of [dir, other]) expect(await fs.readdir(d)).toHaveLength(8)
      })
    })

    it('takes an empty folder that held notes for one that went, and still knows them when it is back', async () => {
      const dir = await notesIn('Alpha', 8, alpha)
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        await fs.rename(dir, path.join(WORK, 'Away'))
        await fs.mkdir(dir)
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ set: true, missing: true })
        await fs.rmdir(dir)
        await fs.rename(path.join(WORK, 'Away'), dir)
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ missing: false, read: { added: 0, changed: 0, removed: 0 } })
      })
    })

    it('asks before Refresh forgets a folder that lost most of its notes', async () => {
      const dir = await notesIn('Alpha', 8, alpha)
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        for (let i = 0; i < 6; i++) await fs.rm(path.join(dir, `Session ${i}.md`))
        const res = await post(base, '/refresh', {})
        expect(res.status).toBe(409)
        expect(await json(res)).toMatchObject({ different: { removed: 6, sameFolder: true } })
        expect(await json(await post(base, '/refresh', { replace: true }))).toMatchObject({ count: 2, read: { removed: 6 } })
      })
    })

    it('knows what it read even when a note is dated ahead of the clock', async () => {
      const [dir, other] = [await notesIn('Alpha', 8, alpha), await notesIn('Beta', 8, beta)]
      const ahead = new Date(Date.now() + 3_600_000)
      await fs.utimes(path.join(dir, 'Session 1.md'), ahead, ahead)
      await withInputServer(async (base) => {
        expect(await json(await put(base, '/', { path: dir }))).toMatchObject({ changes: { changed: 0 } })
        expect((await put(base, '/', { path: other })).status).toBe(409)
      })
    })

    it('never takes an empty place for what the folder holds', async () => {
      const dir = await notesIn('Alpha', 0, alpha)
      await writeConfig({ path: dir, readAt: new Date().toISOString() }, false)
      await withInputServer(async (base) => {
        expect(await json(await fetch(base))).toMatchObject({ count: 0 })
        await notesIn('Alpha', 8, alpha)
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ count: 8, changes: { added: 0 } })
        expect(await json(await post(base, '/refresh', {}))).toMatchObject({ read: { added: 0, before: 8 } })
      })
    })

    it('nor when the empty place is chosen over a folder of a few notes', async () => {
      const [few, dir] = [await notesIn('Alpha', 2, alpha), await notesIn('Beta', 0, beta)]
      await withInputServer(async (base) => {
        await put(base, '/', { path: few })
        expect(await json(await put(base, '/', { path: dir }))).toMatchObject({ count: 0 })
        expect(await json(await fetch(`${base}/last-read`))).toMatchObject({ notes: null })
      })
    })

    it('compares with nothing after Stop using this folder', async () => {
      const [dir, other] = [await notesIn('Alpha', 8, alpha), await notesIn('Beta', 8, beta)]
      await withInputServer(async (base) => {
        await put(base, '/', { path: dir })
        await put(base, '/', { path: '' })
        expect((await put(base, '/', { path: other })).status).toBe(200)
      })
    })
  })

  it('stops using the Input folder when sent an empty path, and leaves the folder itself alone', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.writeFile(path.join(VAULT, 'Note.md'), 'Body.')
    await withInputServer(async (base) => {
      expect(((await (await put(base, '/', { path: VAULT })).json()) as { set: boolean }).set).toBe(true)
      const res = await put(base, '/', { path: '  ' })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ ok: true, set: false, path: '', name: '', kind: null, readAt: null })
      expect(await (await fetch(base)).json()).toMatchObject({ set: false })
    })
    expect(JSON.parse(await fs.readFile(path.join(WORK, 'input-folder.json'), 'utf8'))).toEqual({ path: '', name: '', readAt: '' })
    expect((await fs.readdir(VAULT)).sort()).toEqual(['.obsidian', 'Note.md'])
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { source: string }
      expect(docs.source).not.toBe('obsidian-vault')
    })
  })

  it('forgets the copy Tomes kept when the Input folder is cleared', async () => {
    await withInputServer(async (base) => {
      const list = [{ path: 'NPCs/PC-Alpha.md', size: 10, modifiedMs: 1000 }]
      const plan = (await (await post(base, '/copy/plan', { name: 'Vault-Alpha', isObsidianVault: true, files: list })).json()) as { uploadId: string }
      await post(base, '/copy/files', { uploadId: plan.uploadId, files: [{ path: 'NPCs/PC-Alpha.md', text: '# PC-Alpha', modifiedMs: 1000 }] })
      const done = (await (await post(base, '/copy/finish', { uploadId: plan.uploadId })).json()) as { path: string }
      await fs.access(done.path)
      expect(((await (await put(base, '/', { path: '' })).json()) as { set: boolean }).set).toBe(false)
      await expect(fs.access(done.path)).rejects.toThrow()
    })
  })

  it('has no vault map for a folder that is not a vault', async () => {
    await writeConfig({}, false)
    await fs.rm(path.join(VAULT, '.obsidian'), { recursive: true, force: true })
    await withInputServer(async (base) => {
      expect((await fetch(`${base}/vault-map`)).status).toBe(400)
    })
  })

  it('keeps its name and reads the Output folder when the folder has gone, rather than failing', async () => {
    await writeConfig({ path: path.join(WORK, 'gone', 'Vault-Alpha'), name: 'Vault-Alpha' }, false)
    await fs.writeFile(path.join(LORE, 'Lore.txt'), 'From the Output folder.')
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, name: 'Vault-Alpha', missing: true, kind: null })
      // Refresh of a folder that is still gone answers its state, not an error.
      const res = await post(base, '/refresh', {})
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ missing: true, name: 'Vault-Alpha' })
    })
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { source?: string; documents: Array<{ id: string }> }
      expect(docs.source).toBeUndefined()
      expect(docs.documents.map((d) => d.id)).toEqual(['Lore.txt'])
    })
  })

  it('is read from the Output folder when no Input folder is set', async () => {
    await fs.writeFile(path.join(LORE, 'Lore.txt'), 'Output folder lore.')
    await withLoreServer(async (base) => {
      const docs = (await (await fetch(`${base}/documents`)).json()) as { documents: Array<{ id: string }> }
      expect(docs.documents.map((d) => d.id)).toEqual(['Lore.txt'])
    })
  })

  it('carries a vault that was switched on across from the old setting, once', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.writeFile(
      path.join(WORK, 'obsidian-vault.json'),
      JSON.stringify({ enabled: true, vaultPath: VAULT, modeB: true, useClaudeMdContext: false }),
    )
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: VAULT, kind: 'obsidian-vault' })
    })
    const stored = JSON.parse(await fs.readFile(path.join(WORK, 'input-folder.json'), 'utf8'))
    expect(stored).toMatchObject({ path: VAULT })
    expect(stored).not.toHaveProperty('modeB')
    // The old file stays, and is not read again.
    await fs.writeFile(path.join(WORK, 'obsidian-vault.json'), JSON.stringify({ enabled: true, vaultPath: '/elsewhere' }))
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ path: VAULT })
    })
  })

  it('leaves the Input folder unset when the old vault setting was off', async () => {
    await fs.writeFile(path.join(WORK, 'obsidian-vault.json'), JSON.stringify({ enabled: false, vaultPath: VAULT }))
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: false, path: '' })
    })
  })
})

describe('an Input folder saved as a browser copy that is gone', () => {
  const savedInput = process.env.TUSKS_INPUT_DIR
  afterEach(() => {
    if (savedInput === undefined) delete process.env.TUSKS_INPUT_DIR
    else process.env.TUSKS_INPUT_DIR = savedInput
  })
  const goneCopy = () => path.join(WORK, 'input-copies', 'folders', 'Vault-Old')
  const saved = async () => JSON.parse(await fs.readFile(path.join(WORK, 'input-folder.json'), 'utf-8')) as { path: string; name: string; readAt: string }

  it('moves to the mounted folder and records it, with no press of Change', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), '# PC-Alpha')
    await fs.writeFile(path.join(WORK, 'input-folder.json'), JSON.stringify({ path: goneCopy(), name: 'Vault-Old', readAt: '' }))
    process.env.TUSKS_INPUT_DIR = VAULT
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: VAULT, missing: false, kind: 'obsidian-vault', browserCopy: false, count: 1 })
    })
    const after = await saved()
    expect(after.path).toBe(VAULT)
    expect(after.readAt).not.toBe('')
  })

  it('stays missing when nothing is mounted, or the mount holds nothing', async () => {
    await fs.writeFile(path.join(WORK, 'input-folder.json'), JSON.stringify({ path: goneCopy(), name: 'Vault-Old', readAt: '' }))
    delete process.env.TUSKS_INPUT_DIR
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: goneCopy(), missing: true })
    })
    process.env.TUSKS_INPUT_DIR = VAULT
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ path: goneCopy(), missing: true })
    })
    expect((await saved()).path).toBe(goneCopy())
  })

  it('leaves a missing folder that was read from disk alone', async () => {
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), '# PC-Alpha')
    const gone = path.join(WORK, 'moved-away')
    await fs.writeFile(path.join(WORK, 'input-folder.json'), JSON.stringify({ path: gone, name: 'moved-away', readAt: '' }))
    process.env.TUSKS_INPUT_DIR = VAULT
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ path: gone, missing: true })
    })
  })
})

describe('a fresh install with a mounted folder', () => {
  const savedInput = process.env.TUSKS_INPUT_DIR
  afterEach(() => {
    if (savedInput === undefined) delete process.env.TUSKS_INPUT_DIR
    else process.env.TUSKS_INPUT_DIR = savedInput
  })

  it('reads the mounted folder when no Input folder setting exists yet', async () => {
    await fs.mkdir(path.join(VAULT, '.obsidian'))
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), '# PC-Alpha')
    process.env.TUSKS_INPUT_DIR = VAULT
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: VAULT, missing: false, kind: 'obsidian-vault', count: 1 })
    })
  })

  it('stays unset after Stop using this folder, whatever is mounted', async () => {
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), '# PC-Alpha')
    await fs.writeFile(path.join(WORK, 'input-folder.json'), JSON.stringify({ path: '', name: '', readAt: '' }))
    process.env.TUSKS_INPUT_DIR = VAULT
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: false, path: '' })
    })
  })

  it('stays unset when nothing is mounted', async () => {
    delete process.env.TUSKS_INPUT_DIR
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: false, path: '' })
    })
  })
})

describe('a mounted folder changed by the launcher (mountSeen)', () => {
  const savedEnv = { dir: process.env.TUSKS_INPUT_DIR, label: process.env.TUSKS_INPUT_DIR_LABEL }
  afterEach(() => {
    for (const [k, v] of [['TUSKS_INPUT_DIR', savedEnv.dir], ['TUSKS_INPUT_DIR_LABEL', savedEnv.label]] as const) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  const saved = async () =>
    JSON.parse(await fs.readFile(path.join(WORK, 'input-folder.json'), 'utf-8')) as {
      path: string
      name: string
      readAt: string
      mountSeen?: string
    }

  async function seedMount(): Promise<void> {
    await fs.mkdir(path.join(VAULT, '.obsidian'), { recursive: true })
    await fs.writeFile(path.join(VAULT, 'PC-Alpha.md'), '# PC-Alpha')
  }

  async function seedBrowserCopy(name = 'Browser-Vault'): Promise<string> {
    const dir = path.join(WORK, 'input-copies', 'folders', name)
    await fs.mkdir(path.join(dir, '.obsidian'), { recursive: true })
    await fs.writeFile(path.join(dir, 'PC-Beta.md'), '# PC-Beta')
    return dir
  }

  it('adopts the mount when the launcher changed TUSKS_INPUT_DIR_LABEL since the choice was made', async () => {
    await seedMount()
    const copy = await seedBrowserCopy()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: copy, name: 'Browser-Vault', readAt: '2026-12-01T00:00:00.000Z', mountSeen: 'D:/Old-Mount' }),
    )
    process.env.TUSKS_INPUT_DIR = VAULT
    process.env.TUSKS_INPUT_DIR_LABEL = 'D:/New-Mount'
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({
        set: true,
        path: VAULT,
        missing: false,
        browserCopy: false,
        kind: 'obsidian-vault',
        count: 1,
      })
    })
    expect(await saved()).toMatchObject({ path: VAULT, mountSeen: 'D:/New-Mount' })
  })

  it('keeps a browser copy when the mount label is unchanged', async () => {
    await seedMount()
    const copy = await seedBrowserCopy()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: copy, name: 'Browser-Vault', readAt: '2026-12-01T00:00:00.000Z', mountSeen: 'D:/Same-Mount' }),
    )
    process.env.TUSKS_INPUT_DIR = VAULT
    process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Same-Mount'
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({
        set: true,
        path: copy,
        name: 'Browser-Vault',
        browserCopy: true,
        missing: false,
      })
    })
    expect(await saved()).toMatchObject({ path: copy, mountSeen: 'D:/Same-Mount' })
  })

  it('keeps a saved empty path (Stop using this folder) when the mount label is unchanged', async () => {
    await seedMount()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: '', name: '', readAt: '', mountSeen: 'D:/Same-Mount' }),
    )
    process.env.TUSKS_INPUT_DIR = VAULT
    process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Same-Mount'
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: false, path: '' })
    })
  })

  it('adopts the mount for a legacy file without mountSeen that holds a browser copy (upgrade case)', async () => {
    await seedMount()
    const copy = await seedBrowserCopy()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: copy, name: 'Browser-Vault', readAt: '2026-12-01T00:00:00.000Z' }),
    )
    process.env.TUSKS_INPUT_DIR = VAULT
    process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Mounted-Vault'
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({
        set: true,
        path: VAULT,
        browserCopy: false,
        missing: false,
      })
    })
    expect(await saved()).toMatchObject({ path: VAULT, mountSeen: 'D:/Mounted-Vault' })
  })

  it('falls back to TUSKS_INPUT_DIR when TUSKS_INPUT_DIR_LABEL is unset', async () => {
    await seedMount()
    const copy = await seedBrowserCopy()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: copy, name: 'Browser-Vault', readAt: '2026-12-01T00:00:00.000Z', mountSeen: VAULT }),
    )
    process.env.TUSKS_INPUT_DIR = VAULT
    delete process.env.TUSKS_INPUT_DIR_LABEL
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: copy, browserCopy: true })
    })
  })

  it('records mountSeen when saving a choice or stopping, and leaves it off on desktop (no mount)', async () => {
    await seedMount()
    await withInputServer(async (base) => {
      const put = (body: unknown) =>
        fetch(`${base}/`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      delete process.env.TUSKS_INPUT_DIR
      delete process.env.TUSKS_INPUT_DIR_LABEL
      expect((await put({ path: VAULT })).status).toBe(200)
      expect(await saved()).not.toHaveProperty('mountSeen')

      process.env.TUSKS_INPUT_DIR = VAULT
      process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Campaign/Vault'
      expect((await put({ path: '' })).status).toBe(200)
      expect(await saved()).toMatchObject({ path: '', mountSeen: 'D:/Campaign/Vault' })
    })
  })

  it('keeps a browser copy unchanged when nothing is mounted (desktop)', async () => {
    const copy = await seedBrowserCopy()
    await fs.writeFile(
      path.join(WORK, 'input-folder.json'),
      JSON.stringify({ path: copy, name: 'Browser-Vault', readAt: '2026-12-01T00:00:00.000Z' }),
    )
    delete process.env.TUSKS_INPUT_DIR
    delete process.env.TUSKS_INPUT_DIR_LABEL
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, path: copy, browserCopy: true, missing: false })
    })
    expect(await saved()).not.toHaveProperty('mountSeen')
  })
})

describe('a folder read in the browser', () => {
  it('is sent, kept across a restart, read like any vault, and refreshed with only what changed', async () => {
    await withInputServer(async (base) => {
      const post = (route: string, body: unknown) =>
        fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const list = [
        { path: 'NPCs/PC-Alpha.md', size: 40, modifiedMs: 1000 },
        { path: 'Places/Place-Delta.md', size: 20, modifiedMs: 1000 },
        { path: '.obsidian/app.md', size: 1, modifiedMs: 1000 },
      ]
      const plan = (await (await post('/copy/plan', { name: 'Vault-Alpha', isObsidianVault: true, files: list })).json()) as {
        uploadId: string
        send: string[]
        remove: string[]
      }
      expect(plan.send).toEqual(['NPCs/PC-Alpha.md', 'Places/Place-Delta.md'])
      const files = [
        { path: 'NPCs/PC-Alpha.md', text: '---\naliases: [Alpha]\n---\n# PC-Alpha', modifiedMs: 1000 },
        { path: 'Places/Place-Delta.md', text: '# Place-Delta', modifiedMs: 1000 },
      ]
      expect(await (await post('/copy/files', { uploadId: plan.uploadId, files })).json()).toEqual({ ok: true, received: 2, skipped: 0 })
      const done = (await (await post('/copy/finish', { uploadId: plan.uploadId })).json()) as { path: string; name: string; kind: string; browserCopy: boolean; count: number }
      expect(done).toMatchObject({ name: 'Vault-Alpha', kind: 'obsidian-vault', browserCopy: true, count: 2 })
      // The copy is in the data directory, not the system's temporary one.
      expect(done.path.startsWith(path.join(WORK, 'input-copies'))).toBe(true)

      // The same folder again, with one note changed, one new and one gone.
      const next = [
        { path: 'NPCs/PC-Alpha.md', size: 41, modifiedMs: 2000 },
        { path: 'Places/Place-Delta.md', size: 20, modifiedMs: 1000 },
        { path: 'Places/Place-Echo.md', size: 14, modifiedMs: 1000 },
      ]
      const again = (await (await post('/copy/plan', { name: 'Vault-Alpha', isObsidianVault: true, files: next.slice(0, 3) })).json()) as { uploadId: string; send: string[]; remove: string[]; unchanged: number }
      expect(again.send).toEqual(['NPCs/PC-Alpha.md', 'Places/Place-Echo.md'])
      expect(again.unchanged).toBe(1)
      expect(again.remove).toEqual([])
      const gone = (await (await post('/copy/plan', { name: 'Vault-Alpha', isObsidianVault: true, files: [next[0], next[2]] })).json()) as { uploadId: string; send: string[]; remove: string[] }
      expect(gone.remove).toEqual(['Places/Place-Delta.md'])
      await post('/copy/files', {
        uploadId: gone.uploadId,
        files: [
          { path: 'NPCs/PC-Alpha.md', text: '# PC-Alpha, changed', modifiedMs: 2000 },
          { path: 'Places/Place-Echo.md', text: '# Place-Echo', modifiedMs: 1000 },
          { path: 'Places/Place-Delta.md', text: 'not asked for', modifiedMs: 1000 },
        ],
      })
      const asked = await post('/copy/finish', { uploadId: gone.uploadId })
      expect(asked.status).toBe(409)
      expect(await asked.json()).toMatchObject({ lost: { count: 1, held: 2, examples: ['Places/Place-Delta.md'] } })
      const refreshed = (await (await post('/copy/finish', { uploadId: gone.uploadId, dropMissing: true })).json()) as { path: string; removed: number; count: number }
      expect(refreshed.removed).toBe(1)
      expect(refreshed.count).toBe(2)
      expect((await fs.readdir(refreshed.path, { recursive: true })).map(String).filter((p) => p.endsWith('.md')).sort().map((p) => p.split(path.sep).join('/')))
        .toEqual(['NPCs/PC-Alpha.md', 'Places/Place-Echo.md'])

      // A restart: the saved folder is still there to read.
      vi.resetModules()
    })
    await withInputServer(async (base) => {
      expect(await (await fetch(base)).json()).toMatchObject({ set: true, missing: false, browserCopy: true, name: 'Vault-Alpha', kind: 'obsidian-vault' })
    })
  })

  it('keeps a plain folder of text, PDF and Word files, and reads it with the document reader', async () => {
    await withInputServer(async (base) => {
      const post = (route: string, body: unknown) =>
        fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const list = [
        { path: 'Notes.txt', size: 22, modifiedMs: 1000 },
        { path: 'Handouts/Map.pdf', size: 8, modifiedMs: 1000 },
        { path: 'Sheet.xlsx', size: 8, modifiedMs: 1000 },
      ]
      const plan = (await (await post('/copy/plan', { name: 'Folder-Alpha', isObsidianVault: false, files: list })).json()) as { uploadId: string; send: string[] }
      expect(plan.send).toEqual(['Notes.txt', 'Handouts/Map.pdf'])
      await post('/copy/files', {
        uploadId: plan.uploadId,
        files: [
          { path: 'Notes.txt', text: 'Place-Delta is a city.', modifiedMs: 1000 },
          { path: 'Handouts/Map.pdf', text: Buffer.from('%PDF-1.4\n').toString('base64'), encoding: 'base64', modifiedMs: 1000 },
        ],
      })
      const done = (await (await post('/copy/finish', { uploadId: plan.uploadId })).json()) as { kind: string; browserCopy: boolean; count: number }
      expect(done).toMatchObject({ kind: 'folder', browserCopy: true, count: 2 })
    })
  })

  it('never answers an error loop when the copy is gone: it keeps the name and asks to be read again', async () => {
    // A path the way versions up to 2.9.2 saved it: in the temporary directory.
    const stale = path.join(tmpdir(), 'tusks-tomes-browser-copy', 'vaults', 'Vault-Alpha')
    await fs.writeFile(path.join(WORK, 'obsidian-vault.json'), JSON.stringify({ enabled: true, vaultPath: stale }))
    await withInputServer(async (base) => {
      const status = await (await fetch(base)).json()
      expect(status).toMatchObject({ set: true, name: 'Vault-Alpha', missing: true, browserCopy: true })
      const refreshed = await fetch(`${base}/refresh`, { method: 'POST' })
      expect(refreshed.status).toBe(200)
    })
  })
})

describe('saving a chronicle .docx into the Output folder when the disk refuses', () => {
  async function withLoreRoutes<T>(fn: (base: string) => Promise<T>): Promise<T> {
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use(express.json())
    app.use('/api/lore', loreRouter())
    const server: Server = createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      const { port } = server.address() as AddressInfo
      return await fn(`http://127.0.0.1:${port}/api/lore`)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
  const saveDocx = (base: string) =>
    fetch(`${base}/save-chronicle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaign: 'Campaign-Alpha', sessionNumber: 3, chronicle: '# Chapter\n\nPC-Alpha rests.' }),
    })
  const fsError = (code: string, message: string) => Object.assign(new Error(`${code}: ${message}`), { code })
  const docxFiles = async () => (await fs.readdir(path.join(LORE, 'Sessions', 'Campaign-Alpha'), { recursive: true }).catch(() => [])).filter((n) => String(n).includes('.docx'))

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('writes the .docx into <Output folder>/Sessions/<campaign> when the disk is healthy', async () => {
    await withLoreRoutes(async (base) => {
      const res = await saveDocx(base)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; relativeToLore: string }
      expect(body.ok).toBe(true)
      expect(body.relativeToLore).toMatch(/^Sessions\/Campaign-Alpha\/Session-03-\d{4}-\d{2}-\d{2}-full\.docx$/)
    })
    expect(await docxFiles()).toHaveLength(1)
  })

  it('answers 500 with the disk-full message and saves no .docx when the disk is full (ENOSPC)', async () => {
    const realWrite = fs.writeFile.bind(fs)
    vi.spyOn(fs, 'writeFile').mockImplementation(async (file, ...rest) => {
      if (String(file).includes('.docx.')) throw fsError('ENOSPC', 'no space left on device, write')
      return realWrite(file, ...(rest as [never]))
    })
    await withLoreRoutes(async (base) => {
      const res = await saveDocx(base)
      expect(res.status).toBe(500)
      const body = (await res.json()) as { ok?: boolean; error: string }
      expect(body.ok).toBeUndefined()
      expect(body.error).toBe('The disk is full. Free some space, then try again.')
    })
    expect(await docxFiles()).toEqual([])
  })

  it('answers 500 with the permission message when the campaign folder cannot be created (EACCES)', async () => {
    const realMkdir = fs.mkdir.bind(fs)
    vi.spyOn(fs, 'mkdir').mockImplementation((async (dir: string, ...rest: unknown[]) => {
      if (String(dir).endsWith('Campaign-Alpha')) throw fsError('EACCES', `permission denied, mkdir '${dir}'`)
      return (realMkdir as (...a: unknown[]) => Promise<unknown>)(dir, ...rest)
    }) as typeof fs.mkdir)
    await withLoreRoutes(async (base) => {
      const res = await saveDocx(base)
      expect(res.status).toBe(500)
      expect(((await res.json()) as { error: string }).error).toMatch(/^EACCES: permission denied, mkdir /)
    })
    expect(await docxFiles()).toEqual([])
  })
})

describe('folders left out', () => {
  const put = async (files: Record<string, string>, root = VAULT) => {
    for (const [rel, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true })
      await fs.writeFile(path.join(root, rel), text)
    }
  }
  const NOTES = {
    'Places/Tarnwick.md': '---\ntype: location\n---\nA town.\n',
    'Places/Hidden/Vault-Beta.md': '---\ntype: location\n---\nNobody knows.\n',
    'Places/Hidden/Deep/Vault-Gamma.md': '---\ntype: location\n---\nNobody at all.\n',
    'People/PC-Alpha.md': '---\ntype: npc\n---\nA traveller.\n',
    'Templates/NPC.md': '---\ntype: npc\n---\n',
    'Index.md': 'Start here.\n',
  }
  const send = (url: string, body: unknown, method = 'POST') =>
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  type Row = { path: string; notes: number; read: boolean; byDefault: boolean }
  const rows = async (res: Response) => ((await res.json()) as { folders: Row[] }).folders.map((f) => [f.path, f.notes, f.read])
  const count = async (base: string) => ((await (await fetch(base)).json()) as { count: number }).count
  const read = async () => {
    const { resolveInputSource } = await import('../services/source/inputFolder.js')
    const { walkVaultNotes, buildObsidianAliasIndex } = await import('../services/obsidian/vaultAdapter.js')
    const source = (await resolveInputSource())!
    const notes: string[] = []
    for await (const { relPath } of walkVaultNotes(source.path, source.excludeDirs)) notes.push(relPath)
    const { index } = await buildObsidianAliasIndex(source.path, source.excludeDirs)
    return { notes: notes.sort(), names: Object.keys(index.byEntity).sort() }
  }

  it('shows every folder, with the ones Tomes leaves out by itself unticked', async () => {
    await writeConfig()
    await put(NOTES)
    await withInputServer(async (base) => {
      const res = await fetch(`${base}/folders`)
      const body = (await res.clone().json()) as { loose: number }
      expect(body.loose).toBe(1)
      expect(await rows(res)).toEqual([
        ['People', 1, true], ['Places', 1, true], ['Places/Hidden', 1, true], ['Places/Hidden/Deep', 1, true], ['Templates', 1, false],
      ])
    })
  })

  it('leaves out a folder and all inside it, reads one it would not, and never calls that a change to the notes', async () => {
    await writeConfig()
    await put(NOTES)
    await withInputServer(async (base) => {
      await send(`${base}/refresh`, {})
      expect(await count(base)).toBe(5)
      expect((await send(`${base}/folders`, { skip: ['Places/Hidden'], read: ['Templates'] })).status).toBe(200)
      expect((await read()).notes).toEqual(['Index.md', 'People/PC-Alpha.md', 'Places/Tarnwick.md', 'Templates/NPC.md'])
      const after = (await (await fetch(base)).json()) as { count: number; changes: { added: number; changed: number; removed: number } }
      expect(after.count).toBe(4)
      expect(after.changes).toMatchObject({ added: 0, changed: 0, removed: 0 })
      // Kept when the folder is read again, and undone whole.
      await send(`${base}/refresh`, {})
      expect(await count(base)).toBe(4)
      await send(`${base}/folders`, { skip: [], read: [] })
      const back = (await (await fetch(base)).json()) as { count: number; changes: { added: number; removed: number } }
      expect(back.count).toBe(5)
      expect(back.changes).toMatchObject({ added: 0, removed: 0 })
      // A note edited in a folder that came back is still noticed.
      await fs.writeFile(path.join(VAULT, 'Places/Hidden/Vault-Beta.md'), 'Somebody knows now.')
      const { forgetInputStatusCache } = await import('../services/source/inputStatus.js')
      forgetInputStatusCache()
      expect(((await (await fetch(base)).json()) as { changes: { changed: number } }).changes.changed).toBe(1)
    })
  })

  it('keeps the names of a left-out folder out of a curated entity index too', async () => {
    await writeConfig()
    await put({
      ...NOTES,
      '_system/entity-index.json': JSON.stringify([
        { name: 'Tarnwick', type: 'location', path: 'Places/Tarnwick.md' },
        { name: 'Vault-Beta', type: 'location', path: 'Places/Hidden/Vault-Beta.md' },
      ]),
    })
    await withInputServer(async (base) => {
      expect((await read()).names).toEqual(['Tarnwick', 'Vault-Beta'])
      await send(`${base}/folders`, { skip: ['Places/Hidden'], read: [] })
      expect((await read()).names).toEqual(['Tarnwick'])
    })
  })

  it('keeps the names of a folder unticked by itself out of the entity index, until it is ticked', async () => {
    await writeConfig()
    await put({ ...NOTES, '_system/entity-index.json': JSON.stringify([{ name: 'Tarnwick', path: 'Places/Tarnwick.md' }, { name: 'Vault-Beta', path: 'Templates/NPC.md' }]) })
    await withInputServer(async (base) => {
      expect((await read()).names).toEqual(['Tarnwick'])
      await send(`${base}/folders`, { skip: [], read: ['Templates'] })
      expect((await read()).names).toEqual(['Tarnwick', 'Vault-Beta'])
    })
  })

  it('leaves an accented folder out however it is spelled', async () => {
    const [composed, decomposed] = ['Caf\u00e9', 'Cafe\u0301']
    for (const vault of [true, false]) {
      await fs.rm(VAULT, { recursive: true, force: true })
      await writeConfig({}, vault)
      await put({ 'Index.md': 'Start here.\n', [`${decomposed}/Vault-Delta.md`]: 'Hush.\n' })
      await withInputServer(async (base) => {
        await send(`${base}/folders`, { skip: [decomposed], read: [] })
        expect(await count(base)).toBe(1)
        await fs.rename(path.join(VAULT, decomposed), path.join(VAULT, composed))
        await send(`${base}/refresh`, {})
        expect(await count(base)).toBe(1)
        expect(await rows(await fetch(`${base}/folders`))).toEqual([[composed, 1, false]])
      })
    }
  })

  it('keeps the choice when most notes of the same folder are gone, and for a folder that is away', async () => {
    await writeConfig()
    await put({ ...NOTES, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Rumours/Rumour-${i}.md`, 'x'])), 'Secrets/Vault-Delta.md': 'Hush.' })
    await withInputServer(async (base) => {
      await send(`${base}/refresh`, {})
      await send(`${base}/folders`, { skip: ['Places/Hidden', 'Secrets', 'Templates'], read: [] })
      await fs.rm(path.join(VAULT, 'Rumours'), { recursive: true })
      const secrets = path.join(WORK, 'Secrets-away')
      await fs.rename(path.join(VAULT, 'Secrets'), secrets)
      expect((await send(`${base}/refresh`, {})).status).toBe(409)
      await send(`${base}/refresh`, { replace: true })
      await send(`${base}/folders`, { skip: ['Places/Hidden', 'Templates'], read: [] })
      await fs.rename(secrets, path.join(VAULT, 'Secrets'))
      expect((await read()).notes).toEqual(['Index.md', 'People/PC-Alpha.md', 'Places/Tarnwick.md'])
    })
  })

  it('remembers what is left out of a folder used before', async () => {
    const other = path.join(WORK, 'other')
    await writeConfig()
    await put(NOTES)
    await put(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Places/Hidden/Other-${i}.md`, `Another campaign, ${i}.`])), other)
    await withInputServer(async (base) => {
      await send(`${base}/refresh`, {})
      await send(`${base}/folders`, { skip: ['Places/Hidden', 'Templates'], read: [] })
      await send(base, { path: other, replace: true }, 'PUT')
      expect(await count(base)).toBe(0) // a folder of that name there too: asked first
      await send(`${base}/folders`, { skip: [], read: [] })
      expect(await count(base)).toBe(6)
      await send(base, { path: VAULT, replace: true }, 'PUT')
      expect(await count(base)).toBe(3)
      await send(base, { path: '' }, 'PUT')
      await send(base, { path: VAULT, replace: true }, 'PUT')
      expect(await count(base)).toBe(3)
    })
  })

  describe('the folder the computer mounts', () => {
    const names = ['TUSKS_INPUT_DIR', 'TUSKS_INPUT_DIR_LABEL', 'TUSKS_START_LINE'] as const
    const saved = names.map((name) => process.env[name])
    let other: string
    let MOUNT: { path: string; label: string }
    const spare = async (base: string) => ((await (await fetch(base)).json()) as { mountNotInUse: unknown }).mountNotInUse
    beforeEach(async () => {
      other = path.join(WORK, 'other-notes')
      MOUNT = { path: VAULT, label: 'D:/Campaign/Notes' }
      Object.assign(process.env, { TUSKS_INPUT_DIR: VAULT, TUSKS_INPUT_DIR_LABEL: MOUNT.label })
      delete process.env.TUSKS_START_LINE
      await fs.rm(path.join(WORK, 'input-folder.json'), { force: true })
      await put(NOTES)
      await put({ 'Other.md': 'Another campaign.' }, other)
    })
    afterEach(() => names.forEach((name, i) => {
      if (saved[i] === undefined) delete process.env[name]
      else process.env[name] = saved[i]
    }))

    // Escaped gap, found on 23 Dec 2026: no way back to it once another was chosen.
    it('is offered again while another folder is read, or none, and brings what was left out of it back', async () => {
      await withInputServer(async (base) => {
        expect(await spare(base)).toBeNull()
        await send(`${base}/folders`, { skip: ['Places/Hidden', 'Templates'], read: [] })
        for (const elsewhere of [other, '']) {
          await send(base, { path: elsewhere, replace: true }, 'PUT')
          expect(await spare(base)).toEqual(MOUNT)
          const back = await send(base, { path: VAULT, replace: true }, 'PUT')
          expect(await back.json()).toMatchObject({ ok: true, path: VAULT, mountNotInUse: null })
          expect(await count(base)).toBe(3)
        }
      })
    })

    it('asks about another folder mounted in its place, and keeps the answers apart', async () => {
      await withInputServer(async (base) => {
        await send(`${base}/folders`, { skip: ['Places/Hidden', 'Templates'], read: [] })
        await send(base, { path: '' }, 'PUT')
        process.env.TUSKS_INPUT_DIR_LABEL = 'D:/Campaign/Others'
        await send(base, { path: VAULT, replace: true }, 'PUT')
        expect(await count(base)).toBe(3)
        await send(`${base}/folders`, { skip: ['Templates'], read: [] })
        expect(await count(base)).toBe(5)
        await send(base, { path: '' }, 'PUT')
        process.env.TUSKS_INPUT_DIR_LABEL = MOUNT.label
        await send(base, { path: VAULT, replace: true }, 'PUT')
        expect(await count(base)).toBe(3)
      })
    })

    it('is offered when the setting is damaged, and not when it is empty or the pasted line names no notes', async () => {
      await fs.writeFile(path.join(WORK, 'input-folder.json'), '{ "path":')
      await withInputServer(async (base) => {
        expect(await spare(base)).toEqual(MOUNT)
        Object.assign(process.env, { TUSKS_START_LINE: 'docker compose up', TUSKS_INPUT_DIR_LABEL: '' })
        expect(await spare(base)).toBeNull()
        Object.assign(process.env, { TUSKS_INPUT_DIR_LABEL: MOUNT.label, TUSKS_INPUT_DIR: path.join(WORK, 'empty') })
        await fs.mkdir(path.join(WORK, 'empty'), { recursive: true })
        expect(await spare(base)).toBeNull()
      })
    })
  })

  it('uses no map that may tell of a folder left out since, and keeps out what was out by itself', async () => {
    await writeConfig()
    await put({ ...NOTES, 'Secrets/Vault-Delta.md': 'Hush.\n' })
    const { loreRouter } = await import('./lore.js')
    const app = express()
    app.use('/api/lore', loreRouter())
    app.use('/api/input-folder', (await import('./inputFolder.js')).inputFolderRouter())
    const server = app.listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    const root = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`
    const base = `${root}/input-folder`
    const mapped = async () => ((await (await fetch(`${root}/lore/documents`)).json()) as { documents: Array<{ id: string }> }).documents.some((d) => d.id === '__vault-map__')
    const writeMap = async () => {
      const { fingerprint } = (await (await fetch(`${base}/vault-map`)).json()) as { fingerprint: string }
      const map = { folders: [{ path: 'Places', purpose: 'Towns.', consultWhen: 'c', role: 'canon' }] }
      expect((await send(`${base}/vault-map`, { fingerprint, map }, 'PUT')).status).toBe(200)
    }
    try {
      await writeMap()
      expect(await mapped()).toBe(true)
      await send(`${base}/folders`, { skip: ['Secrets', 'Templates'], read: [] })
      expect(await mapped()).toBe(false)
      expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(true)
      await writeMap()
      expect(await mapped()).toBe(true)
      const { readVaultLayoutFor } = await import('../services/obsidian/vaultMapStore.js')
      // Templates was out before anybody said so, and Tusk's Vault reads this too; Secrets is a choice made here alone.
      expect((await readVaultLayoutFor(VAULT))!.roles).toEqual({ Places: 'canon', Templates: 'exclude' })
    } finally {
      await new Promise((r) => server.close(r))
    }
  })

  it('never shows the AI a left-out folder when it writes the vault map', async () => {
    await writeConfig()
    await put({ ...NOTES, 'Secrets/Vault-Delta.md': 'Hush.\n' })
    await withInputServer(async (base) => {
      await send(`${base}/folders`, { skip: ['Secrets', 'Places/Hidden'], read: [] })
      const shown = await (await fetch(`${base}/vault-map`)).text()
      expect(shown).toContain('Tarnwick')
      expect(shown).not.toMatch(/Secrets|Vault-Delta|Hidden|Vault-Beta/)
    })
  })

  it('reads a ticked folder whatever role the map gave it', async () => {
    await writeConfig()
    await put({ ...NOTES, '.tusks-vault-layout.json': JSON.stringify({ version: 1, roles: { People: 'exclude', Places: 'canon' } }) })
    await withInputServer(async (base) => {
      expect((await read()).notes).not.toContain('People/PC-Alpha.md')
      await send(`${base}/folders`, { skip: [], read: ['People'] })
      expect((await read()).notes).toContain('People/PC-Alpha.md')
      // Its only left-out folder ticked, the layout still stands: the built-in list doesn't come back.
      expect((await read()).notes).toContain('Templates/NPC.md')
      const { resolveInputSource } = await import('../services/source/inputFolder.js')
      expect((await resolveInputSource())!.layout!.roles).toEqual({ Places: 'canon' })
    })
  })

  it('works on a folder that is no vault, and follows the notes to where they moved but not to others', async () => {
    const moved = path.join(WORK, 'moved')
    const other = path.join(WORK, 'other')
    await writeConfig({}, false)
    await put(NOTES)
    await put(NOTES, moved)
    await put({ ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Places/Hidden/Other-${i}.md`, `Another campaign, ${i}.`])) }, other)
    await withInputServer(async (base) => {
      await send(`${base}/refresh`, {})
      expect(await count(base)).toBe(6)
      await send(`${base}/folders`, { skip: ['Places/Hidden'], read: [] })
      expect(await count(base)).toBe(4)
      await send(base, { path: moved, replace: true }, 'PUT')
      expect(await count(base)).toBe(4)
      await send(base, { path: other, replace: true }, 'PUT')
      expect(await count(base)).toBe(0)
      expect(((await (await fetch(`${base}/folders`)).json()) as { unsure: unknown }).unsure).toEqual({ because: 'left-out-elsewhere', folders: ['Places/Hidden'] })
    })
  })

  it('refuses a folder outside the Input folder, and changes nothing', async () => {
    await writeConfig()
    await put(NOTES)
    await withInputServer(async (base) => {
      for (const skip of [['../Elsewhere'], ['/Places'], ['Places//Hidden'], [''], 'Places', [7]]) {
        expect((await send(`${base}/folders`, { skip, read: [] })).status).toBe(400)
      }
      expect(await count(base)).toBe(5)
    })
  })
})
