import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Route tests for the Obsidian add-on's CLAUDE.md generator + status. The
// vault stays read-only on the grounding path; the generator is the second
// sanctioned write (guarded behind the Claude Code add-on + a don't-clobber
// confirm). configDir/cacheDir are redirected to a temp dir, and
// isClaudeCodeMounted is mocked so we can flip the claude-code guard.

let WORK: string
let VAULT: string
let LORE: string
let ccLoaded = false
const savedLoreDir = process.env.TUSKS_LORE_DIR

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'obsidian-route-'))
  VAULT = await fs.mkdtemp(path.join(tmpdir(), 'obsidian-vault-'))
  // A lore folder of the test's own, so the vault layout file is written
  // there and never into a real Tusk's Lore folder beside the checkout.
  LORE = await fs.mkdtemp(path.join(tmpdir(), 'obsidian-lore-'))
  await fs.writeFile(path.join(LORE, 'tusks-lore.json'), JSON.stringify({ version: 1 }))
  process.env.TUSKS_LORE_DIR = LORE
  ccLoaded = false
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => {
    const actual = await vi.importActual<typeof import('../../../platform/appData')>('../../../platform/appData.js')
    return {
      ...actual,
      configDir: () => WORK,
      cacheDir: () => WORK,
    }
  })
  vi.doMock('../../providers/routes/claudeCode.js', () => ({
    isClaudeCodeMounted: () => ccLoaded,
  }))
})

afterEach(async () => {
  vi.doUnmock('../appData.js')
  vi.doUnmock('./claudeCode.js')
  vi.resetModules()
  if (savedLoreDir === undefined) delete process.env.TUSKS_LORE_DIR
  else process.env.TUSKS_LORE_DIR = savedLoreDir
  await fs.rm(WORK, { recursive: true, force: true })
  await fs.rm(VAULT, { recursive: true, force: true })
  await fs.rm(LORE, { recursive: true, force: true })
})

/** Write the obsidian-vault.json config the resolver/router read. */
async function writeConfig(extra: Record<string, unknown> = {}): Promise<void> {
  await fs.writeFile(
    path.join(WORK, 'obsidian-vault.json'),
    JSON.stringify({ enabled: true, vaultPath: VAULT, modeB: false, useClaudeMdContext: false, ...extra }),
  )
}

