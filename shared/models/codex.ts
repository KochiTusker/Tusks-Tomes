// What every surface says about a Codex model that is no longer offered.
// Codex retires names every few months, and a saved choice outlives them.

import type { SlotAvailability } from '../contracts/modelProbe.js'

/** Not a model: no name is passed, so Codex uses the one it recommends. */
export const CODEX_DEFAULT = 'default'

/** Names earlier versions of Tomes offered and Codex has retired. */
const ONCE_IN_TOMES = ['gpt-5-codex', 'gpt-5', 'gpt-5-mini', 'o3']

/** Has Codex retired this name? Never on a guess: without a list nothing is
 *  gone, and with a partial one only the names Tomes itself used to offer. */
export function isCodexModelGone(modelId: string, codex: SlotAvailability | undefined): boolean {
  if (!codex || codex.advertised.includes(modelId)) return false
  return !codex.partial || ONCE_IN_TOMES.includes(modelId)
}

export const codexModelGone = (modelId: string): string =>
  `Codex no longer offers ${modelId}, so Tomes uses Codex's default model instead. To choose another, open Plan & routing.`
