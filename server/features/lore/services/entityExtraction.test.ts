import { describe, expect, it } from 'vitest'
import {
  autoApplyFrontmatter,
  extractEntities,
  inferDocType,
  renderFrontmatter,
} from './entityExtraction.js'

describe('inferDocType', () => {
  it('matches Characters.md → characters/character', () => {
    expect(inferDocType('Characters.md')).toEqual({ docType: 'characters', entityType: 'character' })
  })
  it('matches Countries-Rimecrown.md → countries/country', () => {
    expect(inferDocType('Countries-Rimecrown.md')).toEqual({ docType: 'countries', entityType: 'country' })
  })
  it('falls back to other/other for unrecognised names', () => {
    expect(inferDocType('Random Notes.md')).toEqual({ docType: 'other', entityType: 'other' })
  })
})

describe('extractEntities', () => {
  it('extracts H1 entities + lifts Character Alias lines', () => {
    const md = `# Characters Overview

This is an intro.

# Brontar Flintmantle

- Character Name: Brontar Flintmantle
- Character Alias: Brontar Slatebrow, The Basalt Warden
- Race: Dwarf

Background prose here.

# Pindlewick Copperspoon

- Character Name: Pindlewick Copperspoon
- Character Alias: The Clockmender
- Race: Gnome
`
    const result = extractEntities(md, 'Characters.md')
    expect(result.docType).toBe('characters')
    expect(result.entities).toHaveLength(2)
    expect(result.entities[0].name).toBe('Brontar Flintmantle')
    expect(result.entities[0].aliases).toEqual(['Brontar Slatebrow', 'The Basalt Warden'])
    expect(result.entities[1].name).toBe('Pindlewick Copperspoon')
    expect(result.entities[1].aliases).toEqual(['The Clockmender'])
  })

  it('filters SESSION-marker H1s out', () => {
    const md = `# Session Logs

Intro.

# SESSION 23

Session 23 content here.

# SESSION 22

Session 22 content here.
`
    const result = extractEntities(md, 'The Lantern Road - Session Logs.md')
    expect(result.entities).toEqual([])
  })

  it('filters Overview / file-title H1s out', () => {
    const md = `# Pantheon Overview

Intro.

# Lumenna

A goddess.

# Grondak

Another goddess.
`
    const result = extractEntities(md, 'Deities.md')
    const names = result.entities.map((e) => e.name)
    expect(names).toEqual(['Lumenna', 'Grondak'])
  })

  it('promotes paragraph-style headings when the file has no # markers', () => {
    const md = `Rimecrown Overview

Rimecrown is a chain of islands joined by rope bridges, where every harbour keeps its own calendar and nobody agrees on the date.

The Alderwhistle

The Alderwhistle are tidal flats that vanish twice a day, crossed only by the bell-ringers who sell safe passage to travellers.

Harrow Spire

Harrow Spire is a lighthouse town built inside a hollow cliff, famous for its glass gardens and its very poor soup.
`
    const result = extractEntities(md, 'Countries-Rimecrown.md')
    expect(result.promotedHeadings).toBe(true)
    const names = result.entities.map((e) => e.name)
    expect(names).toContain('The Alderwhistle')
    expect(names).toContain('Harrow Spire')
  })

  it('promotes when followed by Capital: structural-key line', () => {
    const md = `Fernhollow Reach

Capital: None

Location: East of Rimecrown
`
    const result = extractEntities(md, 'Countries-Ostermoor.md')
    expect(result.entities.some((e) => e.name === 'Fernhollow Reach')).toBe(true)
  })

  it('parses bold-style **Alias**: format (Patrons.md style)', () => {
    const md = `# Patrons Overview

Intro.

# Umbrelith

**Alias**: Keeper of the Ninth Candle

**Symbol**: A quill

Mythology prose follows.
`
    const result = extractEntities(md, 'Patrons.md')
    expect(result.entities[0].name).toBe('Umbrelith')
    expect(result.entities[0].aliases).toEqual(['Keeper of the Ninth Candle'])
  })
})

describe('renderFrontmatter', () => {
  it('emits valid YAML frontmatter block', () => {
    const yaml = renderFrontmatter({
      docType: 'characters',
      entities: [
        {
          name: 'Brontar Flintmantle',
          type: 'character',
          aliases: ['Brontar Slatebrow', 'The Basalt Warden'],
          affiliations: [],
          section: 'Brontar Flintmantle',
        },
      ],
      promotedHeadings: false,
    })
    expect(yaml).toMatch(/^---\nschema: 1\n/)
    expect(yaml).toContain('docType: characters')
    expect(yaml).toContain('  - name: Brontar Flintmantle')
    expect(yaml).toContain('    type: character')
    expect(yaml).toContain('    aliases: [Brontar Slatebrow, The Basalt Warden]')
    expect(yaml).toContain('    section: "Brontar Flintmantle"')
    expect(yaml).toMatch(/---\n$/)
  })

  it('emits entities: [] for empty result', () => {
    const yaml = renderFrontmatter({
      docType: 'other',
      entities: [],
      promotedHeadings: false,
    })
    expect(yaml).toContain('entities: []')
  })
})

describe('autoApplyFrontmatter', () => {
  it('prepends YAML and returns entity count', () => {
    const md = `# Characters Overview

Intro.

# Brontar Flintmantle

- Character Alias: Basalt Warden

Prose.
`
    const out = autoApplyFrontmatter(md, 'Characters.md')
    expect(out.skipped).toBe(false)
    expect(out.result.entities).toHaveLength(1)
    expect(out.markdown.startsWith('---')).toBe(true)
    expect(out.markdown).toContain('# Brontar Flintmantle')
  })

  it('is a no-op when the file already has frontmatter (idempotent)', () => {
    const md = `---
schema: 1
docType: characters
entities:
  - name: X
    type: character
    aliases: []
    affiliations: []
    section: "X"
---
# X

Prose.
`
    const out = autoApplyFrontmatter(md, 'Characters.md')
    expect(out.skipped).toBe(true)
    expect(out.markdown).toBe(md)
  })

  it('returns markdown unchanged when no entities are extracted', () => {
    const md = `Just a paragraph of prose with no clear headings.`
    const out = autoApplyFrontmatter(md, 'Notes.md')
    expect(out.skipped).toBe(false)
    expect(out.result.entities).toEqual([])
    expect(out.markdown).toBe(md)
  })
})
