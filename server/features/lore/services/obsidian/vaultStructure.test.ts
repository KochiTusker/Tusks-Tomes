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
    await fs.writeFile(path.join(vault, '03 - Locations', 'Caminus.md'), 'x')
    expect(vaultStructureFingerprint(await scanVaultStructure(vault))).not.toBe(withType)
  })
})
