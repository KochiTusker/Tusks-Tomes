// Browser-side fetcher for the lore alias index, and the vault layout's
// folder roles that come back with it. Caches per-run so runPhase1 doesn't
// re-fetch on every chunk. Returns null on any error (no lore configured,
// server down, parse error) — the pipeline falls back to its existing
// behaviour without the index or the roles.

import type { AliasIndex, EntityRecord } from '../../contracts/aliasIndex.js'
import { sanitizeVaultLayout } from '../../contracts/vaultLayout.js'
import type { RetrievalProfile } from './vaultRetrieval.js'
import { appFetch, perRun } from '../platform/runContext.js'
import { loreUrl } from './loreCampaign.js'

type Cached = { at: number; index: AliasIndex | null; profile: RetrievalProfile | null }
const cache = perRun<Cached | null>(() => null)
const CACHE_TTL_MS = 5 * 60_000 // 5 min — index rebuilds on lore changes via debounced fs watcher

/** Moves when the answer is forgotten: one asked for before that isn't kept. */
const asked = perRun(() => 0)

async function load(force: boolean): Promise<Cached> {
  const cached = cache.get()
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached
  const mine = asked.get()
  const keep = (next: Cached): Cached => {
    if (mine === asked.get()) cache.set(next)
    return next
  }
  const none: Cached = { at: Date.now(), index: null, profile: null }
  try {
    const res = await appFetch(loreUrl('/api/lore/index'))
    if (!res.ok) return keep(none)
    const json = await res.json()
    const index: AliasIndex | null = json?.status === 'ok' ? json.index : null
    // Only the Obsidian source answers with a layout, and only when the lore
    // folder has a layout file.
    const layout = json?.status === 'ok' ? sanitizeVaultLayout(json.layout) : null
    const profile = layout ? { roles: layout.roles, coreNotes: layout.coreNotes } : null
    return keep({ at: Date.now(), index, profile })
  } catch {
    return keep(none)
  }
}

/** Drop the cached answer, so the next read sees a layout file the vault map
 *  pass has just written. */
export function forgetAliasIndex(): void {
  asked.set(asked.get() + 1)
  cache.set(null)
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
