import { describe, expect, it, beforeAll, afterAll } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assembleIndex, type EntityRecord } from '../../../../shared/contracts/aliasIndex.js'
import { buildLoreCards, cardsNamedIn, renderChunkCards, cardsForChunk } from '../../../../shared/contracts/loreCards.js'
import { aliasIndexToSafeReplacements, annotateChunk } from '../../../../shared/engine/lore/aliasMatch.js'
import { nameGuardQuestions } from '../../../../shared/engine/lore/nameGuard.js'
import { nicknamesIn, frontmatterNicknames } from './nicknames.js'
import { buildAliasIndex, readAliasIndex, writeAliasIndex, ALIAS_INDEX_FILENAME } from './aliasIndex.js'
import { buildObsidianAliasIndex } from './obsidian/vaultAdapter.js'
import { buildObsidianKbConcat } from './obsidian/vaultKb.js'

const fromNote = (raw: string, title = 'Aldric Vane') => {
  const fm = raw.match(/^---\n([\s\S]*?)\n---\n/)
  return [...frontmatterNicknames(fm?.[1] ?? ''), ...nicknamesIn(title, fm ? raw.slice(fm[0].length) : raw)]
}

describe('nicknames written in a note', () => {
  it.each([
    ['aka field', '---\naka: Mudlark, Old Holt\n---\nx', ['Mudlark', 'Old Holt']],
    ['a list field', '---\nnicknames:\n  - Quickthorn\n---\nx', ['Quickthorn']],
    ['spaced key', '---\nalso known as: Ninefingers\n---\nx', ['Ninefingers']],
    ['an AKA line', 'He is tall.\n\nAKA: Ashmouth\n', ['Ashmouth']],
    ['a bold line', '**Nicknames:** Lanternjaw; "Mossy"', ['Lanternjaw', 'Mossy']],
    ['a table row', '| Field | Value |\n|---|---|\n| Aka | Blackkettle |', ['Blackkettle']],
    ['beside the name', 'At the docks, Aldric Vane (aka Hollowman) is feared.', ['Hollowman']],
  ])('reads %s', (_label, raw, want) => {
    expect(fromNote(raw)).toEqual(want)
  })

  it.each([
    ["somebody else's", 'He works for Marshal Orla (aka the Hawk).'],
    ['a sentence with the words', 'The sword is also known as trouble by some.'],
    ['an empty template', '---\nnickname: null\naka: # add nicknames\n---\n'],
    ['another section', '## Enemies\n**Orla**\nAKA: The Hawk'],
    ['a description', 'Aldric Vane, also known as the man who ran away, is here.'],
    ['their widow', 'The widow of Aldric Vane (aka Mother Vane) runs it.'],
  ])('takes none from %s', (_label, raw) => {
    expect(fromNote(raw)).toEqual([])
  })
})

/** A character whose nickname is an ordinary word, and another whose name
 *  sounds like the first's nickname. */
const record = (name: string, extra: Partial<EntityRecord> = {}): EntityRecord => ({
  name, type: 'character', aliases: [], affiliations: [], section: name, file: `${name}.md`, ...extra,
})

describe('a nickname is recognised, never used to rewrite speech', () => {
  const index = assembleIndex(
    [record('Aldric Vane', { aliases: ['Holt'], nicknames: ['Grace', 'Morvin Vane'] }), record('Morvan Vayne')],
    { withFrontmatter: [], withoutFrontmatter: [] },
  )
  const cards = buildLoreCards({ notes: [], index, cardPerNote: false })

  it('adds no replacement rule: only aliases rewrite', () => {
    expect(aliasIndexToSafeReplacements(index)).toEqual([{ from: 'Holt', to: 'Aldric Vane' }])
  })

  it('puts no sound-alike hint against a nickname said on purpose', () => {
    const said = 'Then Morvin Vane laughed.'
    expect(annotateChunk(said, index).annotated).toBe(said)
    const without = assembleIndex([record('Morvan Vayne')], { withFrontmatter: [], withoutFrontmatter: [] })
    expect(annotateChunk(said, without).annotated).toContain('[≈Morvan Vayne?')
  })

  it("leaves a nickname's possessive alone too", () => {
    for (const said of ["We took Morvin Vane's boat.", 'We took Morvin Vane’s boat.']) {
      expect(annotateChunk(said, index).annotated).toBe(said)
      expect(nameGuardQuestions(said, cards)).toEqual([])
    }
  })

  it('asks the DM nothing about a nickname', () => {
    expect(nameGuardQuestions('We met Morvin Vane at dawn.', cards)).toEqual([])
  })

  it('finds the character by the nickname as written, not by the ordinary word', () => {
    expect(cardsNamedIn('Grace rolls for the door.', cards).map((c) => c.name)).toEqual(['Aldric Vane'])
    expect(cardsNamedIn('He bows with grace.', cards)).toEqual([])
    const sent = renderChunkCards(cardsForChunk(cardsNamedIn('Grace waves.', cards), [], cards))
    expect(sent).toContain('Also called: Holt, Grace, Morvin Vane.')
  })

  it('drops a nickname that too many answer to', () => {
    const many = assembleIndex(
      ['A', 'B', 'C', 'D'].map((n) => record(`PC-${n}`, { nicknames: ['Boss'] })),
      { withFrontmatter: [], withoutFrontmatter: [] },
    )
    expect(Object.values(many.byEntity).some((e) => e.nicknames)).toBe(false)
  })
})

