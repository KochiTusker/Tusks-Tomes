// Provider registry. Pipeline phases call `getActiveProvider()` to obtain
// the LLMProvider matching the user's current selection (cloud Gemini /
// Claude Code / Codex / OpenRouter / local backend) and invoke `provider.generate(...)`.
//
// Cloud-provider keys come from the encrypted server-side keystore (Step 6).
// Call `ensureProvidersInitialized()` before the first run; subsequent
// `getActiveProvider()` calls return the cached singleton bound to those
// keys. After the user edits a key, call `refreshProviders()` to re-read.

import { ClaudeCodeProvider } from './claudeCode'
import { CodexProvider } from './codex'
import { GeminiProvider, type GeminiTier } from './gemini'
import { LocalProviderAdapter } from './localAdapter'
import { OpenRouterProvider } from './openrouter'
import { getCurrentProviderId, isLocalProvider } from './settings'
import { loadGeminiSdk, loadOpenAiSdk } from './sdkLoader'
// Re-exported for the pipeline goldens, which load both SDKs before their
// fake clock starts and reach the registry through this file.
export { loadGeminiSdk, loadOpenAiSdk }
import type { LLMProvider, ProviderName } from './llm'
import { vlog } from '@/features/maintenance'
import { recordSpend } from '../spendMeter'

type CloudKeys = {
  gemini?: string
  geminiFallback?: string
  openrouter?: string
}

let cloudKeys: CloudKeys | null = null
// One Gemini singleton per tier. The 'auto' instance has both keys and
// auto-fails over; the 'paid' / 'free' instances are locked to a single
// key so the user's explicit choice can never silently spend the wrong
// budget.
let geminiAuto: GeminiProvider | null = null
let geminiPaid: GeminiProvider | null = null
let geminiFree: GeminiProvider | null = null
let localSingleton: LocalProviderAdapter | null = null
let claudeCodeSingleton: ClaudeCodeProvider | null = null
let codexSingleton: CodexProvider | null = null
let openrouterSingleton: OpenRouterProvider | null = null
let initializing: Promise<void> | null = null

/**
 * Route every successful call's usage into the spend meter. Applied to each
 * singleton as it is built, so every caller — the chunk loop, a refusal
 * repair, a restore pass, a persona draft — is counted by the one hook,
 * rather than each call site remembering to report.
 *
 * The prototype method is looked up per call, not captured, so a test that
 * spies on a provider class after the singleton exists still intercepts it.
 * Metering must never fail a call that succeeded: an error recording spend
 * is logged and swallowed.
 */
function metered<T extends LLMProvider>(provider: T): T {
  provider.generate = async (req, opts) => {
    const proto = Object.getPrototypeOf(provider) as LLMProvider
    const res = await proto.generate.call(provider, req, opts)
    try {
      recordSpend(provider.name, req.model, res.usage)
    } catch (err) {
      console.warn('[spend] could not record a call:', err)
    }
    return res
  }
  return provider
}

async function fetchKeys(): Promise<CloudKeys> {
  try {
    const res = await fetch('/api/provider-keys')
    if (!res.ok) throw new Error(`GET /api/provider-keys failed: HTTP ${res.status}`)
    return (await res.json()) as CloudKeys
  } catch (err) {
    console.warn('[providers] Failed to load keys from server:', err)
    return {}
  }
}

/** Start fetching the SDK behind each configured key, so it is usually in
 *  place before the first call (see sdkLoader.ts). Deliberately not awaited:
 *  the keys must be known the moment they arrive, as they always were, or a
 *  card that checks for a key says it is missing while an SDK downloads. A
 *  provider whose SDK has not arrived yet loads it on its first call; a failed
 *  fetch here is retried then. */
function preloadSdksFor(keys: CloudKeys): void {
  const warn = (err: unknown) =>
    console.warn('[providers] Could not load a cloud SDK yet; it will load on first use:', err)
  if (keys.gemini || keys.geminiFallback) loadGeminiSdk().catch(warn)
  if (keys.openrouter) loadOpenAiSdk().catch(warn)
}

function rebuild(keys: CloudKeys): void {
  cloudKeys = keys
  vlog('refresh', {
    event: 'rebuild_singletons',
    haveGemini: !!keys.gemini,
    haveGeminiFallback: !!keys.geminiFallback,
  })
  geminiAuto = metered(new GeminiProvider({
    primaryKey: keys.gemini,
    fallbackKey: keys.geminiFallback ?? null,
    tier: 'auto',
  }))
  geminiPaid = metered(new GeminiProvider({
    primaryKey: keys.gemini,
    fallbackKey: null,
    tier: 'paid',
  }))
  geminiFree = metered(new GeminiProvider({
    primaryKey: undefined,
    fallbackKey: keys.geminiFallback ?? null,
    tier: 'free',
  }))
  localSingleton = metered(new LocalProviderAdapter())
  claudeCodeSingleton = metered(new ClaudeCodeProvider())
  codexSingleton = metered(new CodexProvider())
  openrouterSingleton = metered(new OpenRouterProvider({ apiKey: keys.openrouter }))
}

export async function ensureProvidersInitialized(): Promise<void> {
  if (cloudKeys) return
  if (initializing) return initializing
  initializing = (async () => {
    try {
      const keys = await fetchKeys()
      rebuild(keys)
      preloadSdksFor(keys)
    } finally {
      initializing = null
    }
  })()
  return initializing
}

