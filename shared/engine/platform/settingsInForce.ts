// The settings a run works under: one object per run, read once when the run
// starts or resumes (../pipeline/runSettings.ts) and the whole of what a host
// saves with a run to carry it on under the same settings. It sits below the
// providers and the phases because both read it.

import { NO_HUMOUR_TASTE, type HumourTaste } from '../../contracts/humourTaste.js'
import { perRun } from './runContext.js'

export type PerPhaseThinking = {
  phase4?: boolean
  phase6?: boolean
}

export type RunSettings = {
  disableThinkingOnGrounding: boolean
  phase1AliasHints: boolean
  reassembleQuotes: boolean
  retrieveVaultKb: boolean
  perPhaseThinking: PerPhaseThinking
  devTestMode: { enabled: boolean; maxChars: number }
  /** The run's spending limit in dollars; 0 is none (spendMeter.ts). */
  runSpendCapUsd: number
  /** "Skip unchanged chunks" (chunkReuse.ts). */
  reuseChunkReplies: boolean
  /** "Cache the lore on Claude Code" (G3, providers/claudeCode.ts). In the
   *  page the last run's value also applies to a Claude Code call made outside
   *  a run, which is harmless: the words sent are the same either way. */
  claudeCodeCacheLore: boolean
  /** "Send lore as cards" (G4): the chronicle sends each chunk the cards of
   *  who and what is in it (shared/contracts/loreCards.ts) instead of the
   *  whole lore, and the audit adds the unknown-name guard's questions. */
  loreCards: boolean
  /** "Keep a session ledger" (G5), read once, by the audit: a cloud audit also
   *  lists listener's questions and its result carries them, which the run
   *  keeps with its state. The chronicle keeps the ledger and cuts its parts
   *  at scene breaks only for a run whose audit did that, so a paused run
   *  resumes with the parts it started with whatever the switch says by then. */
  sessionLedger: boolean
  /** "Carry the ledger to the next session" (G7,
   *  shared/contracts/savedLedgers.ts). Matters only to a chronicle that keeps
   *  the ledger: off, nothing is read or saved. */
  carryLedger: boolean
  /** "Check questions against the whole session" (questionCheck.ts): a cloud
   *  audit's draft questions are settled, joined and worded by one last
   *  request that knows how the whole session went. */
  wholeSessionQuestions: boolean
  /** "Run prep steps side by side" (G6, parallelPrep.ts). */
  parallelPrep: boolean
  /** "What do you find funny?" (shared/contracts/humourTaste.ts), read by
   *  Extras and its final pick. */
  humour: HumourTaste
}

/** Every optional feature off but prep side by side, matching the server's own
 *  defaults: how a run behaves on a fresh install, and before any settings are read. */
export const DEFAULT_RUN_SETTINGS: RunSettings = {
  disableThinkingOnGrounding: false,
  phase1AliasHints: false,
  reassembleQuotes: false,
  retrieveVaultKb: false,
  perPhaseThinking: {},
  devTestMode: { enabled: false, maxChars: 24000 },
  runSpendCapUsd: 0,
  reuseChunkReplies: false,
  claudeCodeCacheLore: false,
  loreCards: false,
  sessionLedger: false,
  carryLedger: false,
  wholeSessionQuestions: false,
  parallelPrep: true,
  humour: NO_HUMOUR_TASTE,
}

const current = perRun<Readonly<RunSettings>>(() => DEFAULT_RUN_SETTINGS)

export function settingsInForce(): Readonly<RunSettings> {
  return current.get()
}

/** Change what the run works under; anything not named stays as it is. */
export function putInForce(change: Partial<RunSettings>): Readonly<RunSettings> {
  const next = { ...current.get(), ...change }
  current.set(next)
  return next
}
