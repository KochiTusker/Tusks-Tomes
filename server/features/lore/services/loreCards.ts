// The lore card map (pipeline goal G4) for whatever grounding reads: the
// Input folder (an Obsidian vault, or any folder), else the Output folder.
// The same source resolution as GET /api/lore/documents and /api/lore/index
// (routes/lore.ts), so the cards always describe the lore the run reads.
//
// Built fresh on each ask, from the files as they are now: it is code only
// (no model), a read of the same notes the documents route reads, and the
// chronicle asks once per run. The vault is read strictly read-only; nothing
// is written anywhere.

import { promises as fs } from 'node:fs'
import { buildLoreCards, type LoreCardMap, type LoreNote } from '../../../../shared/contracts/loreCards.js'
import type { AliasIndex } from '../../../../shared/contracts/aliasIndex.js'
import { resolveInputSource } from './source/inputFolder.js'
import { buildObsidianAliasIndex, walkVaultNotes } from './obsidian/vaultAdapter.js'
import { listLoreDocuments } from './documents.js'
import { readAndBuildAliasIndex } from './aliasIndex.js'
import { getCachedAliasIndex, getCurrentLoreRoot } from './aliasIndexManager.js'

/** Notes as they are on disk, frontmatter included (the documents route
 *  strips it, and the frontmatter is where most stated facts live). */
async function readVaultNotes(vaultPath: string, excludeDirs: readonly string[]): Promise<LoreNote[]> {
  const notes: LoreNote[] = []
  for await (const { absPath, relPath } of walkVaultNotes(vaultPath, excludeDirs)) {
    try {
      notes.push({ relPath, text: await fs.readFile(absPath, 'utf8') })
    } catch {
      // A note that cannot be read now has no card; the run goes on.
    }
  }
  return notes
}

/** The card map of a campaign's lore (the open one's by default), or null when
 *  there is none. */
export async function activeLoreCards(campaignId?: string): Promise<LoreCardMap | null> {
  const input = await resolveInputSource(campaignId)
  if (input?.kind === 'obsidian-vault') {
    const [notes, built] = await Promise.all([
      readVaultNotes(input.path, input.excludeDirs),
      buildObsidianAliasIndex(input.path, input.excludeDirs),
    ])
    return buildLoreCards({ notes, index: built.index, cardPerNote: true })
  }
  let root: string | null
  let index: AliasIndex | null
  if (input?.kind === 'folder') {
    root = input.path
    index = await readAndBuildAliasIndex(input.path, input.excludeDirs)
  } else {
    root = getCurrentLoreRoot()
    index = getCachedAliasIndex()
  }
  if (!root) return null
  // A plain folder holds documents of any kind and any shape (a compendium,
  // a Word chronicle), so only the alias index's entities become cards; the
  // documents add each one's facts and first line.
  const docs = await listLoreDocuments(root, input?.excludeDirs)
  return buildLoreCards({ notes: docs.map((d) => ({ relPath: d.relPath, text: d.text })), index, cardPerNote: false })
}
