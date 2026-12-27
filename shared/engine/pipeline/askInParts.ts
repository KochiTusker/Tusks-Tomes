// AI work that is no step of a run (Campaign Wrapped's): asked on the model
// Extras uses, in parts, for JSON.

import type { RunSession } from '../routing/sessions.js'
import { settingsInForce } from '../platform/settingsInForce.js'
import { chunkedGenerate } from './chunkedGenerate.js'
import { DECLINED_REPLY } from './extrasDeclined.js'
import { tryParseJson } from './jsonExtract.js'
import { isLocalTarget } from './phaseModel.js'
import { detectRefusal } from './refusalDetection.js'
import { resolveThinkingBudget } from './thinkingBudget.js'

/** `session` null: everything runs on the local model. */
export function asideRoute(session: RunSession | null) {
  const phase = session?.phases.phase4
  const route = { cloudProvider: phase?.cloudProvider, geminiTier: phase?.geminiTier, phaseTarget: phase?.phaseTarget }
  return { route, model: phase?.model, local: isLocalTarget(route.phaseTarget, route.cloudProvider) }
}

/** Throws what a run would, a cancel or a spent limit included. */
export async function askInParts({ parts, session, signal, called, answers, prompt, onAnswer }: {
  parts: readonly string[]
  session: RunSession | null
  signal: AbortSignal
  /** For the log and an error's text. */
  called: string
  /** Set where a cut-short answer is worth asking for again in smaller pieces. */
  answers?: 'list'
  prompt: (part: string) => string
  /** Null: declined, or not the JSON that was asked for. `declined` tells a
   *  refusal from an answer that is no use. */
  onAnswer: (answer: Record<string, unknown> | null, part: number, declined: boolean) => void
}): Promise<void> {
  const { route, model } = asideRoute(session)
  await chunkedGenerate({
    chunks: [...parts],
    tier: 'pro',
    modelOverride: model,
    ...route,
    geminiPaidOnlyModels: session?.geminiPaidOnlyModels,
    refusalMarker: () => DECLINED_REPLY,
    expectJson: '{',
    answers,
    phaseId: 'phase4_extras',
    thinkingBudget: resolveThinkingBudget('phase4_extras', { disableThinkingOnGrounding: false, perPhaseThinking: settingsInForce().perPhaseThinking }),
    buildRequest: (text) => ({ systemPrompt: '', userPrompt: prompt(text) }),
    onChunkDone: (index, text) => {
      const declined = text === DECLINED_REPLY || detectRefusal(text, undefined, { expectJson: '{' }).refused
      onAnswer(declined ? null : tryParseJson<Record<string, unknown>>(text, '{'), index, declined)
    },
    signal,
    contextLabel: (i) => `${called}, part ${i + 1} of ${parts.length}`,
  })
}
