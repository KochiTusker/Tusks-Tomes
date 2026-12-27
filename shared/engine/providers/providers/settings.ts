import { MODEL_FLASH, MODEL_PRO } from '../constants.js'
import type { ProviderId, ProviderSettings, Tier } from './types.js'
import { announce, currentRunContext } from '../../platform/runContext.js'

const LS_KEY = 'provider_settings'

export const PROVIDER_SETTINGS_EVENT = 'sbts:provider-settings-changed'

const DEFAULT_SETTINGS: ProviderSettings = {
  providerId: 'gemini',
  proModel: MODEL_PRO,
  flashModel: MODEL_FLASH,
}

/** Read from the run's store (shared/engine/platform/runContext.ts), which in the
 *  page is localStorage. */
export function getProviderSettings(): ProviderSettings {
  try {
    const parsed = currentRunContext().store.get<Partial<ProviderSettings> | null>(LS_KEY, null)
    if (!parsed) return DEFAULT_SETTINGS
    return {
      providerId: parsed.providerId ?? DEFAULT_SETTINGS.providerId,
      proModel: parsed.proModel ?? DEFAULT_SETTINGS.proModel,
      flashModel: parsed.flashModel ?? DEFAULT_SETTINGS.flashModel,
      baseUrl: parsed.baseUrl,
      // CRITICAL: must propagate auth + hardware. Earlier code dropped these
      // on the floor — tokens written by the UI never made it back out, so
      // the proxy sent unauthenticated requests and Unsloth returned 401.
      auth: parsed.auth,
      hardware: parsed.hardware,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function setProviderSettings(next: ProviderSettings): void {
  // Same JSON format; the write now goes through the quota guard.
  currentRunContext().store.set(LS_KEY, next)
  announce(PROVIDER_SETTINGS_EVENT, next)
}

export function getCurrentProviderId(): ProviderId {
  return getProviderSettings().providerId
}

export function isLocalProvider(id: ProviderId = getCurrentProviderId()): boolean {
  return id === 'ollama' || id === 'lmstudio' || id === 'unsloth'
}

export function getModelForTier(tier: Tier): string {
  const s = getProviderSettings()
  return tier === 'pro' ? s.proModel : s.flashModel
}


