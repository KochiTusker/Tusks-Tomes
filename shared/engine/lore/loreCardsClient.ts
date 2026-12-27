// Browser-side fetcher for the lore cards (GET /api/lore/cards, pipeline goal
// G4). Read once per phase that needs them, never cached across runs: the
// cards are built from the files as they are now, so a note edited between
// runs is seen by the next one. Null on any failure (no lore, server down,
// a malformed answer): a phase without cards sends the lore as it always did.

import { sanitizeLoreCardMap, type LoreCardMap } from '../../contracts/loreCards.js'
import { appFetch } from '../platform/runContext.js'
import { loreUrl } from './loreCampaign.js'

export async function getLoreCards(): Promise<LoreCardMap | null> {
  try {
    const res = await appFetch(loreUrl('/api/lore/cards'))
    if (!res.ok) return null
    const json = (await res.json()) as { status?: string; cards?: unknown }
    return json.status === 'ok' ? sanitizeLoreCardMap(json.cards) : null
  } catch {
    return null
  }
}
