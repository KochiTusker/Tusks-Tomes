// The AI a job outside a chronicle asks: a map of the notes, a persona, a
// caption file. It is the one the chronicle is written with, so a job works on
// whatever the user has set up, and no job has a setting of its own.

import { autoResolveSession } from '../routing/sessions.js'
import { ensureProvidersInitialized, getActiveProvider, type LLMProvider } from '../providers/providers/index.js'
import { getModelForTier, isLocalProvider } from '../providers/providers/settings.js'
import type { CloudProvider } from '../providers/profiles.js'
import { resolveChunkProvider } from './chunkedGenerate.js'

export type ChosenAi = {
  provider: LLMProvider
  model: string
  isLocal: boolean
  /** Unset for a model on this computer. */
  cloudProvider?: CloudProvider
}

/** Throws in plain words when no AI is set up. Saves nothing. */
export async function chosenAi(): Promise<ChosenAi> {
  await ensureProvidersInitialized()
  // A local runner chosen before each step had its own choice.
  if (isLocalProvider()) return { provider: getActiveProvider(), model: getModelForTier('pro'), isLocal: true }
  const session = await autoResolveSession({ dryRun: true })
  if (!session) throw new Error('No AI is connected yet. Connect one in Settings, then try again.')
  const { phaseTarget, cloudProvider, geminiTier, model } = session.phases.phase3
  const ai = resolveChunkProvider({
    tier: 'pro',
    modelOverride: model,
    phaseTarget,
    cloudProvider,
    geminiTier,
    geminiPaidOnlyModels: session.geminiPaidOnlyModels,
  })
  return { provider: ai.provider, model: ai.model, isLocal: ai.isLocalTarget, cloudProvider }
}