async function withObsidianServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const mod = await import('./obsidian.js')
  const app = express()
  app.use('/api/obsidian', mod.obsidianRouter())
  const server: Server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${addr.port}/api/obsidian`
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('POST /api/obsidian/generate-claude-md', () => {
  it('400s when the Claude Code add-on is not loaded', async () => {
    ccLoaded = false
    await writeConfig()
    await withObsidianServer(async (base) => {
      const res = await fetch(`${base}/generate-claude-md`, { method: 'POST' })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { error: string }
      expect(body.error).toContain('Claude Code add-on')
      // Nothing written to the vault.
      await expect(fs.access(path.join(VAULT, 'CLAUDE.md'))).rejects.toBeTruthy()
    })
  })

  it('writes a CLAUDE.md when both add-ons are in use', async () => {
    ccLoaded = true
    await writeConfig()
    await fs.mkdir(path.join(VAULT, '02 - NPCs'), { recursive: true })
    await fs.writeFile(path.join(VAULT, '02 - NPCs', 'Morlan.md'), `---\ntype: npc\naliases: [Gravedust]\n---\nbody`)
    await withObsidianServer(async (base) => {
      const res = await fetch(`${base}/generate-claude-md`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; replaced: boolean }
      expect(body.ok).toBe(true)
      expect(body.replaced).toBe(false)
      const written = await fs.readFile(path.join(VAULT, 'CLAUDE.md'), 'utf8')
      expect(written).toContain('# Vault navigation guide')
    })
  })

  it('409s when a CLAUDE.md already exists and overwrite is not set, then replaces on confirm', async () => {
    ccLoaded = true
    await writeConfig()
    await fs.writeFile(path.join(VAULT, 'CLAUDE.md'), '# Existing guide\n\nHand-written.\n')
    await withObsidianServer(async (base) => {
      const conflict = await fetch(`${base}/generate-claude-md`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      expect(conflict.status).toBe(409)
      const cbody = (await conflict.json()) as { exists: boolean; existingPreview: string }
      expect(cbody.exists).toBe(true)
      expect(cbody.existingPreview).toContain('Existing guide')
      // The existing file is untouched until the user confirms.
      expect(await fs.readFile(path.join(VAULT, 'CLAUDE.md'), 'utf8')).toContain('Hand-written.')

      const replaced = await fetch(`${base}/generate-claude-md`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwrite: true }),
      })
      expect(replaced.status).toBe(200)
      const rbody = (await replaced.json()) as { replaced: boolean }
      expect(rbody.replaced).toBe(true)
      const after = await fs.readFile(path.join(VAULT, 'CLAUDE.md'), 'utf8')
      expect(after).toContain('# Vault navigation guide')
      expect(after).not.toContain('Hand-written.')
    })
  })
})

describe('GET /api/obsidian/status', () => {
  it('reports claudeMdPresent for the configured vault', async () => {
    await writeConfig()
    await withObsidianServer(async (base) => {
      const before = (await (await fetch(`${base}/status`)).json()) as { claudeMdPresent: boolean }
      expect(before.claudeMdPresent).toBe(false)
      await fs.writeFile(path.join(VAULT, 'CLAUDE.md'), '# Guide\n')
      const after = (await (await fetch(`${base}/status`)).json()) as { claudeMdPresent: boolean }
      expect(after.claudeMdPresent).toBe(true)
    })
  })
})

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
    await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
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
      expect((await fs.readdir(VAULT)).sort()).toEqual(['01 - Sessions', '02 - NPCs'])

      // A new note in an existing folder does not make the map stale…
      await fs.writeFile(path.join(VAULT, '01 - Sessions', 'Session 02.md'), `---\ntype: session\n---\n## Recap\n`)
      expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(false)
      // …a new folder does.
      await fs.mkdir(path.join(VAULT, '03 - Locations'))
      await fs.writeFile(path.join(VAULT, '03 - Locations', 'Caminus.md'), `---\ntype: location\n---\n`)
      expect(((await (await fetch(`${base}/vault-map`)).json()) as { stale: boolean }).stale).toBe(true)
    })
  })

  it('refuses a map written for a shape the vault no longer has', async () => {
    await writeConfig()
    await seedVault()
    await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
      const body = (await (await fetch(`${base}/vault-map`)).json()) as { structure: { folders: Array<{ path: string }> } }
      expect(body.structure.folders.map((f) => f.path)).toEqual(['01 - Sessions', '02 - NPCs', 'Templates'])
    })
  })

  it('writes the folder roles to the lore folder as the vault layout file, never into the vault', async () => {
    ccLoaded = true
    await writeConfig()
    await seedVault()
    await fs.mkdir(path.join(VAULT, 'Drafts'))
    await fs.writeFile(path.join(VAULT, 'Drafts', 'Unused.md'), `---\ntype: npc\n---\nA draft.\n`)
    // A folder the built-in list skips, which the model gives no role.
    await fs.mkdir(path.join(VAULT, 'Templates'))
    await fs.writeFile(path.join(VAULT, 'Templates', 'NPC Template.md'), `---\ntype: npc\n---\nBlank.\n`)
    const roles = { '01 - Sessions': 'session-log', '02 - NPCs': 'canon', Drafts: 'exclude', Templates: 'exclude' }
    await withObsidianServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    const layout = JSON.parse(await fs.readFile(path.join(LORE, '.tusks-vault-layout.json'), 'utf8'))
    expect(layout).toMatchObject({ version: 1, writtenBy: 'tusks-tomes', roles })
    expect(typeof layout.builtAt).toBe('string')
    expect((await fs.readdir(VAULT)).sort()).toEqual(['01 - Sessions', '02 - NPCs', 'Drafts', 'Templates'])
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
    await withObsidianServer(async (base) => {
      const reindexed = (await (await fetch(`${base}/reindex`, { method: 'POST' })).json()) as { entityCount: number }
      expect(reindexed.entityCount).toBe(2)
      const guide = await fetch(`${base}/generate-claude-md`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwrite: true }),
      })
      expect(guide.status).toBe(200)
      const written = await fs.readFile(path.join(VAULT, 'CLAUDE.md'), 'utf8')
      expect(written).toContain('Lore entities indexed: **2**')
      expect(written).toContain('`Drafts/`')
      expect(written).not.toContain('`_MOCs/`')
      // The guide's folder and entity lists follow the layout too.
      const listed = written.split('## How Tusk')[0]
      expect(listed).not.toContain('Drafts')
      expect(listed).not.toContain('Unused')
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
    await withObsidianServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    // A second vault, mapped without roles: no layout of its own is written,
    // and the first vault's layout must not govern it.
    const other = await fs.mkdtemp(path.join(tmpdir(), 'obsidian-vault-b-'))
    try {
      await fs.mkdir(path.join(other, 'Drafts'))
      await fs.writeFile(path.join(other, 'Drafts', 'Hero.md'), `---\ntype: npc\n---\nA hero.\n`)
      await fs.mkdir(path.join(other, 'Templates'))
      await fs.writeFile(path.join(other, 'Templates', 'T.md'), `---\ntype: npc\n---\nBlank.\n`)
      await writeConfig({ vaultPath: other })
      await withObsidianServer(async (base) => {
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
      await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])

    process.env.TUSKS_LORE_DIR = path.join(WORK, 'no-such-lore')
    await withObsidianServer(async (base) => {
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
    await withObsidianServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])

    // The vault path is a link, and the lore folder sits inside the real vault.
    const vaultLink = path.join(WORK, 'vault-link')
    await fs.symlink(VAULT, vaultLink, linkType)
    process.env.TUSKS_LORE_DIR = inVault
    await writeConfig({ vaultPath: vaultLink })
    await withObsidianServer(async (base) => {
      expect((await putMap(base, ROLE_MAP)).status).toBe(200)
    })
    expect(await fs.readdir(inVault)).toEqual(['tusks-lore.json'])
  })
})

