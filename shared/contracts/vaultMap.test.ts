import { describe, expect, it } from 'vitest'
import { layoutFromMap, renderVaultMap, sanitizeVaultMap } from './vaultMap'

describe('sanitizeVaultMap', () => {
  it('rejects values with nothing usable', () => {
    expect(sanitizeVaultMap(null)).toBeNull()
    expect(sanitizeVaultMap('a string')).toBeNull()
    expect(sanitizeVaultMap({ folders: [{ path: '' }], noteKinds: [] })).toBeNull()
  })

  it('bounds, trims and drops incomplete rows', () => {
    const map = sanitizeVaultMap({
      folders: [
        { path: ' 01 - Sessions ', purpose: 'One   note per session.', consultWhen: 'x'.repeat(500) },
        { path: 'Empty' },
        ...Array.from({ length: 100 }, (_, i) => ({ path: `F${i}`, purpose: 'p', consultWhen: 'c' })),
      ],
      sessionNumbering: 'Session NN',
      sessionSummaryHeading: '## Recap',
      noteKinds: [{ kind: 'npc', consultWhen: 'A character is named.' }, { kind: 'pc' }],
      extra: 'dropped',
    })!
    expect(map.folders[0]).toEqual({ path: '01 - Sessions', purpose: 'One note per session.', consultWhen: 'x'.repeat(300) })
    expect(map.folders.some((f) => f.path === 'Empty')).toBe(false)
    expect(map.folders.length).toBe(60)
    expect(map.sessionSummaryHeading).toBe('Recap')
    expect(map.noteKinds).toEqual([{ kind: 'npc', consultWhen: 'A character is named.' }])
    expect(Object.keys(map)).toEqual(['folders', 'sessionNumbering', 'sessionSummaryHeading', 'noteKinds'])
  })
})

describe('renderVaultMap', () => {
  it('renders folders, sessions and kinds of note as plain text', () => {
    const text = renderVaultMap({
      folders: [{ path: '01 - Sessions', purpose: 'One note per session.', consultWhen: 'The table recalls earlier play.' }],
      sessionNumbering: 'Two-digit numbers.',
      sessionSummaryHeading: 'Recap',
      noteKinds: [{ kind: 'npc', consultWhen: 'Consult when a character is named.' }],
    })
    expect(text).toContain('- 01 - Sessions: One note per session. Consult when the table recalls earlier play.')
    expect(text).toContain('- Numbering: Two-digit numbers.')
    expect(text).toContain('- The "Recap" heading in a session note summarises that session.')
    expect(text).toContain('- npc: consult when a character is named.')
  })
})

