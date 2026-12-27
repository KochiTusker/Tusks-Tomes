import { describe, expect, it } from 'vitest'
import {
  buildAliasIndex,
  parseFrontmatter,
  parseInlineList,
} from './aliasIndex.js'

describe('parseInlineList', () => {
  it('returns [] for empty / non-bracketed input', () => {
    expect(parseInlineList('')).toEqual([])
    expect(parseInlineList('  ')).toEqual([])
    expect(parseInlineList('Osagie')).toEqual([])
  })

  it('parses bare bracketed list', () => {
    expect(parseInlineList('[Osagie, Ragnhild, Meera]')).toEqual([
      'Osagie',
      'Ragnhild',
      'Meera',
    ])
  })

  it('strips double quotes from quoted items', () => {
    expect(parseInlineList('["Basalt Warden", Osagie]')).toEqual([
      'Basalt Warden',
      'Osagie',
    ])
  })

  it('respects commas inside quoted items', () => {
    expect(parseInlineList('["hello, world", goodbye]')).toEqual([
      'hello, world',
      'goodbye',
    ])
  })

  it('handles single-item lists', () => {
    expect(parseInlineList('[only]')).toEqual(['only'])
  })
})

describe('parseFrontmatter', () => {
  it('returns null when the file has no fence', () => {
    expect(parseFrontmatter('# Just a heading\n\nNo frontmatter here.')).toBeNull()
  })

  it('returns empty entities when fence is present but block is empty', () => {
    const fm = parseFrontmatter('---\nschema: 1\n---\n# Body\n')
    expect(fm).not.toBeNull()
    expect(fm?.entities).toEqual([])
    expect(fm?.schema).toBe(1)
  })

  it('parses the canonical Characters.md shape with two entities', () => {
    const raw = `---
schema: 1
docType: characters
entities:
  - name: Brontar Flintmantle
    type: character
    aliases: [Brontar Slatebrow, The Basalt Warden]
    affiliations: [Copper Bastion, Cobalt Reach, Slatebrow]
    section: "Brontar Flintmantle"
  - name: Pindlewick Copperspoon
    type: character
    aliases: [The Clockmender]
    affiliations: [The Quiet Archive, Flintmarrow, The Turning Cog]
    section: "Pindlewick Copperspoon"
---
# Brontar Flintmantle

Basic Information:
`
    const fm = parseFrontmatter(raw)
    expect(fm).not.toBeNull()
    expect(fm?.docType).toBe('characters')
    expect(fm?.entities).toHaveLength(2)
    expect(fm?.entities[0]).toEqual({
      name: 'Brontar Flintmantle',
      type: 'character',
      aliases: ['Brontar Slatebrow', 'The Basalt Warden'],
      affiliations: ['Copper Bastion', 'Cobalt Reach', 'Slatebrow'],
      section: 'Brontar Flintmantle',
    })
    expect(fm?.entities[1].name).toBe('Pindlewick Copperspoon')
    expect(fm?.entities[1].aliases).toEqual(['The Clockmender'])
  })

  it('tolerates carriage returns (CRLF line endings)', () => {
    const raw =
      '---\r\nschema: 1\r\ndocType: factions\r\nentities:\r\n  - name: Ash & Ledger\r\n    type: faction\r\n    aliases: []\r\n---\r\n# body'
    const fm = parseFrontmatter(raw)
    expect(fm?.entities).toHaveLength(1)
    expect(fm?.entities[0].name).toBe('Ash & Ledger')
  })

  it('ignores unknown top-level keys (forward compat)', () => {
    const raw = `---
schema: 1
mysteryKey: foo
docType: characters
entities:
  - name: X
    type: character
---
`
    const fm = parseFrontmatter(raw)
    expect(fm?.docType).toBe('characters')
    expect(fm?.entities).toHaveLength(1)
  })
})

describe('buildAliasIndex', () => {
  it('returns empty buckets when nothing has frontmatter', () => {
    const idx = buildAliasIndex([{ relPath: 'plain.md', content: '# plain' }])
    expect(idx.filesWithoutFrontmatter).toEqual(['plain.md'])
    expect(idx.filesWithFrontmatter).toEqual([])
    expect(Object.keys(idx.byEntity)).toHaveLength(0)
  })

  it('builds alias map (lowercased key → canonical name)', () => {
    const raw = `---
schema: 1
docType: characters
entities:
  - name: Brontar Flintmantle
    type: character
    aliases: [Brontar Slatebrow, The Basalt Warden]
---
# body`
    const idx = buildAliasIndex([{ relPath: 'Characters.md', content: raw }])
    expect(idx.aliases['brontar flintmantle']).toBe('Brontar Flintmantle')
    expect(idx.aliases['brontar slatebrow']).toBe('Brontar Flintmantle')
    expect(idx.aliases['the basalt warden']).toBe('Brontar Flintmantle')
    expect(idx.byType.character).toEqual(['Brontar Flintmantle'])
    expect(idx.byEntity['Brontar Flintmantle'].file).toBe('Characters.md')
  })

  it('coerces unknown entity types to "other" without throwing', () => {
    const raw = `---
schema: 1
docType: misc
entities:
  - name: The Whatever
    type: weirdtype
---
# body`
    const idx = buildAliasIndex([{ relPath: 'Misc.md', content: raw }])
    expect(idx.byType.other).toEqual(['The Whatever'])
    expect(idx.byEntity['The Whatever'].type).toBe('other')
  })

  it('separates "with-frontmatter" vs "without-frontmatter" file lists', () => {
    const withFm = `---
schema: 1
docType: characters
entities:
  - name: X
    type: character
---
# body`
    const idx = buildAliasIndex([
      { relPath: 'a.md', content: withFm },
      { relPath: 'b.md', content: '# Just a heading\n\nPlain body.' },
    ])
    expect(idx.filesWithFrontmatter).toEqual(['a.md'])
    expect(idx.filesWithoutFrontmatter).toEqual(['b.md'])
  })

  it('schemaVersion + builtAt are populated', () => {
    const idx = buildAliasIndex([])
    expect(idx.schema).toBe(1)
    expect(typeof idx.builtAt).toBe('string')
    expect(new Date(idx.builtAt).toString()).not.toBe('Invalid Date')
  })
})
