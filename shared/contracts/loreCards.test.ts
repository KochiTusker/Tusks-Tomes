// Lore cards (pipeline goal G4). The done-when test from the pipeline plan:
// on a fixture vault, each chunk gets only its own characters, a relationship
// line only when both people are present, and (nameGuard.test.ts) a near-miss
// name is flagged. Placeholder names only.

import { describe, expect, it } from 'vitest'
import type { AliasIndex } from './aliasIndex'
import {
  buildLoreCards,
  cardsForChunk,
  cardsNamedIn,
  MAX_CARDS_PER_CHUNK,
  readFrontmatter,
  renderChunkCards,
  sanitizeLoreCardMap,
  type LoreNote,
} from './loreCards'

const VAULT: LoreNote[] = [
  {
    relPath: 'Characters/PC-Alpha.md',
    text: '---\ntype: pc\npronouns: she/her\nclass: Cleric\nsubclass: Life Domain\nsibling: "[[NPC-Beta]]"\naliases: [Alpha, "The Vanguard"]\n---\n# PC-Alpha\n\nThe party vanguard, sworn to the Hold. She keeps a ledger of debts.\n',
  },
  {
    relPath: 'Characters/NPC-Beta.md',
    text: '---\ntype: npc\ngender: male\n---\nA river smuggler with a bad knee.\n\nAllegiance:: [[Faction-Theta]]\n',
  },
  {
    relPath: 'Characters/NPC-Gamma.md',
    text: '---\ntype: npc\ntags: [gate, hold]\n---\n> [!info] Gatekeeper\n> Keeper of the Place-Delta gate.\nPronouns: they/them\n',
  },
  { relPath: 'Factions/Faction-Theta.md', text: '---\ntype: faction\n---\nSmugglers of the lower river.\n' },
  { relPath: 'Places/Place-Delta.md', text: 'A walled hold above a drowned crypt. Its gate is kept by NPC-Gamma.\n' },
  { relPath: 'Places/Ox.md', text: 'Too short a name to be a card.\n' },
]

const map = buildLoreCards({ notes: VAULT, index: null, cardPerNote: true })
const card = (name: string) => map.cards.find((c) => c.name === name)!

describe('buildLoreCards', () => {
  it('gives every note a card with the facts its frontmatter and fields state', () => {
    expect(map.cards.map((c) => c.name)).toEqual(['Faction-Theta', 'NPC-Beta', 'NPC-Gamma', 'PC-Alpha', 'Place-Delta'])
    expect(card('PC-Alpha')).toEqual({
      name: 'PC-Alpha',
      aliases: ['Alpha', 'The Vanguard'],
      kind: 'pc',
      pronouns: 'she/her',
      classLine: 'Cleric (Life Domain)',
      line: 'The party vanguard, sworn to the Hold.',
      source: 'Characters/PC-Alpha.md',
    })
    expect(card('NPC-Beta').pronouns).toBe('he/him')
    expect(card('NPC-Gamma')).toMatchObject({ kind: 'npc', pronouns: 'they/them', line: 'Gatekeeper' })
    expect(card('Place-Delta')).toMatchObject({ kind: 'other', line: 'A walled hold above a drowned crypt.' })
  })

  it('records only relationships the lore states between two cards, with the note that states them', () => {
    expect(map.relations).toEqual([
      { from: 'NPC-Beta', relation: 'allegiance', to: 'Faction-Theta', source: 'Characters/NPC-Beta.md' },
      { from: 'PC-Alpha', relation: 'sibling', to: 'NPC-Beta', source: 'Characters/PC-Alpha.md' },
    ])
  })

  it('reads a compendium entity by entity from the alias index, each from its own section', () => {
    const compendium: LoreNote = {
      relPath: 'Lore.md',
      text: '---\nschema: 1\nentities:\n  - name: NPC-Gamma\n    type: character\n---\n# Lore\n\n## NPC-Gamma\nGatekeeper of Place-Delta. Pronouns: they/them. Allegiance: the Hold.\n\n## Place-Delta\nA walled hold.\n',
    }
    const index = {
      byEntity: {
        'NPC-Gamma': { name: 'NPC-Gamma', type: 'character', aliases: ['Gamma the Grey'], affiliations: ['Place-Delta'], section: 'NPC-Gamma', file: 'Lore.md' },
        'Place-Delta': { name: 'Place-Delta', type: 'location', aliases: [], affiliations: [], section: 'Place-Delta', file: 'Lore.md' },
      },
    } as unknown as AliasIndex
    const m = buildLoreCards({ notes: [compendium], index, cardPerNote: false })
    expect(m.cards).toEqual([
      { name: 'NPC-Gamma', aliases: ['Gamma the Grey'], kind: 'character', pronouns: 'they/them', line: 'Gatekeeper of Place-Delta.', source: 'Lore.md' },
      { name: 'Place-Delta', aliases: [], kind: 'location', line: 'A walled hold.', source: 'Lore.md' },
    ])
    // "the Hold" is not a card, so it is not a relationship; the index's affiliation is.
    expect(m.relations).toEqual([{ from: 'NPC-Gamma', relation: 'affiliation', to: 'Place-Delta', source: 'Lore.md' }])
  })

  it('reads past a byte-order mark and a block-scalar summary, and takes relationships from prose only as links', () => {
    const m = buildLoreCards({
      notes: [
        { relPath: 'NPC-Delta.md', text: '\uFEFF---\ntype: npc\ndescription: >\n  Folded text.\n---\nA quiet archivist.\n\nNPC-Beta: we met at dawn.\nMentor:: [[NPC-Beta]]\n' },
        { relPath: 'NPC-Beta.md', text: '---\ntype: npc\n---\nA smuggler.\n' },
      ],
      index: null,
      cardPerNote: true,
    })
    expect(m.cards.find((c) => c.name === 'NPC-Delta')).toMatchObject({ kind: 'npc', line: 'A quiet archivist.' })
    expect(m.relations).toEqual([{ from: 'NPC-Delta', relation: 'mentor', to: 'NPC-Beta', source: 'NPC-Delta.md' }])
  })

  it('reads block lists and leaves nested blocks alone', () => {
    const { fields } = readFrontmatter('---\naliases:\n  - One\n  - "Two"\nentities:\n  - name: X\n    type: y\n---\nbody')
    expect(fields.get('aliases')).toEqual(['One', 'Two'])
    expect(fields.has('entities')).toBe(false)
  })
})