describe('vault map folder roles', () => {
  const base = { sessionNumbering: '', sessionSummaryHeading: '', noteKinds: [] }

  it('keeps a known role and drops an unknown one', () => {
    const map = sanitizeVaultMap({
      ...base,
      folders: [
        { path: 'A', purpose: 'p', consultWhen: 'c', role: 'Session-Log' },
        { path: 'B', purpose: 'p', consultWhen: 'c', role: 'lore' },
        { path: 'C', purpose: 'p', consultWhen: 'c' },
      ],
    })!
    expect(map.folders.map((f) => f.role)).toEqual(['session-log', undefined, undefined])
    expect('role' in map.folders[1]).toBe(false)
  })

  it('does not describe a folder the note walk skipped', () => {
    const map = {
      ...base,
      folders: [
        { path: 'NPCs', purpose: 'People.', consultWhen: 'a person comes up.', role: 'canon' as const },
        { path: 'Templates', purpose: 'Blank forms.', consultWhen: 'never.', role: 'reference' as const },
        { path: 'Templates/NPC', purpose: 'Blank NPCs.', consultWhen: 'never.' },
        { path: 'Templates Archive', purpose: 'Old campaigns.', consultWhen: 'an old campaign comes up.' },
      ],
    }
    const text = renderVaultMap(map, ['Templates', 'graphify-out'])
    expect(text).toContain('- NPCs: People.')
    expect(text).not.toContain('- Templates:')
    expect(text).not.toContain('Templates/NPC')
    // Skipping is by whole folder name, not by prefix.
    expect(text).toContain('- Templates Archive: Old campaigns.')
    // Without a skip list the map renders as it always has.
    expect(renderVaultMap(map)).toContain('- Templates: Blank forms.')
  })

  const DEFAULTS = ['_system', 'Templates', '13 - Planning', 'graphify-out']
  const SCANNED = ['(root)', '01 - Sessions', '02 - NPCs', '02 - NPCs/Minor', 'Templates', '13 - Planning', '13 - Planning/Arc 2']

  it('turns the roles into a layout for the folders the scan saw, leaving out the root row', () => {
    const layout = layoutFromMap(
      {
        ...base,
        folders: [
          { path: '(root)', purpose: 'Loose notes.', consultWhen: 'x', role: 'canon' },
          { path: '01 - Sessions', purpose: 'p', consultWhen: 'c', role: 'session-log' },
          { path: 'Templates', purpose: 'p', consultWhen: 'c', role: 'canon' },
          { path: '02 - NPCs', purpose: 'p', consultWhen: 'c' },
        ],
      },
      '2026-12-16T10:00:00.000Z',
      SCANNED,
      DEFAULTS,
    )
    expect(layout).toEqual({
      version: 1,
      writtenBy: 'tusks-tomes',
      builtAt: '2026-12-16T10:00:00.000Z',
      // The model's own call on Templates stands; the built-in list fills in
      // only folders it gave no role.
      roles: { '01 - Sessions': 'session-log', Templates: 'canon', '13 - Planning': 'exclude', '13 - Planning/Arc 2': 'exclude' },
    })
  })

  it('never writes a key the scan did not see: mis-cased, invented or too deep', () => {
    const layout = layoutFromMap(
      {
        ...base,
        folders: [
          { path: 'templates', purpose: 'p', consultWhen: 'c', role: 'exclude' },
          { path: 'Invented', purpose: 'p', consultWhen: 'c', role: 'exclude' },
          { path: '02 - NPCs/Minor/Deep/Deeper', purpose: 'p', consultWhen: 'c', role: 'exclude' },
          { path: '02 - NPCs', purpose: 'p', consultWhen: 'c', role: 'canon' },
        ],
      },
      'now',
      SCANNED,
      DEFAULTS,
    )!
    // Templates and 13 - Planning fall back to the built-in list's exclude.
    expect(layout.roles).toEqual({ '02 - NPCs': 'canon', Templates: 'exclude', '13 - Planning': 'exclude', '13 - Planning/Arc 2': 'exclude' })
  })

  it('takes out no notes the model was not asked about, or gave another role', () => {
    const roles = (joined: string[], ...rows: Array<[string, 'canon' | 'exclude']>) =>
      layoutFromMap({ ...base, folders: rows.map(([path, role]) => ({ path, purpose: 'p', consultWhen: 'c', role })) }, 'now', ['World', 'World/Coast', 'World/Drafts', 'Templates', 'Templates/Old'], ['Templates'], joined)!.roles
    const usual = { Templates: 'exclude', 'Templates/Old': 'exclude' }
    expect(roles([], ['World', 'exclude'], ['World/Coast', 'canon'], ['World/Drafts', 'exclude'])).toEqual({ ...usual, 'World/Coast': 'canon', 'World/Drafts': 'exclude' })
    expect(roles(['World/Drafts'], ['World', 'exclude'], ['World/Coast', 'exclude'])).toEqual({ ...usual, 'World/Coast': 'exclude' })
    expect(roles([], ['World', 'exclude'], ['World/Coast', 'exclude'])).toEqual({ ...usual, World: 'exclude', 'World/Coast': 'exclude' })
    // A folder on the built-in list stays out either way.
    expect(roles(['Templates/Old'], ['Templates', 'exclude'])).toEqual(usual)
  })

  it('gives no layout for a map with no roles, as maps written before roles had', () => {
    expect(layoutFromMap({ ...base, folders: [{ path: 'Templates', purpose: 'p', consultWhen: 'c' }] }, 'now', SCANNED, DEFAULTS)).toBeNull()
  })
})
