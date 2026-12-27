// What a run on a given session should cost, before it starts: the figure on
// the Run button, and what a run on the server takes its default spending
// limit from.

import type { LiveRateResolver } from '../providers/liveRates.js'
import type { OpenRouterModelInfo } from '../providers/openrouterModelsClient.js'
import { estimateRunCost, type PhaseRouting, type RunCostEstimate } from '../providers/pricing.js'
import { isFreeVariant } from '../providers/providers/openrouter.js'
import type { ResolvedPhases, RunSession } from '../routing/sessions.js'
import { contextWindowFromCatalogue } from './contextWindow.js'
import { SECOND_LOOK_REQUESTS, laughScenes } from './extrasLaughs.js'
import type { OutputSelection, PhaseId } from './types.js'

const PHASE_IDS: Record<keyof ResolvedPhases, PhaseId> = {
  phase1: 'phase1_ground',
  phase2: 'phase2_audit',
  phase3: 'phase3_chronicle',
  phase4: 'phase4_extras',
  phase6: 'phase6_condense',
}

/** With no limit set in Settings, a paid run on the server stops at twice what
 *  it is likely to cost: far enough not to trip over an ordinary run. */
export const defaultRunLimit = (likelyUsd: number): number => Math.max(0.1, likelyUsd * 2)

type RunSize = {
  transcriptChars: number
  /** The transcript, for the second look Extras takes where the table laughed. */
  transcript?: string
  chronicleChars?: number
  kbChars: number
  liveRates: LiveRateResolver | null
  /** OpenRouter's list, for how much of the notes each model has room for. */
  models: readonly OpenRouterModelInfo[]
  /** What Settings says about how much of the notes is sent, and about thinking. */
  settings: { retrieveVaultKb?: unknown; loreCards?: unknown; perPhaseThinking?: unknown }
}

/** The steps a run takes to make what was ticked. */
export const stepsFor = (outputs: OutputSelection): PhaseId[] => [
  'phase1_ground',
  'phase2_audit',
  ...(outputs.chronicle ? (['phase3_chronicle'] as const) : []),
  ...(outputs.extras ? (['phase4_extras'] as const) : []),
  ...(outputs.condensed || outputs.quickRecap ? (['phase6_condense'] as const) : []),
]

/** Which model each cloud phase goes to: all of them, or the ones named. */
export function cloudPhases(session: RunSession, only?: readonly PhaseId[]): Record<string, PhaseRouting> {
  const routing: Record<string, PhaseRouting> = {}
  for (const key of Object.keys(PHASE_IDS) as Array<keyof ResolvedPhases>) {
    if (only && !only.includes(PHASE_IDS[key])) continue
    const phase = session.phases[key]
    // Local phases bill nothing; leaving them out prices them at zero.
    if (phase.phaseTarget.target === 'local' || !phase.cloudProvider) continue
    routing[PHASE_IDS[key]] = { provider: phase.cloudProvider, tier: phase.geminiTier, model: phase.model }
  }
  return routing
}

/** Who is billed for those: a free Gemini key can't use every model, and the
 *  run goes to the paid key for the ones it can't. */
export function asBilled(session: RunSession, routing: Record<string, PhaseRouting>): Record<string, PhaseRouting> {
  return Object.fromEntries(
    Object.entries(routing).map(([phase, route]) => [
      phase,
      route.provider === 'gemini' && route.tier === 'free' && session.geminiPaidOnlyModels?.includes(route.model)
        ? { ...route, tier: 'paid' as const }
        : route,
    ]),
  )
}

/** Null when every phase runs on a local model, which bills nothing. */
export const estimateSessionCost = (session: RunSession, outputs: OutputSelection, size: RunSize): RunCostEstimate | null =>
  estimatePhases(asBilled(session, cloudPhases(session, stepsFor(outputs))), size)

/** What Settings says about thinking. */
export type Thinking = { perPhaseThinking?: unknown }

