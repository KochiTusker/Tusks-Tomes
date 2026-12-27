// The stored vault map as the phases read it: lifted out of the lore
// documents, then put in front of the lore block. Writing the map is
// ./vaultMap.ts.

import type { KBDocument } from './kbDocument.js'
import { VAULT_MAP_DOC_ID } from '../../contracts/vaultMap.js'

/** Lift the vault map out of the lore documents. The phases put `mapText`
 *  ahead of the lore and use `docs` for everything else (compaction,
 *  retrieval, sizing), so the map is never trimmed away with the lore. */
export function splitVaultMap(kb: KBDocument[]): { mapText: string | null; docs: KBDocument[] } {
  const map = kb.find((d) => d.id === VAULT_MAP_DOC_ID)
  if (!map) return { mapText: null, docs: kb }
  return { mapText: map.text.trim() || null, docs: kb.filter((d) => d !== map) }
}

/** The lore block a phase sends, with the map in front of it when there is
 *  one. Without a map the lore block is returned unchanged, byte for byte. */
export function withVaultMap(mapText: string | null, kbConcat: string): string {
  if (!mapText) return kbConcat
  const header = `### VAULT MAP (read this first)\n${mapText}`
  return kbConcat ? `${header}\n\n---\n\n${kbConcat}` : header
}
