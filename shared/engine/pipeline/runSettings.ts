// Reads the subset of {configDir}/settings.json a pipeline run needs and puts
// it in force (../platform/settingsInForce.ts), at the moment the run starts
// or resumes rather than from React state.
//
// Read at call time on purpose: a run can begin minutes after the component
// mounted, and the user may have changed a toggle in Settings in between. The
// value that matters is the one in force when the phases actually dispatch.
//
// Shared because more than one surface starts runs: a setting that only one of
// them honours is a setting whose behaviour depends on which button you pressed.

import { NO_HUMOUR_TASTE, coerceHumourTaste, type HumourTaste } from '../../contracts/humourTaste.js'
import type { SavedFileProblem } from '../../contracts/savedFileProblem.js'
import { announce, appFetch } from '../platform/runContext.js'
import { SETTINGS_CHANGED_EVENT } from '../platform/runEvents.js'
import { DEFAULT_RUN_SETTINGS, putInForce, settingsInForce, type RunSettings } from '../platform/settingsInForce.js'

/** settings.json as the server sends it. A stale or hand-edited file can carry
 *  a truthy non-boolean, so only a literal true turns a feature on. */
type SavedSettings = Partial<Omit<RunSettings, 'devTestMode'>> & {
  devTestMode?: Partial<RunSettings['devTestMode']>
  settingsProblem?: SavedFileProblem
}

/** `enforceRunCap: false` is for reading a session's dice again, which is not a
 *  pipeline run: it keeps its own count against the limit (readTable.ts in
 *  session-rolls). It asks for a new answer on purpose, so it never reuses a
 *  saved chunk reply, and it neither reads nor saves a carried ledger. */
export async function fetchRunSettings(opts?: { enforceRunCap?: boolean }): Promise<Readonly<RunSettings>> {
  const isRun = opts?.enforceRunCap !== false
  try {
    const res = await appFetch('/api/settings', { signal: AbortSignal.timeout(2000) })
    if (!res.ok) return unreadable()
    const body = (await res.json()) as SavedSettings
    // The file exists but the server could not use it, so these are defaults,
    // not the user's choices: the notice on every tab says so.
    if (body.settingsProblem) {
      announce(SETTINGS_CHANGED_EVENT)
      return isRun ? unreadable() : putInForce(DEFAULT_RUN_SETTINGS)
    }
    return putInForce({
      disableThinkingOnGrounding: body.disableThinkingOnGrounding === true,
      phase1AliasHints: body.phase1AliasHints === true,
      reassembleQuotes: body.reassembleQuotes === true,
      retrieveVaultKb: body.retrieveVaultKb === true,
      perPhaseThinking: body.perPhaseThinking ?? {},
      devTestMode: {
        enabled: body.devTestMode?.enabled === true,
        maxChars: typeof body.devTestMode?.maxChars === 'number' ? body.devTestMode.maxChars : 24000,
      },
      runSpendCapUsd: isRun && typeof body.runSpendCapUsd === 'number' && body.runSpendCapUsd > 0 ? body.runSpendCapUsd : 0,
      reuseChunkReplies: isRun && body.reuseChunkReplies === true,
      claudeCodeCacheLore: body.claudeCodeCacheLore === true,
      loreCards: body.loreCards === true,
      sessionLedger: body.sessionLedger === true,
      carryLedger: isRun && body.carryLedger === true,
      wholeSessionQuestions: body.wholeSessionQuestions === true,
      parallelPrep: body.parallelPrep !== false,
      humour: coerceHumourTaste(body.humour),
    })
  } catch {
    return unreadable()
  }
}

/** What the table finds funny, for a repair or a restore of the extras. Those
 *  are not runs, so nothing else in Settings is put in force: the spending
 *  limit a finished run had reached would stop them. */
export async function savedHumourTaste(): Promise<HumourTaste> {
  try {
    const res = await appFetch('/api/settings', { signal: AbortSignal.timeout(2000) })
    return res.ok ? coerceHumourTaste(((await res.json()) as SavedSettings).humour) : NO_HUMOUR_TASTE
  } catch {
    return NO_HUMOUR_TASTE
  }
}

/** A run that cannot read its settings behaves like a fresh install rather
 *  than inherit whatever was last seen, except that the spending limit already
 *  in force stands rather than being lifted. */
function unreadable(): Readonly<RunSettings> {
  return putInForce({ ...DEFAULT_RUN_SETTINGS, runSpendCapUsd: settingsInForce().runSpendCapUsd })
}