/** What finding the things that happened (findMoments.ts) should cost: the
 *  Extras model over that much transcript, without lore. It thinks by the same
 *  setting as the quotes and isn't measured on Gemini 4, so it is priced as
 *  they are: its limit is worked out from this, and one that is too low stops
 *  a reading that is already paid for. */
export function estimateMomentsCost(session: RunSession, transcriptChars: number, liveRates: LiveRateResolver | null, { perPhaseThinking }: Thinking): RunCostEstimate | null {
  return estimatePhases(asBilled(session, cloudPhases(session, ['phase4_extras'])), { transcriptChars, kbChars: 0, liveRates, models: [], settings: { perPhaseThinking } })
}

/** A free key can't use the Extras model, so the paid one does. */
export const onPaidKey = ({ phases: { phase4 }, geminiPaidOnlyModels }: RunSession): boolean =>
  phase4.cloudProvider === 'gemini' && phase4.geminiTier === 'free' && phase4.model !== undefined && !!geminiPaidOnlyModels?.includes(phase4.model)

/** What Extras reads again where this transcript says the table laughed. */
export const secondLooksAt = (transcript: string) => (maxChars: number) =>
  laughScenes(transcript, maxChars, SECOND_LOOK_REQUESTS).map(({ scenes, laughs }) => ({
    chars: scenes.reduce((n, scene) => n + scene.length, 0),
    laughs,
  }))

export function estimatePhases(
  routing: Record<string, PhaseRouting>,
  { models, settings, transcript = '', ...size }: RunSize,
): RunCostEstimate | null {
  if (Object.keys(routing).length === 0) return null
  const narrowedLore: PhaseId[] = []
  if (settings.retrieveVaultKb === true || settings.loreCards === true) narrowedLore.push('phase3_chronicle')
  if (settings.retrieveVaultKb === true) narrowedLore.push('phase6_condense')
  return estimateRunCost({
    routing,
    ...size,
    narrowedLore,
    quotesThinking: (settings.perPhaseThinking as { phase4?: unknown } | undefined)?.phase4 !== false,
    secondLooks: secondLooksAt(transcript),
    contextTokens: (route) => contextWindowFromCatalogue(models, route.provider, route.model),
  })
}

export type StepCost = {
  phase: PhaseId
  /** Empty for a model on this computer. */
  model: string
} & (
  | { paidBy: 'key'; chargedBy: 'Google' | 'OpenRouter'; dollars: number; priceKnown: boolean }
  | { paidBy: 'claudePlan' | 'chatgptPlan' | 'freeKey' | 'freeModel' | 'computer' }
)

/** What each step of the run will cost and who pays, for what was ticked.
 *  `scale` is the correction learnt from finished runs, so the steps add up to
 *  the figure on the Run button. */
export function stepCosts(
  session: RunSession,
  outputs: OutputSelection,
  estimate: RunCostEstimate | null,
  scale = 1,
): StepCost[] {
  const cloud = asBilled(session, cloudPhases(session))
  return stepsFor(outputs).map((phase) => {
    const route = cloud[phase]
    if (!route) return { phase, model: '', paidBy: 'computer' }
    const { provider, tier, model } = route
    if (provider === 'claudeCode') return { phase, model, paidBy: 'claudePlan' }
    if (provider === 'codex') return { phase, model, paidBy: 'chatgptPlan' }
    if (provider === 'gemini' && tier === 'free') return { phase, model, paidBy: 'freeKey' }
    if (provider === 'openrouter' && isFreeVariant(model)) return { phase, model, paidBy: 'freeModel' }
    const priced = estimate?.perPhase.find((p) => p.phase === phase)
    const chargedBy = provider === 'gemini' ? 'Google' : 'OpenRouter'
    return { phase, model, paidBy: 'key', chargedBy, dollars: (priced?.dollars ?? 0) * scale, priceKnown: priced?.priceKnown ?? false }
  })
}