describe('cardsForChunk', () => {
  const chunks = [
    '[PC-Alpha (Player)] I follow the river to the smugglers. NPC-Beta waves from the boat.',
    '[DM (DM)] He limps toward the gate of Place-Delta.',
    '[DM (DM)] NPC-Gamma raises a hand. The ash settles.',
  ]
  const named = chunks.map((c) => cardsNamedIn(c, map))

  it('gives each chunk only the cards it names, then those the chunk before named', () => {
    const sel = named.map((n, i) => cardsForChunk(n, named[i - 1] ?? [], map).cards.map((c) => c.name))
    expect(sel).toEqual([
      ['PC-Alpha', 'NPC-Beta'],
      ['Place-Delta', 'PC-Alpha', 'NPC-Beta'],
      ['NPC-Gamma', 'Place-Delta'],
    ])
  })

  it('gives a relationship line only while both ends are present', () => {
    const rel = named.map((n, i) => cardsForChunk(n, named[i - 1] ?? [], map).relations.map((r) => r.relation))
    // Faction-Theta is never named, so NPC-Beta's allegiance is never sent.
    expect(rel).toEqual([['sibling'], ['sibling'], []])
  })

  it('matches a short name only as written, and an alias like the name', () => {
    const ash = buildLoreCards({ notes: [{ relPath: 'Ash.md', text: 'A ranger.' }], index: null, cardPerNote: true })
    expect(cardsNamedIn('the ash settles', ash)).toEqual([])
    expect(cardsNamedIn('Ash draws', ash).map((c) => c.name)).toEqual(['Ash'])
    expect(cardsNamedIn('the vanguard stands', map).map((c) => c.name)).toEqual(['PC-Alpha'])
    // A one-word note with no kind is often an ordinary word: only as written.
    const magic = buildLoreCards({ notes: [{ relPath: 'Magic.md', text: 'How magic works.' }], index: null, cardPerNote: true })
    expect(cardsNamedIn('she cast some magic', magic)).toEqual([])
    expect(cardsNamedIn('the rules of Magic', magic).map((c) => c.name)).toEqual(['Magic'])
  })

  it('caps a chunk at MAX_CARDS_PER_CHUNK, dropping carried cards before named ones', () => {
    const many = buildLoreCards({
      notes: Array.from({ length: MAX_CARDS_PER_CHUNK + 5 }, (_, i) => ({ relPath: `NPC-${i + 100}.md`, text: 'x' })),
      index: null,
      cardPerNote: true,
    })
    const sel = cardsForChunk(many.cards.slice(0, 30), many.cards.slice(30), many)
    expect(sel.cards).toHaveLength(MAX_CARDS_PER_CHUNK)
    expect(sel.cards.slice(0, 30)).toEqual(many.cards.slice(0, 30))
  })
})

describe('renderChunkCards', () => {
  it('writes one line per card and the relationships between them', () => {
    const text = renderChunkCards(cardsForChunk(cardsNamedIn('PC-Alpha and NPC-Beta', map), [], map))
    expect(text).toBe(
      '# LORE CARDS FOR THIS PART (who and what appears in it, from the Knowledge Base)\n' +
        'Mention a class or subclass only where the scene shows it. Use a relationship only where it matters to the moment.\n' +
        '- PC-Alpha (PC; she/her; Cleric (Life Domain)): The party vanguard, sworn to the Hold. Also called: Alpha, The Vanguard.\n' +
        '- NPC-Beta (NPC; he/him): A river smuggler with a bad knee.\n' +
        'Stated relationships:\n' +
        '- PC-Alpha, sibling: NPC-Beta',
    )
  })

  it('says so when no card matched', () => {
    expect(renderChunkCards({ cards: [], relations: [] })).toContain('(no lore cards matched this part)')
  })
})

describe('sanitizeLoreCardMap', () => {
  it('keeps a good map and drops what is malformed', () => {
    expect(sanitizeLoreCardMap(JSON.parse(JSON.stringify(map)))).toEqual(map)
    expect(sanitizeLoreCardMap({ schema: 2, cards: [], relations: [] })).toBeNull()
    expect(sanitizeLoreCardMap({ schema: 1, cards: [{ name: 1 }], relations: [null] })).toEqual({ schema: 1, cards: [], relations: [] })
  })
})