describe('nicknames in each kind of lore folder', () => {
  let vault: string
  beforeAll(async () => {
    vault = await fs.mkdtemp(path.join(os.tmpdir(), 'nick-vault-'))
    await fs.writeFile(path.join(vault, 'Berrin Holt.md'), '---\ntype: npc\naliases: [Berry]\naka: Mudlark\n---\nKeeps the ferry.\n')
    await fs.writeFile(path.join(vault, 'Sella Dunn.md'), 'AKA: Pennywhistle\n')
  })
  afterAll(async () => {
    await fs.rm(vault, { recursive: true, force: true })
  })

  it('reads a vault of notes, keeping aliases as they were', async () => {
    const { index } = await buildObsidianAliasIndex(vault)
    expect(index.byEntity['Berrin Holt']).toMatchObject({ aliases: ['Berry'], nicknames: ['Mudlark'] })
    expect(index.byEntity['Sella Dunn']).toMatchObject({ nicknames: ['Pennywhistle'], nicknameOnly: true })
  })

  it('adds a second note of the same name to the first, whichever is read first', async () => {
    const twice = await fs.mkdtemp(path.join(os.tmpdir(), 'nick-twice-'))
    try {
      for (const [name, a, b] of [['Berrin Holt', 'A', 'B'], ['Sella Dunn', 'B', 'A']]) {
        await fs.mkdir(path.join(twice, a), { recursive: true })
        await fs.mkdir(path.join(twice, b), { recursive: true })
        await fs.writeFile(path.join(twice, a, `${name}.md`), '---\ntype: npc\naliases: [Berry]\n---\nKeeps the ferry.\n')
        await fs.writeFile(path.join(twice, b, `${name}.md`), 'AKA: Mudlark\n')
      }
      const { index } = await buildObsidianAliasIndex(twice)
      for (const name of ['Berrin Holt', 'Sella Dunn']) {
        expect(index.byEntity[name]).toMatchObject({ type: 'character', aliases: ['Berry'], nicknames: ['Mudlark'] })
        expect(index.byEntity[name].nicknameOnly).toBeUndefined()
      }
    } finally {
      await fs.rm(twice, { recursive: true, force: true })
    }
  })

  it('tells the AI a nickname written only in the fields', async () => {
    const { text } = await buildObsidianKbConcat(vault)
    expect(text).toContain('### Berrin Holt\nAlso known as: Mudlark\n\nKeeps the ferry.')
  })

  it("reads them from a vault's entity index", async () => {
    await fs.mkdir(path.join(vault, '_system'), { recursive: true })
    await fs.writeFile(
      path.join(vault, '_system', 'entity-index.json'),
      JSON.stringify([
        { name: 'Berrin Holt', aliases: ['Berry'], type: 'npc', path: 'Berrin Holt.md' },
        { name: 'Elsewhere', path: '../outside.md' },
      ]),
    )
    const { index } = await buildObsidianAliasIndex(path.join(vault))
    expect(index.byEntity['Berrin Holt'].nicknames).toEqual(['Mudlark'])
    expect(index.byEntity['Elsewhere'].nicknames).toBeUndefined()
  })

  it('gives each entity sharing one note only its own section', async () => {
    await fs.writeFile(path.join(vault, 'Party.md'), '---\naka: The Lanterns\n---\n# Party\n## PC-Alpha\nx\n## PC-Beta\nAKA: Pennywhistle\n')
    await fs.writeFile(
      path.join(vault, '_system', 'entity-index.json'),
      JSON.stringify([{ name: 'PC-Alpha', path: 'Party.md' }, { name: 'PC-Beta', path: 'Party.md' }]),
    )
    const { index } = await buildObsidianAliasIndex(vault, [])
    expect(index.byEntity['PC-Alpha'].nicknames).toBeUndefined()
    expect(index.byEntity['PC-Beta'].nicknames).toEqual(['Pennywhistle'])
  })

  it('builds again an index saved before nicknames were read', async () => {
    const index = buildAliasIndex([])
    await fs.writeFile(path.join(vault, ALIAS_INDEX_FILENAME), JSON.stringify(index))
    expect(await readAliasIndex(vault)).toBeNull()
    await writeAliasIndex(vault, index)
    expect(await readAliasIndex(vault)).toEqual(index)
  })

  it('reads a list of nicknames inside an entity, and the entities after it', () => {
    const index = buildAliasIndex([
      { relPath: 'C.md', content: '---\nentities:\n  - name: PC-Alpha\n    nickname:\n      - Mudlark\n      - Old Holt\n    type: character\n  - name: PC-Beta\n---\nx\n' },
    ])
    expect(index.byEntity['PC-Alpha']).toMatchObject({ type: 'character', nicknames: ['Mudlark', 'Old Holt'] })
    expect(index.byEntity['PC-Beta']).toBeDefined()
  })

  it("reads them from a Tusk's Lore file", () => {
    const index = buildAliasIndex([
      { relPath: 'Characters.md', content: '---\nschema: 1\nentities:\n  - name: Berrin Holt\n    aka: Mudlark\n  - name: Sella Dunn\n---\n# Berrin Holt\nKeeps the ferry.\n# Sella Dunn\nNickname: Pennywhistle\n' },
    ])
    expect(index.byEntity['Berrin Holt'].nicknames).toEqual(['Mudlark'])
    expect(index.byEntity['Sella Dunn'].nicknames).toEqual(['Pennywhistle'])
  })
})
