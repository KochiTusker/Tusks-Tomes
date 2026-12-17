import { describe, expect, it } from 'vitest'
import {
  cleanVaultRelPath,
  excludedFolders,
  roleForFolder,
  roleForNote,
  sanitizeVaultLayout,
  VAULT_LAYOUT_FILENAME,
} from './vaultLayout.js'

describe('the vault layout file contract', () => {
  it('is a dot file, so neither app takes it for lore', () => {
    expect(VAULT_LAYOUT_FILENAME).toBe('.tusks-vault-layout.json')
  })

  it('keeps a version 1 layout and drops each bad entry on its own', () => {
    const layout = sanitizeVaultLayout({
      version: 1,
      writtenBy: 'tusks-tomes',
      builtAt: '2026-12-16T10:00:00.000Z',
      roles: {
        'Lore/NPCs': 'canon',
        'Sessions\\': 'session-log',
        Templates: 'exclude',
        Rules: 'nonsense',
        '../outside': 'canon',
        '/abs': 'exclude',
        'C:/Users': 'canon',
        [`${'x'.repeat(161)}`]: 'canon',
        '': 'canon',
      },
      coreNotes: ['Lore/World.md', 42, '../x.md'],
    })
    expect(layout).toEqual({
      version: 1,
      writtenBy: 'tusks-tomes',
      builtAt: '2026-12-16T10:00:00.000Z',
      roles: { 'Lore/NPCs': 'canon', Sessions: 'session-log', Templates: 'exclude' },
      coreNotes: ['Lore/World.md'],
    })
  })

  it('treats anything but a version 1 layout object as no file', () => {
    for (const raw of [null, 'x', [], { version: 2, roles: {} }, { version: 1 }, { version: 1, roles: [] }]) {
      expect(sanitizeVaultLayout(raw)).toBeNull()
    }
  })

  it('keeps at most 200 roles and 50 core notes', () => {
    const roles = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`F${i}`, 'canon']))
    const coreNotes = Array.from({ length: 60 }, (_, i) => `n${i}.md`)
    const layout = sanitizeVaultLayout({ version: 1, roles, coreNotes })!
    expect(Object.keys(layout.roles)).toHaveLength(200)
    expect(layout.coreNotes).toHaveLength(50)
  })

  it('cleans paths into vault-relative POSIX form', () => {
    expect(cleanVaultRelPath(' Lore\\NPCs/ ')).toBe('Lore/NPCs')
    expect(cleanVaultRelPath('a//b')).toBeNull()
    expect(cleanVaultRelPath('a/./b')).toBeNull()
  })

  it('gives a folder the role of the longest key that covers it, segment by segment', () => {
    const roles = { Lore: 'canon', 'Lore/Retired': 'exclude', Sessions: 'session-log' } as const
    expect(roleForFolder(roles, 'Lore')).toBe('canon')
    expect(roleForFolder(roles, 'Lore/NPCs/Minor')).toBe('canon')
    expect(roleForFolder(roles, 'Lore/Retired/Old')).toBe('exclude')
    expect(roleForFolder(roles, 'Lore Archive')).toBeUndefined()
    expect(roleForFolder(roles, 'Other')).toBeUndefined()
    expect(roleForFolder(undefined, 'Lore')).toBeUndefined()
  })

  it('takes a note role from its folder; root notes have none', () => {
    const roles = { Sessions: 'session-log', 'Sessions/2026': 'reference' } as const
    expect(roleForNote(roles, 'Sessions/Session 01.md')).toBe('session-log')
    expect(roleForNote(roles, 'Sessions\\2026\\Session 30.md')).toBe('reference')
    expect(roleForNote(roles, 'Sessions.md')).toBeUndefined()
  })

  it('lists the folders a layout excludes', () => {
    const layout = sanitizeVaultLayout({ version: 1, roles: { B: 'exclude', A: 'exclude', C: 'canon' } })!
    expect(excludedFolders(layout)).toEqual(['A', 'B'])
  })
})
