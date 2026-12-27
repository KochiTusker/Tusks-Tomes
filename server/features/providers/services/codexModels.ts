// The models Codex offers, in its own words: `codex debug models` prints the
// list this version ships with, brought up to date for the signed-in plan.
// Tomes keeps no list of its own, because names are retired every few months.
//
// 'default' is not on Codex's list. It means no --model at all, so whatever
// Codex currently recommends does the work, and it is always offered.

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { probeCliVersion } from '../../../platform/cliSubscription.js'
import type { SlotAvailability } from '../../../../shared/contracts/modelProbe.js'
import { CODEX_DEFAULT } from '../../../../shared/models/codex.js'

const KEEP_MS = 10 * 60_000

/** The names in Codex's list that it shows to users, or null when the output
 *  is not such a list. Only names that are safe on a command line are kept.
 *  Exported for unit testing. */
export function codexModelsFrom(stdout: string): string[] | null {
  try {
    const { models } = JSON.parse(stdout) as { models?: { slug?: unknown; visibility?: unknown }[] }
    const names = (models ?? [])
      .filter((m) => m.visibility === 'list' && typeof m.slug === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(m.slug))
      .map((m) => m.slug as string)
    return names.length > 0 ? names : null
  } catch {
    return null
  }
}

/** Where Codex keeps the list it last fetched for the signed-in plan. When it
 *  cannot fetch one it prints the list it was built with, and does not say so. */
const fetchedList = () => path.join(os.homedir(), '.codex', 'models_cache.json')

/** Is this the plan's own list? Only that can say a name is gone. */
async function isPlansOwn(models: string[]): Promise<boolean> {
  const fetched = codexModelsFrom(await fs.readFile(fetchedList(), 'utf8').catch(() => ''))
  return fetched?.join() === models.join()
}

type Offered = { models: string[]; plansOwn: boolean; at: number }
let kept: Offered | null = null
let expired = false

/** Ask Codex again on the next read, keeping the list in case it cannot answer. */
export function expireCodexModels(): void {
  expired = true
}

/** The last list read, without asking Codex again. */
export const knownCodexModels = (): Offered | null => kept

/** Codex's list, or null when it cannot be read. Asked for again after ten
 *  minutes, and at once when `fresh`: another plan can have other models. */
export async function codexModels(fresh = false): Promise<Offered | null> {
  if (!fresh && !expired && kept && Date.now() - kept.at < KEEP_MS) return kept
  expired = false
  let models: string[] | null = null
  await probeCliVersion(
    'codex',
    (code, out) => {
      if (code === 0) models = codexModelsFrom(out)
      return models && 'read'
    },
    ['debug', 'models'],
  )
  // One slow or failed answer does not undo a good list.
  if (!models && !fresh) return kept
  kept = models && { models, plansOwn: await isPlansOwn(models), at: Date.now() }
  return kept
}

/** The virtual Codex slot, as `claudeCodeSlot` is Claude Code's. Absent when
 *  there is no list, so that nothing is called retired on a guess. */
export function codexSlot(offered: Offered | null): { codex?: SlotAvailability } {
  if (!offered) return {}
  const { models, plansOwn, at } = offered
  return {
    codex: {
      fetchedAt: new Date(at).toISOString(),
      advertised: [CODEX_DEFAULT, ...models],
      ...(!plansOwn && { partial: true as const }),
      probed: [],
    },
  }
}
