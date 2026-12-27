import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanVaultStructure, vaultStructureFingerprint } from './vaultStructure.js'

describe('scanVaultStructure', () => {
  let vault: string
  beforeAll(async () => {
    vault = await fs.mkdtemp(path.join(os.tmpdir(), 'obs-structure-'))
    await fs.mkdir(path.join(vault, '01 - Sessions', 'Arc 1', 'Deep'), { recursive: true })
    await fs.mkdir(path.join(vault, '02 - NPCs'), { recursive: true })
    await fs.mkdir(path.join(vault, 'Templates'), { recursive: true })
    for (const n of [1, 2]) {
      await fs.writeFile(
        path.join(vault, '01 - Sessions', 'Arc 1', `Session 0${n}.md`),
        `---\ntype: session\nsession: ${n}\n---\n# Session 0${n}\n## Recap\nA private recap that must not leak.\n\`\`\`\n# not a heading\n\`\`\`\n## Loot\n`,
      )
    }
    await fs.writeFile(
      path.join(vault, '01 - Sessions', 'Arc 1', 'Deep', 'Session 03.md'),
      `---\ntype: "Session"\n---\n## Recap\n`,
    )
    await fs.writeFile(
      path.join(vault, '02 - NPCs', 'PC-Alpha.md'),
      `---\ntype: npc\naliases: [Alpha]\n---\nSecret body text.\n`,
    )
    await fs.writeFile(path.join(vault, 'Index.md'), 'No frontmatter.\n')
    await fs.writeFile(path.join(vault, 'Templates', 'NPC.md'), `---\ntype: npc\n---\n`)
  })
  afterAll(async () => {
    await fs.rm(vault, { recursive: true, force: true })
  })

  it('describes the small folders of a big vault with the one they are in', async () => {
    const big = await fs.mkdtemp(path.join(os.tmpdir(), 'obs-big-'))
    try {
      for (let top = 1; top <= 10; top++) {
        for (let sub = 1; sub <= 18; sub++) {
          const dir = path.join(big, `Region ${top}`, `Place ${sub}`)
          await fs.mkdir(dir, { recursive: true })
          for (let n = 0; n < (sub <= 2 ? 3 : 1); n++) await fs.writeFile(path.join(dir, `Note ${n}.md`), '## Looks\n')
        }
      }
      const { folders, noteCount } = await scanVaultStructure(big)
      expect(folders.length).toBeLessThanOrEqual(40)
      // Every note is counted once, and the biggest folders keep a row of their own.
      expect(folders.reduce((n, f) => n + f.noteCount, 0)).toBe(noteCount)
      for (let top = 1; top <= 10; top++) expect(folders.map((f) => f.path)).toEqual(expect.arrayContaining([`Region ${top}`, `Region ${top}/Place 1`, `Region ${top}/Place 2`]))
    } finally {
      await fs.rm(big, { recursive: true, force: true })
    }
  })

  it('asks for a new map when a big vault gets a folder, not a note', async () => {
    const big = await fs.mkdtemp(path.join(os.tmpdir(), 'obs-big-'))
    const put = async (rel: string) => {
      await fs.mkdir(path.dirname(path.join(big, rel)), { recursive: true })
      await fs.writeFile(path.join(big, rel), '## Looks\n')
    }
    try {
      for (let i = 0; i < 60; i++) for (let n = 0; n <= (i < 38 ? 1 : 0); n++) await put(`World/Place ${i}/Note ${n}.md`)
      const first = await scanVaultStructure(big)
      expect(first.folders.find((f) => f.path === 'World')).toMatchObject({ joined: 21 })
      // Now this small folder has a row of its own, and another has not.
      for (let n = 1; n < 5; n++) await put(`World/Place 40/Note ${n}.md`)
      const second = await scanVaultStructure(big)
      expect(second.folders.map((f) => f.path)).not.toEqual(first.folders.map((f) => f.path))
      expect(vaultStructureFingerprint(second)).toBe(vaultStructureFingerprint(first))
      expect(vaultStructureFingerprint(second, ['Secrets'])).not.toBe(vaultStructureFingerprint(first))
      await put('World/Place 60/Note 0.md')
      expect(vaultStructureFingerprint(await scanVaultStructure(big))).not.toBe(vaultStructureFingerprint(first))
    } finally {
      await fs.rm(big, { recursive: true, force: true })
    }
  })

  it('reports folders two levels deep, with titles and common headings', async () => {
    const s = await scanVaultStructure(vault)
    expect(s.noteCount).toBe(5)
    expect(s.aliasNoteCount).toBe(1)
    expect(s.folders.map((f) => [f.path, f.noteCount])).toEqual([
      ['(root)', 1],
      ['01 - Sessions/Arc 1', 3],
      ['02 - NPCs', 1],
    ])
    const sessions = s.folders.find((f) => f.path === '01 - Sessions/Arc 1')!
    expect(sessions.sampleTitles).toContain('Session 01')
    expect(sessions.headings[0]).toBe('Recap')
    expect(sessions.headings).toContain('Loot')
    expect(sessions.headings).not.toContain('not a heading')
  })

  it('counts note types case-insensitively and frontmatter keys most common first', async () => {
    const s = await scanVaultStructure(vault)
    expect(s.noteTypes).toEqual([
      { type: 'session', count: 3 },
      { type: 'npc', count: 1 },
    ])
    expect(s.frontmatterKeys[0]).toEqual({ key: 'type', count: 4 })
  })

  it('never carries note body text', async () => {
    const json = JSON.stringify(await scanVaultStructure(vault))
    expect(json).not.toContain('private recap')
    expect(json).not.toContain('Secret body')
  })

  it('fingerprints folders and note types, not counts or titles', async () => {
    const before = vaultStructureFingerprint(await scanVaultStructure(vault))
    await fs.writeFile(path.join(vault, '02 - NPCs', 'PC-Beta.md'), `---\ntype: npc\n---\n`)
    expect(vaultStructureFingerprint(await scanVaultStructure(vault))).toBe(before)
    await fs.writeFile(path.join(vault, '02 - NPCs', 'Cult.md'), `---\ntype: faction\n---\n`)
    const withType = vaultStructureFingerprint(await scanVaultStructure(vault))
    expect(withType).not.toBe(before)
    await fs.mkdir(path.join(vault, '03 - Locations'))
    await fs.writeFile(path.join(vault, '03 - Locations', 'Tarnwick.md'), 'x')
    expect(vaultStructureFingerprint(await scanVaultStructure(vault))).not.toBe(withType)
  })
})