/** v1.1.0 — broadcast event fired after `refreshProviders()` rebuilds the
 *  singletons. Listeners can react to the change (e.g. RefinementTool
 *  warns if a pipeline run is in progress and the active provider's key
 *  was just swapped). Detail includes which key slots changed so the UI
 *  can highlight specifically which providers were affected. */
export const PROVIDERS_CHANGED_EVENT = 'sbts:providers-changed'

export type ProvidersChangedDetail = {
  /** Which key slots flipped between configured / not configured. Empty
   *  on the first init (cloudKeys was null and is now set). */
  changedKeys: Array<keyof CloudKeys>
}

export async function refreshProviders(): Promise<void> {
  const previous = cloudKeys
  cloudKeys = null
  await ensureProvidersInitialized()
  if (typeof window !== 'undefined') {
    const next = cloudKeys as CloudKeys | null
    const changed: Array<keyof CloudKeys> = []
    if (previous && next) {
      for (const slot of ['gemini', 'geminiFallback', 'openrouter'] as const) {
        if (Boolean(previous[slot]) !== Boolean(next[slot]) || previous[slot] !== next[slot]) {
          changed.push(slot)
        }
      }
    }
    const detail: ProvidersChangedDetail = { changedKeys: changed }
    window.dispatchEvent(new CustomEvent(PROVIDERS_CHANGED_EVENT, { detail }))
  }
}

function geminiProvider(tier: GeminiTier = 'auto'): GeminiProvider {
  if (tier === 'paid') {
    if (!geminiPaid) geminiPaid = metered(new GeminiProvider({ tier: 'paid' }))
    return geminiPaid
  }
  if (tier === 'free') {
    if (!geminiFree) geminiFree = metered(new GeminiProvider({ tier: 'free' }))
    return geminiFree
  }
  if (!geminiAuto) geminiAuto = metered(new GeminiProvider({ tier: 'auto' }))
  return geminiAuto
}

function localProvider(): LocalProviderAdapter {
  if (!localSingleton) localSingleton = metered(new LocalProviderAdapter())
  return localSingleton
}

function claudeCodeProvider(): ClaudeCodeProvider {
  if (!claudeCodeSingleton) claudeCodeSingleton = metered(new ClaudeCodeProvider())
  return claudeCodeSingleton
}

function codexProvider(): CodexProvider {
  if (!codexSingleton) codexSingleton = metered(new CodexProvider())
  return codexSingleton
}

function openrouterProvider(): OpenRouterProvider {
  if (!openrouterSingleton) openrouterSingleton = metered(new OpenRouterProvider())
  return openrouterSingleton
}

/**
 * Resolve the provider for an explicit name. All four are wired today.
 */
export function getProvider(name: ProviderName): LLMProvider {
  switch (name) {
    case 'gemini':
      return geminiProvider()
    case 'local':
      return localProvider()
    case 'claudeCode':
      return claudeCodeProvider()
    case 'codex':
      return codexProvider()
    case 'openrouter':
      return openrouterProvider()
  }
}

/**
 * Tier-aware cloud-provider resolver. Used by the pipeline at run start so
 * a single ProviderSelectModal choice resolves through to the right
 * GeminiProvider singleton (paid vs free vs auto).
 */
export function getCloudProvider(
  name: 'gemini' | 'claudeCode' | 'codex' | 'openrouter',
  opts?: { geminiTier?: GeminiTier }
): LLMProvider {
  switch (name) {
    case 'gemini':
      return geminiProvider(opts?.geminiTier ?? 'auto')
    case 'claudeCode':
      return claudeCodeProvider()
    case 'codex':
      return codexProvider()
    case 'openrouter':
      return openrouterProvider()
    default:
      throw new Error(`Unknown cloud provider: ${String(name)}`)
  }
}

/** Resolve the provider matching the user's currently-selected provider id.
 *  Delegates to `getProvider()` so every provider ID routes to the correct
 *  singleton. Earlier versions of this
 *  function hard-coded Gemini for any non-local selection, which silently
 *  routed Claude- and OpenAI-configured users to Gemini regardless of their
 *  pick — a critical bug surfaced in the Phase H audit. */
export function getActiveProvider(): LLMProvider {
  return getProvider(getActiveProviderName())
}

/**
 * Whether the active provider can attempt a call. For Gemini, an API key
 * must be configured in the keystore. For local providers, we assume yes:
 * the user is expected to have started their local server, and a clear error
 * surfaces at call time if it is not reachable.
 *
 * A synchronous lookup against the cached provider singleton.
 * `ensureProvidersInitialized()` is invoked eagerly from `src/main.tsx`, so
 * by the time any UI component checks this post-mount the key (if any) has
 * been decrypted and slotted in.
 */
export function hasApiKey(): boolean {
  if (isLocalProvider()) return true
  return (getProvider('gemini') as GeminiProvider).hasKey()
}

export type { GeminiTier } from './gemini'

export function getActiveProviderName(): ProviderName {
  return isLocalProvider() ? 'local' : (getCurrentProviderId() as ProviderName)
}

export type {
  LLMProvider,
  GenerateRequest,
  GenerateResponse,
  Usage,
  GenerateOptions,
  ProviderName,
} from './llm'
