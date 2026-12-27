// What each phase of a run used: calls, tokens (in, cached, out, thinking),
// time and money, on whichever connection served it.
//
// Pure and isomorphic on purpose. The browser's spend meter records a run
// with it today; when runs move to the server, the server records with the
// same functions and sends the same rows, so nothing here moves twice.

import type { CliUsage } from './providers.js'

/** The phases a call is counted under. `captions` is caption repair (.sbv);
 *  `other` is a call outside the chronicle phases (a persona draft, the vault
 *  map pass). */
export type UsagePhase =
  | 'grounding'
  | 'audit'
  | 'chronicle'
  | 'polish'
  | 'extras'
  | 'condense'
  | 'captions'
  | 'other'

/** One call, as recorded: its token counts (the shape every connection
 *  reports, see CliUsage) plus how long it took and what it cost. */
export type UsageCall = CliUsage & {
  /** Wall time of the call, retries and pacing waits inside it included. */
  ms: number
  /** USD charged to an API key; 0 on a subscription or a local model. */
  dollars: number
}

/** One phase's totals for a run. */
export type PhaseUsage = {
  phase: UsagePhase
  calls: number
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  thinkingTokens: number
  ms: number
  dollars: number
}

/** Phases in the order a run reaches them, which is the order they are shown. */
export const USAGE_PHASE_ORDER: readonly UsagePhase[] = [
  'grounding',
  'audit',
  'chronicle',
  'polish',
  'extras',
  'condense',
  'captions',
  'other',
]

// Each pipeline call carries a human label naming its phase: "Phase 1
// (Grounding) — chunk 2/5", "Repair phase3_chronicle chunk 1/4 [...]",
// "Restore — extras [...]". The phase name in brackets, the phase id and the
// restore target are all matched, so a label renumbered for the user (the
// condense step is shown as "Phase 5") still lands in the right row.
const LABEL_RULES: Array<[RegExp, UsagePhase]> = [
  [/\(Grounding\)|phase1_ground/, 'grounding'],
  [/\(Audit\)|phase2_audit/, 'audit'],
  [/\(Polish\)|phase5_polish/, 'polish'],
  [/\(Chronicle\)|phase3_chronicle|^Restore — chronicle/, 'chronicle'],
  [/\(Extras\)|phase4_extras|^Restore — extras/, 'extras'],
  [/\(Condense\)|phase6_condense/, 'condense'],
  [/^SBV Repair/, 'captions'],
]

/** The phase a call's context label names; `other` when it names none. */
export function phaseOfLabel(label: string | undefined): UsagePhase {
  if (!label) return 'other'
  for (const [re, phase] of LABEL_RULES) if (re.test(label)) return phase
  return 'other'
}

/** The rows with one more call added to its phase. Returns a new array in
 *  phase order; the input is not changed. */
export function addPhaseUsage(rows: readonly PhaseUsage[], phase: UsagePhase, call: UsageCall): PhaseUsage[] {
  const prev = rows.find((r) => r.phase === phase) ?? {
    phase,
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    ms: 0,
    dollars: 0,
  }
  const next: PhaseUsage = {
    phase,
    calls: prev.calls + 1,
    inputTokens: prev.inputTokens + (call.inputTokens || 0),
    cachedInputTokens: prev.cachedInputTokens + Math.min(call.cachedInputTokens || 0, call.inputTokens || 0),
    outputTokens: prev.outputTokens + (call.outputTokens || 0),
    thinkingTokens: prev.thinkingTokens + (call.thinkingTokens || 0),
    ms: prev.ms + Math.max(0, call.ms || 0),
    dollars: prev.dollars + (call.dollars || 0),
  }
  return [...rows.filter((r) => r.phase !== phase), next].sort(
    (a, b) => USAGE_PHASE_ORDER.indexOf(a.phase) - USAGE_PHASE_ORDER.indexOf(b.phase),
  )
}
