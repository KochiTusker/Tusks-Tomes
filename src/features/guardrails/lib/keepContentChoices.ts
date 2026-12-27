// Tomes keeps what the AI may write, and who redoes a refused part, in its own
// settings. The page works from a copy, taken up each time it opens, so a
// cleared browser or another one goes by the same choices.

import { apiJson } from '@shared/engine/platform/apiClient'
import {
  coerceContentChoices,
  contentChoices,
  hasContentChoices,
  putContentChoices,
} from '@shared/engine/guardrails/contentChoices'
import { saveSettings } from '@/platform/lib/saveSettings'

/** A choice on its way to Tomes, so that taking up never puts back the old one. */
let saving: Promise<unknown> = Promise.resolve()

/** When the page opens, and when its tab is looked at again: another page may
 *  have changed them since. Not at Begin, which must reach Tomes at once: the
 *  page may be closed straight after. Choices made in this browser before Tomes kept them
 *  are handed over once, if Tomes has none. */
export async function takeUpContentChoices(): Promise<void> {
  await saving
  try {
    const { contentChoices: raw, settingsProblem } = await apiJson<{ contentChoices?: unknown; settingsProblem?: string }>('/api/settings', { errorMode: 'json' })
    const saved = coerceContentChoices(raw)
    if (saved) putContentChoices(saved)
    // A settings file that can't be read may hold them: nothing is put over it.
    else if (!settingsProblem && hasContentChoices()) await saveContentChoices()
  } catch (err) {
    console.warn('[guardrails] the page goes on with its own copy:', (err as Error).message)
  }
}

/** After one is changed on this page. Fails in the server's own words. */
export function saveContentChoices(): Promise<unknown> {
  const saved = saveSettings({ contentChoices: contentChoices() })
  saving = saved.catch(() => {})
  return saved
}