describe('a vault read in the browser', () => {
  it('is sent, used and read like any vault; the vault-writing actions refuse it; Forget drops it', async () => {
    // The copy goes under the test's own temp folder, not the real one.
    vi.doMock('node:os', async () => {
      const actual = await vi.importActual<typeof import('node:os')>('node:os')
      return { ...actual, default: { ...actual, tmpdir: () => WORK }, tmpdir: () => WORK }
    })
    ccLoaded = true
    await withObsidianServer(async (base) => {
      const post = (route: string, body: unknown) =>
        fetch(`${base}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const { uploadId } = (await (await post('/copy/begin', { name: 'Vault-Alpha' })).json()) as { uploadId: string }
      const files = [
        { path: 'NPCs/PC-Alpha.md', text: '---\naliases: [Alpha]\n---\n# PC-Alpha', modifiedMs: 0 },
        { path: '.obsidian/app.md', text: 'x', modifiedMs: 0 },
      ]
      expect(await (await post('/copy/files', { uploadId, files })).json()).toEqual({ ok: true, received: 1, skipped: 1 })
      const copy = (await (await post('/copy/finish', { uploadId, isObsidianVault: true })).json()) as { path: string }
      expect(copy.path.startsWith(path.join(WORK, 'tusks-tomes-browser-copy'))).toBe(true)

      const saved = await post('/config', { enabled: true, vaultPath: copy.path })
      expect(saved.status).toBe(200)
      expect(((await saved.json()) as { entityCount: number }).entityCount).toBeGreaterThan(0)
      const status = (await (await fetch(`${base}/status`)).json()) as { browserCopy: string; vaultExists: boolean }
      expect(status).toMatchObject({ browserCopy: 'Vault-Alpha', vaultExists: true })

      for (const [route, body] of [['/convert', { paths: ['x.docx'] }], ['/graphify-build', {}], ['/generate-claude-md', {}]] as const) {
        const res = await post(route, body)
        expect(res.status, route).toBe(400)
        expect(((await res.json()) as { error: string }).error, route).toContain('read in your browser')
      }

      expect(await (await fetch(`${base}/copy`, { method: 'DELETE' })).json()).toEqual({ ok: true })
      const after = (await (await fetch(`${base}/status`)).json()) as { browserCopy: string; vaultExists: boolean }
      expect(after).toMatchObject({ browserCopy: 'Vault-Alpha', vaultExists: false })
    })
    vi.doUnmock('node:os')
  })
})
