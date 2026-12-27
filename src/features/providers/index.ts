// Providers and models: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { CodexPanel } from './components/CodexPanel'
export { ConnectionRow } from './components/ConnectionRow'
export { FreeModelsNote } from './components/FreeModelsNote'
export { ModelListFreshness } from './components/ModelListFreshness'
export { ProviderSettings } from './components/ProviderSettings'
export { SubscriptionSignIn } from './components/SubscriptionSignIn'
export { useActiveConnection } from './hooks/useActiveConnection'
export type { ActiveConnection } from './hooks/useActiveConnection'
export { useAvailabilityCache } from './hooks/useAvailabilityCache'
export {
  availableModelsFor,
  groupModels,
  hasUnverified,
  optgroupLabel,
} from './lib/availableModels'
export {
  connectionInUse,
  fetchConfiguredCloudKeyOptions,
  listConfiguredCloudKeyOptions,
} from '@shared/engine/providers/cloudKeys'
export type { CloudKeyOption } from '@shared/engine/providers/cloudKeys'
export { probeClaudeCode, probeCodex, probeLocalRunners, probeWhisperCpp } from './lib/connections'
export {
  LS_CAMPAIGN,
  LS_OUTPUT_SELECTION,
  LS_REFINEMENT,
  LS_ROUTING_DRAFT,
  LS_SBV_REPAIR,
  LS_SESSION,
  LS_UPLOAD_SESSION,
  MAX_OUTPUT_TOKENS,
} from '@shared/engine/providers/constants'
export { buildLiveRateResolver } from '@shared/engine/providers/liveRates'
export type { LiveRateResolver } from '@shared/engine/providers/liveRates'
export { detectLocalBackends, getProbeResults, subscribeLocalLLM } from './lib/localLLM'
export type { LocalBackendInfo, ProbeResult } from './lib/localLLM'
export { classifyModelTier } from '@shared/engine/providers/modelTier'
export type { ModelTier } from '@shared/engine/providers/modelTier'
export { SMALL_MODEL_CEILING_B, isHiddenFromRouting } from './lib/modelVisibility'
export {
  getOpenRouterCatalogue,
  handlesMatureContent,
  isTextPipelineModel,
} from '@shared/engine/providers/openrouterModelsClient'
export type { OpenRouterModelInfo } from '@shared/engine/providers/openrouterModelsClient'
export { GEMINI_PRICING, estimateRunCost, formatDollars, liveRateFor } from '@shared/engine/providers/pricing'
export type { PhaseRouting } from '@shared/engine/providers/pricing'
export {
  estimateCalibration,
  finishRunSpend,
  getRunSpend,
  meteredDollars,
  clearRunSpendCap,
  setSpendRates,
  startRunSpend,
  takeUpRunSpend,
  subscribeRunSpend,
} from '@shared/engine/providers/spendMeter'
export type { SpendBasis, SpendLine } from '@shared/engine/providers/spendMeter'
export { getProfiles } from '@shared/engine/providers/profiles'
export type { CloudProvider, ProfilesDocument, ProviderProfile } from '@shared/engine/providers/profiles'
export {
  getProvidersSummary,
  putProviderKey,
  subscribeProviders,
  testProviderKey,
} from '@shared/engine/providers/providerSettings'
export type { AvailabilityCache, ProvidersSummary } from '@shared/engine/providers/providerSettings'
export { parseParamSizeB } from './lib/providers/hardware'
export {
  PROVIDERS_CHANGED_EVENT,
  ensureProvidersInitialized,
  hasApiKey,
  refreshProviders,
} from '@shared/engine/providers/providers/index'
export type { GeminiTier, ProvidersChangedDetail } from '@shared/engine/providers/providers/index'
export { isLocalProvider } from '@shared/engine/providers/providers/settings'
export { estimateTokensFromChars } from '@shared/engine/providers/rateLimit'
export { useShowAllModels } from './lib/useShowAllModels'
