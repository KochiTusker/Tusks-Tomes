// The lore card map for the active source (pipeline goal G4): an Obsidian
// vault reads every note's frontmatter (the documents route strips it), a
// plain folder reads only its alias index's entities, and the vault is left
// exactly as it was. Placeholder names only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const source = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('./source/inputFolder.js', () => ({ resolveInputSource: async () => source.current }))
vi.mock('./aliasIndexManager.js', () => ({ getCachedAliasIndex: () => null, getCurrentLoreRoot: () => null }))

let WORK: string

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(os.tmpdir(), 'lore-cards-'))
})

afterEach(async () => {
  source.current = null
  await fs.rm(WORK, { recursive: true, force: true })
})

async function write(rel: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(WORK, rel)), { recursive: true })
  await fs.writeFile(path.join(WORK, rel), text)
}

async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const name of await fs.readdir(WORK, { recursive: true })) {
    const abs = path.join(WORK, String(name))
    if ((await fs.stat(abs)).isFile()) out[String(name)] = await fs.readFile(abs, 'utf8')
  }
  return out
}

describe('activeLoreCards', () => {
  it('builds a card per vault note from its frontmatter, skips excluded folders, writes nothing', async () => {
    await write('.obsidian/app.json', '{}')
    await write('People/PC-Alpha.md', '---\ntype: pc\npronouns: she/her\nsibling: "[[NPC-Beta]]"\n---\nThe party vanguard.\n')
    await write('People/NPC-Beta.md', '---\ntype: npc\n---\nA smuggler.\n')
    await write('Templates/NPC-Template.md', '---\ntype: npc\n---\nTemplate.\n')
    source.current = { kind: 'obsidian-vault', path: WORK, layout: null, excludeDirs: ['Templates'] }
    const before = await snapshot()

    const { activeLoreCards } = await import('./loreCards.js')
    const map = await activeLoreCards()

    expect(map?.cards.map((c) => [c.name, c.kind, c.pronouns ?? null])).toEqual([
      ['NPC-Beta', 'npc', null],
      ['PC-Alpha', 'pc', 'she/her'],
    ])
    expect(map?.relations).toEqual([{ from: 'PC-Alpha', relation: 'sibling', to: 'NPC-Beta', source: 'People/PC-Alpha.md' }])
    expect(await snapshot()).toEqual(before)
  })

  it('takes only the alias index entities from a plain folder', async () => {
    await write('Lore.md', '---\nschema: 1\ndocType: lore\nentities:\n  - name: NPC-Gamma\n    type: character\n    aliases: [Gamma the Grey]\n---\n# NPC-Gamma\nGatekeeper. Pronouns: they/them.\n\n# Stray Heading\nNot an entity.\n')
    source.current = { kind: 'folder', path: WORK, layout: null, excludeDirs: [] }
    const { activeLoreCards } = await import('./loreCards.js')
    const map = await activeLoreCards()
    expect(map?.cards).toEqual([
      { name: 'NPC-Gamma', aliases: ['Gamma the Grey'], kind: 'character', pronouns: 'they/them', line: 'Gatekeeper.', source: 'Lore.md' },
    ])
  })

  it('is null without lore', async () => {
    const { activeLoreCards } = await import('./loreCards.js')
    expect(await activeLoreCards()).toBeNull()
  })
})
