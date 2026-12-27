// The notes in a campaign's Obsidian vault, by name: what a session's note may
// link to. Reads the vault only. Any other kind of lore folder has no links.

import { readCampaignList } from '../../../platform/campaigns.js'
import { knownNotes, type KnownNote } from '../../../../shared/engine/pipeline/noteLinks.js'
import { buildObsidianAliasIndex } from './obsidian/vaultAdapter.js'
import { resolveInputSource } from './source/inputFolder.js'

export async function notesInVault(campaignId?: string): Promise<KnownNote[]> {
  // Until campaigns are kept apart, all of them share one notes folder.
  const apart = (await readCampaignList()).currentId !== null
  if (apart && !campaignId) return []
  const input = await resolveInputSource(apart ? campaignId : '')
  if (input?.kind !== 'obsidian-vault') return []
  return knownNotes((await buildObsidianAliasIndex(input.path, input.excludeDirs)).index)
}
