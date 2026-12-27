import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveWikilinks, buildObsidianKbConcat, listObsidianDocuments } from './vaultKb.js'

describe('resolveWikilinks', () => {
  it('renders aliased and bare wikilinks to plaintext', () => {
    expect(resolveWikilinks('met [[Meera Tarn|Merr]] today')).toBe('met Merr today')
    expect(resolveWikilinks('the [[Brindlemoor Accord]] moved')).toBe('the Brindlemoor Accord moved')
    // path-style target keeps the leaf
    expect(resolveWikilinks('see [[04 - Locations/Tarnwick Hollow]]')).toBe(
      'see Tarnwick Hollow',
    )
  })
  it('strips Obsidian callout markers', () => {
    expect(resolveWikilinks('> [!incomplete] needs work')).toBe('> needs work')
  })
})

describe('KB assembly against a synthetic vault', () => {
  let vault: string
  beforeAll(async () => {
    vault = await fs.mkdtemp(path.join(os.tmpdir(), 'obs-kb-'))
    await fs.mkdir(path.join(vault, '02 - NPCs'), { recursive: true })
    await fs.mkdir(path.join(vault, 'Templates'), { recursive: true })
    await fs.writeFile(
      path.join(vault, '02 - NPCs', 'Quillfeather.md'),
      `---\ntype: npc\naffiliations:\n  - "[[The Tin Lantern Company]]"\n---\nKnown as [[Quillfeather|Ashpenny]], a grim figure.`,
    )
    // Excluded folder — must not appear in KB.
    await fs.writeFile(path.join(vault, 'Templates', 'NPC.md'), `---\ntype: npc\n---\n{{template}}`)
    // Excluded dev file — a non-empty CLAUDE.md at the vault root must NOT be
    // listed or concatenated (it would otherwise surface as a 'CLAUDE' doc).
    await fs.writeFile(
      path.join(vault, 'CLAUDE.md'),
      `# Vault navigation guide\n\nFolders, entity types, frontmatter conventions.`,
    )
  })
  afterAll(async () => {
    await fs.rm(vault, { recursive: true, force: true })
  })

  it('lists notes (excluding Templates/ + CLAUDE.md) with wikilinks resolved', async () => {
    const docs = await listObsidianDocuments(vault)
    expect(docs.map((d) => d.name)).toEqual(['Quillfeather'])
    expect(docs[0].text).toContain('Known as Ashpenny')
  })

  it('excludes CLAUDE.md from the KB concat', async () => {
    const { text } = await buildObsidianKbConcat(vault)
    expect(text).not.toContain('Vault navigation guide')
    expect(text).not.toContain('### CLAUDE')
  })
})
