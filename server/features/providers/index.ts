// Providers and models (server): the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export {
  claudeCodeStatus,
  registerClaudeCodeRoutes,
} from './routes/claudeCode.js'
export { codexStatus, registerCodexRoutes } from './routes/codex.js'
export { registerLocalLlmRoutes } from './routes/localLLM.js'
export { readAvailabilityCache } from './services/availabilityCache.js'
export type { AvailabilityCache } from './services/availabilityCache.js'
export { openrouterModelsRouter } from './routes/openrouterModels.js'
export { DEFAULT_PROFILES, profilesRouter } from './routes/profiles.js'
export { providerKeysRouter } from './routes/providerKeys.js'
export { generateWithClaudeCode } from './services/claudeCodeCli.js'
export { generateWithCodex } from './services/codexCli.js'
export { loadKeys } from './services/crypto/keyStore.js'
export { speechModels } from './services/openrouterSpeech.js'
export { acceptModel, loadAvailabilityCache, warningFor } from './services/knownModels.js'
export type { LegacyCloudProvider } from './services/knownModels.js'
