// Browser-side fetcher for the lore alias index, and the vault layout's
// folder roles that come back with it. Caches per-run so runPhase1 doesn't
// re-fetch on every chunk. Returns null on any error (no lore configured,
// server down, parse error) — the pipeline falls back to its existing
// behaviour without the index or the roles.

import type { AliasIndex, EntityRecord } from '@shared/contracts/aliasIndex'
import { sanitizeVaultLayout } from '@shared/contracts/vaultLayout'
import type { RetrievalProfile } from './vaultRetrieval'

type Cached = { at: number; index: AliasIndex | null; profile: RetrievalProfile | null }
let cached: Cached | null = null
const CACHE_TTL_MS = 5 * 60_000 // 5 min — index rebuilds on lore changes via debounced fs watcher

async function load(force: boolean): Promise<Cached> {
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached
  const none: Cached = { at: Date.now(), index: null, profile: null }
  try {
    const res = await fetch('/api/lore/index')
    if (!res.ok) return (cached = none)
    const json = await res.json()
    const index: AliasIndex | null = json?.status === 'ok' ? json.index : null
    // Only the Obsidian source answers with a layout, and only when the lore
    // folder has a layout file.
    const layout = json?.status === 'ok' ? sanitizeVaultLayout(json.layout) : null
    const profile = layout ? { roles: layout.roles, coreNotes: layout.coreNotes } : null
    return (cached = { at: Date.now(), index, profile })
  } catch {
    return (cached = none)
  }
}

/** Drop the cached answer, so the next read sees a layout file the vault map
 *  pass has just written. */
export function forgetAliasIndex(): void {
  cached = null
}

export async function getAliasIndex(opts?: { force?: boolean }): Promise<AliasIndex | null> {
  return (await load(opts?.force === true)).index
}

/** The folder roles retrieval weighs vault notes by, or null without a vault
 *  layout file (retrieval then works from its layout-free signals alone). */
export async function getRetrievalProfile(): Promise<RetrievalProfile | null> {
  return (await load(false)).profile
}

export type { AliasIndex, EntityRecord }
