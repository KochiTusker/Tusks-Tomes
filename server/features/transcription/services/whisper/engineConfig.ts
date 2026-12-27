// The stored choice of transcription engine and the key the cloud engine uses.
// The Settings routes over them are in routes/transcriptionEngine.ts.

import path from 'node:path'
import { configDir } from '../../../../platform/appData.js'
import { createDocumentStore } from '../../../../platform/documentStore.js'
import { loadKeys } from '../../../providers/index.js'
import {
  CLOUD_CONCURRENCY_MAX,
  CLOUD_CONCURRENCY_MIN,
  DEFAULT_TRANSCRIPTION_ENGINE,
  type TranscriptionEngineConfig,
} from '../../../../../shared/contracts/transcriptionEngine.js'

export const OPENROUTER_API = 'https://openrouter.ai/api/v1'

export function transcriptionEngineFile(): string {
  return path.join(configDir(), 'transcription-engine.json')
}

export function sanitizeEngineConfig(input: unknown): TranscriptionEngineConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const concurrency = Math.round(Number(raw.cloudConcurrency))
  return {
    version: 1,
    engine: raw.engine === 'openrouter' ? 'openrouter' : 'local',
    cutSilence: raw.cutSilence === true,
    fastMode: raw.fastMode === true,
    laughter: raw.laughter === true,
    cloudConcurrency: Number.isFinite(concurrency)
      ? Math.min(CLOUD_CONCURRENCY_MAX, Math.max(CLOUD_CONCURRENCY_MIN, concurrency))
      : DEFAULT_TRANSCRIPTION_ENGINE.cloudConcurrency,
    // A model id is `vendor/name`, optionally with a `:variant`. Anything
    // else falls back to the tested default rather than reaching the URL.
    cloudModel:
      typeof raw.cloudModel === 'string' && /^[a-z0-9-]+\/[a-z0-9._-]+(:[a-z0-9-]+)?$/i.test(raw.cloudModel)
        ? raw.cloudModel
        : DEFAULT_TRANSCRIPTION_ENGINE.cloudModel,
    cloudLanguage: raw.cloudLanguage === 'auto' ? 'auto' : 'en',
  }
}

export const engineConfigStore = createDocumentStore<TranscriptionEngineConfig>({
  file: transcriptionEngineFile,
  seed: () => ({ ...DEFAULT_TRANSCRIPTION_ENGINE }),
  sanitize: sanitizeEngineConfig,
  // A plain read must not create a file: absent means "never chosen", which
  // is the local default.
  persistSeedOnRead: false,
})

export function readEngineConfig(): Promise<TranscriptionEngineConfig> {
  return engineConfigStore.load()
}

/** The saved OpenRouter key, or null. Never logged. */
export async function openRouterKey(): Promise<string | null> {
  const keys = await loadKeys()
  return keys.openrouter?.trim() || null
}
