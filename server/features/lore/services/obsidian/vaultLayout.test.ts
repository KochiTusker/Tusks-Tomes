import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildObsidianAliasIndex,
  VAULT_EXCLUDE_DIRS,
  vaultExcludeDirs,
  walkVaultNotes,
} from './vaultAdapter.js'
import { listObsidianDocuments } from './vaultKb.js'
import { sanitizeVaultLayout, type VaultLayout } from '../../../../../shared/contracts/vaultLayout.js'

// The vault layout file replaces the built-in folder list only where it says
// something different. A layout that says what the built-in list says must
// read the vault note for note the same, so moving to the file changes
// nothing for a vault laid out the way the list assumes.

let VAULT: string

async function note(rel: string, body: string): Promise<void> {
  const abs = path.join(VAULT, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, body)
}

beforeAll(async () => {
  VAULT = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-layout-'))
  await note('02 - NPCs/PC-Alpha.md', '---\ntype: npc\naliases: [Alpha]\n---\nA ranger.\n')
  await note('02 - NPCs/Minor/NPC-Beta.md', '---\ntype: npc\n---\nA baker.\n')
  await note('01 - Sessions/Session 01.md', '---\ntype: session\n---\n## Recap\nThey met.\n')
  await note('Root Note.md', '---\ntype: location\n---\nA town.\n')
  await note('CLAUDE.md', 'Guide.\n')
  // Everything the built-in list keeps out.
  await note('_system/Index.md', '---\ntype: npc\n---\nMeta.\n')
  await note('Templates/NPC Template.md', '---\ntype: npc\n---\nBlank.\n')
  await note('_MOCs/People.md', '---\ntype: npc\n---\nLinks.\n')
  await note('13 - Planning/Next Arc.md', '---\ntype: npc\n---\nSpoilers.\n')
  await note('14 - Ideas/Maybe.md', '---\ntype: npc\n---\nIdeas.\n')
  await note('.obsidian/workspace.md', 'App state.\n')
  await note('.trash/Old.md', '---\ntype: npc\n---\nDeleted.\n')
  await note('graphify-out/GRAPH_REPORT.md', 'Tooling output.\n')
})

afterAll(async () => {
  await fs.rm(VAULT, { recursive: true, force: true })
})

async function walked(excludeDirs: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for await (const { relPath } of walkVaultNotes(VAULT, excludeDirs)) out.push(relPath)
  return out.sort()
}

/** The layout a map pass would write for this vault if the model agreed with
 *  the built-in list: its five layout folders excluded, the rest canon. */
const TODAYS_LAYOUT: VaultLayout = sanitizeVaultLayout({
  version: 1,
  writtenBy: 'tusks-tomes',
  builtAt: '2026-12-16T10:00:00.000Z',
  roles: {
    '01 - Sessions': 'canon',
    '02 - NPCs': 'canon',
    _system: 'exclude',
    Templates: 'exclude',
    _MOCs: 'exclude',
    '13 - Planning': 'exclude',
    '14 - Ideas': 'exclude',
  },
})!

describe('a layout matching the built-in folder list', () => {
  it('walks exactly the notes the built-in list walks', async () => {
    const before = await walked(VAULT_EXCLUDE_DIRS)
    expect(before).toEqual([
      '01 - Sessions/Session 01.md',
      '02 - NPCs/Minor/NPC-Beta.md',
      '02 - NPCs/PC-Alpha.md',
      'Root Note.md',
    ])
    expect(await walked(vaultExcludeDirs(TODAYS_LAYOUT))).toEqual(before)
  })

  it('builds the same lore documents and alias index', async () => {
    const excludeDirs = vaultExcludeDirs(TODAYS_LAYOUT)
    expect(await listObsidianDocuments(VAULT, { excludeDirs })).toEqual(await listObsidianDocuments(VAULT))
    const withLayout = await buildObsidianAliasIndex(VAULT, excludeDirs)
    const builtIn = await buildObsidianAliasIndex(VAULT)
    expect(withLayout.index.byEntity).toEqual(builtIn.index.byEntity)
    expect(withLayout.notesScanned).toBe(builtIn.notesScanned)
  })

  it('uses the built-in list when there is no layout file', () => {
    expect(vaultExcludeDirs(null)).toBe(VAULT_EXCLUDE_DIRS)
  })

  it('keeps the built-in list when the layout excludes no folder at all', () => {
    const noExcludes = sanitizeVaultLayout({ version: 1, roles: { Templates: 'canon', Bad: 'nonsense' } })!
    expect(vaultExcludeDirs(noExcludes)).toBe(VAULT_EXCLUDE_DIRS)
  })
})

describe('a layout that differs from the built-in list', () => {
  const layout = sanitizeVaultLayout({
    version: 1,
    roles: {
      Templates: 'canon',
      '02 - NPCs': 'exclude',
      // A sub-folder's own role never reopens an excluded folder.
      '02 - NPCs/Minor': 'canon',
      'graphify-out': 'canon',
    },
  })!

  it('reads what the layout keeps and skips what it excludes', async () => {
    expect(await walked(vaultExcludeDirs(layout))).toEqual([
      '01 - Sessions/Session 01.md',
      '13 - Planning/Next Arc.md',
      '14 - Ideas/Maybe.md',
      'Root Note.md',
      'Templates/NPC Template.md',
      '_MOCs/People.md',
      '_system/Index.md',
    ])
  })

  it('always skips dot folders, graphify-out and root scaffolding files', async () => {
    const notes = await walked(vaultExcludeDirs(layout))
    expect(notes.some((n) => n.startsWith('.') || n.startsWith('graphify-out/') || n === 'CLAUDE.md')).toBe(false)
  })
})
