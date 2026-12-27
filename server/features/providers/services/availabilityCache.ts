// What each Gemini key slot was last found able to reach, kept on disk. The
// probe that fills it is in routes/modelProbe.ts.

import { createHash } from 'node:crypto'
import { readJson, writeJson, modelAvailabilityFile } from '../../../platform/appData.js'
import type { ProviderKey } from './crypto/keyStore.js'
import type {
  AvailabilityCache as SharedAvailabilityCache,
  SlotAvailability,
} from '../../../../shared/contracts/modelProbe.js'

/** Short hash of an API key, safe to show in the UI. Used to detect when
 *  two slots accidentally hold the same key value (probes returning the
 *  same result for paid + free is suspicious — equal fingerprints prove it).
 *  Six hex chars = 24 bits of identity: collision probability is ~1 in 16M
 *  per slot pair, far below the chance of the user actually pasting the
 *  same key twice. */
export function fingerprintKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex').slice(0, 6)
}

export type { SlotAvailability }
export type AvailabilityCache = SharedAvailabilityCache<ProviderKey>

export async function readAvailabilityCache(): Promise<AvailabilityCache> {
  return readJson<AvailabilityCache>(modelAvailabilityFile(), {})
}

async function writeAvailabilityCache(next: AvailabilityCache): Promise<void> {
  await writeJson(modelAvailabilityFile(), next)
}

export async function updateSlotAvailability(
  slot: ProviderKey,
  value: SlotAvailability,
): Promise<void> {
  const cache = await readAvailabilityCache()
  cache[slot] = value
  await writeAvailabilityCache(cache)
}

/** Invalidate a single slot's cached probe. Called when the key behind that
 *  slot changes (setKey/clearKey) — the old availability data is meaningless
 *  for a new key. */
export async function invalidateSlot(slot: ProviderKey): Promise<void> {
  const cache = await readAvailabilityCache()
  if (cache[slot]) {
    delete cache[slot]
    await writeAvailabilityCache(cache)
  }
}
