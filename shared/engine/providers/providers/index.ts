// Provider registry. Pipeline phases call `getActiveProvider()` to obtain
// the LLMProvider matching the user's current selection (cloud Gemini /
// Claude Code / Codex / OpenRouter / local backend) and invoke `provider.generate(...)`.
//
// Cloud-provider keys come from the encrypted server-side keystore (Step 6).
// Call `ensureProvidersInitialized()` before the first run; subsequent
// `getActiveProvider()` calls return the cached singleton bound to those
// keys. After the user edits a key, call `refreshProviders()` to re-read.

import { ClaudeCodeProvider } from './claudeCode.js'
import { CodexProvider } from './codex.js'
import { GeminiProvider, type GeminiTier } from './gemini.js'
import { LocalProviderAdapter } from './localAdapter.js'
import { LocalInstanceProvider } from './localInstance.js'
import { OpenRouterProvider } from './openrouter.js'
import { getCurrentProviderId, isLocalProvider } from './settings.js'
import { loadGeminiSdk, loadOpenAiSdk } from './sdkLoader.js'
// Re-exported for the pipeline goldens, which load both SDKs before their
// fake clock starts and reach the registry through this file.
export { loadGeminiSdk, loadOpenAiSdk }
import type { GenerateOptions, GenerateRequest, GenerateResponse, LLMProvider, ProviderName, Usage } from './llm.js'
import { withoutPeople } from '../speakerNames.js'
import { modelInstead } from './goneModel.js'
import { chargeBehind } from './shared.js'
import { assertWithinRunCap, recordSpend } from '../spendMeter.js'
import { NEVER_WRITTEN } from '../../../lib/neverShown.js'
import { MODEL_REPLACED_EVENT, type ModelReplaced } from '../../platform/runEvents.js'
import { announce, appFetch, currentRunContext, perRun, runLog } from '../../platform/runContext.js'

type CloudKeys = {
  gemini?: string
  geminiFallback?: string
  openrouter?: string
}

/** One run's keys and providers. The providers hold its pacing and rate-limit
 *  state, so these are per run too. */
type Registry = {
  cloudKeys: CloudKeys | null
  // One Gemini instance per tier. The 'auto' instance has both keys and
  // auto-fails over; the 'paid' / 'free' instances are locked to a single
  // key so the user's explicit choice can never silently spend the wrong
  // budget.
  geminiAuto: GeminiProvider | null
  geminiPaid: GeminiProvider | null
  geminiFree: GeminiProvider | null
  local: LocalProviderAdapter | null
  claudeCode: ClaudeCodeProvider | null
  codex: CodexProvider | null
  openrouter: OpenRouterProvider | null
  initializing: Promise<void> | null
  /** The models found gone, and what answers for each. Asked again with new
   *  keys, which may still have them. */
  standIns: Map<string, { to: string; until: number }>
}

const registry = perRun<Registry>(() => ({
  cloudKeys: null,
  geminiAuto: null,
  geminiPaid: null,
  geminiFree: null,
  local: null,
  claudeCode: null,
  codex: null,
  openrouter: null,
  initializing: null,
  standIns: new Map(),
}))

/** How long a model found gone is taken to be gone, before it is tried again. */
const GONE_FOR_MS = 30 * 60_000

type Ask = (req: GenerateRequest, opts?: GenerateOptions) => Promise<GenerateResponse>

/** Ask the model a step is set to; when it is no longer offered, ask the one
 *  Tomes would pick for its size, once, and say so when that one answers. */
async function askOrStandIn(
  provider: LLMProvider,
  ask: Ask,
  req: GenerateRequest,
  opts?: GenerateOptions,
): Promise<GenerateResponse> {
  const key = `${provider.name} ${req.model}`
  // A prefix cache belongs to the model it was made for.
  const askInstead = (model: string) => ask({ ...req, model }, { ...opts, cachedContentHandle: undefined })
  const { standIns } = registry.get()
  const known = standIns.get(key)
  if (known && known.until > Date.now()) return askInstead(known.to)
  try {
    return await ask(req, opts)
  } catch (err) {
    if (opts?.signal?.aborted) throw err
    const to = await modelInstead(provider, req.model, err)
    if (!to) throw err
    const res = await askInstead(to)
    standIns.set(key, { to, until: Date.now() + GONE_FOR_MS })
    const detail: ModelReplaced = { from: req.model, to }
    runLog('provider', { event: 'model_replaced', provider: provider.name, ...detail })
    announce(MODEL_REPLACED_EVENT, detail)
    return res
  }
}

/**
 * Route every successful call's usage, phase and wall time into the spend
 * meter. Applied to each singleton as it is built, so every caller — the
 * chunk loop, a refusal repair, a restore pass, a persona draft — is
 * counted by the one hook,
 * rather than each call site remembering to report.
 *
 * The prototype method is looked up per call, not captured, so a test that
 * spies on a provider class after the singleton exists still intercepts it.
 * It also puts NEVER_WRITTEN on every request, last, where neither a prompt nor
 * a persona can come after it, and tells the AI who speaks by character, never
 * by player or Discord name (speakerNames.ts), for the prefix cache too.
 *
 * Metering must never fail a call that succeeded: an error recording spend
 * is logged and swallowed.
 */
function metered<T extends LLMProvider>(provider: T): T {
  const ask: Ask = async (req, opts) => {
    const proto = Object.getPrototypeOf(provider) as LLMProvider
    const ready = currentRunContext().beforeCall
    if (ready) await ready()
    // Before the call, so a run past its limit spends nothing more.
    assertWithinRunCap(provider.name)
    const started = Date.now()
    const record = (usage: Usage) => {
      try {
        recordSpend(provider.name, req.model, usage, { label: opts?.contextLabel, ms: Date.now() - started })
      } catch (err) {
        console.warn('[spend] could not record a call:', err)
      }
    }
    try {
      const { req: told, putBack } = await withoutPeople(req)
      const res = await proto.generate.call(provider, { ...told, userPrompt: `${told.userPrompt}\n\n${NEVER_WRITTEN}` }, opts)
      record(res.usage)
      return { ...res, text: putBack(res.text) }
    } catch (err) {
      const usage = chargeBehind(err)
      if (usage) record(usage)
      throw err
    }
  }
  provider.generate = (req, opts) => askOrStandIn(provider, ask, req, opts)
  // What a prefix cache holds has to be what the requests after it leave out.
  const { createPrefixCache } = provider
  if (createPrefixCache) provider.createPrefixCache = async (req) => createPrefixCache.call(provider, (await withoutPeople(req)).req)
  return provider
}

async function fetchKeys(): Promise<CloudKeys> {
  try {
    const res = await appFetch('/api/provider-keys')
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

function rebuild(own: Registry, keys: CloudKeys): void {
  own.cloudKeys = keys
  own.standIns.clear()
  runLog('refresh', {
    event: 'rebuild_singletons',
    haveGemini: !!keys.gemini,
    haveGeminiFallback: !!keys.geminiFallback,
  })
  own.geminiAuto = metered(new GeminiProvider({
    primaryKey: keys.gemini,
    fallbackKey: keys.geminiFallback ?? null,
    tier: 'auto',
  }))
  own.geminiPaid = metered(new GeminiProvider({
    primaryKey: keys.gemini,
    fallbackKey: null,
    tier: 'paid',
  }))
  own.geminiFree = metered(new GeminiProvider({
    primaryKey: undefined,
    fallbackKey: keys.geminiFallback ?? null,
    tier: 'free',
  }))
  own.local = metered(new LocalProviderAdapter())
  own.claudeCode = metered(new ClaudeCodeProvider())
  own.codex = metered(new CodexProvider())
  own.openrouter = metered(new OpenRouterProvider({ apiKey: keys.openrouter }))
}

export async function ensureProvidersInitialized(): Promise<void> {
  const own = registry.get()
  if (own.cloudKeys) return
  if (own.initializing) return own.initializing
  own.initializing = (async () => {
    try {
      const keys = await fetchKeys()
      rebuild(own, keys)
      preloadSdksFor(keys)
    } finally {
      own.initializing = null
    }
  })()
  return own.initializing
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
  const own = registry.get()
  const previous = own.cloudKeys
  own.cloudKeys = null
  await ensureProvidersInitialized()
  const next = own.cloudKeys as CloudKeys | null
  const changed: Array<keyof CloudKeys> = []
  if (previous && next) {
    for (const slot of ['gemini', 'geminiFallback', 'openrouter'] as const) {
      if (Boolean(previous[slot]) !== Boolean(next[slot]) || previous[slot] !== next[slot]) {
        changed.push(slot)
      }
    }
  }
  const detail: ProvidersChangedDetail = { changedKeys: changed }
  announce(PROVIDERS_CHANGED_EVENT, detail)
}

function geminiProvider(tier: GeminiTier = 'auto'): GeminiProvider {
  const own = registry.get()
  if (tier === 'paid') {
    if (!own.geminiPaid) own.geminiPaid = metered(new GeminiProvider({ tier: 'paid' }))
    return own.geminiPaid
  }
  if (tier === 'free') {
    if (!own.geminiFree) own.geminiFree = metered(new GeminiProvider({ tier: 'free' }))
    return own.geminiFree
  }
  if (!own.geminiAuto) own.geminiAuto = metered(new GeminiProvider({ tier: 'auto' }))
  return own.geminiAuto
}

function localProvider(): LocalProviderAdapter {
  const own = registry.get()
  if (!own.local) own.local = metered(new LocalProviderAdapter())
  return own.local
}

/** A provider for one phase routed to a local runner (Settings → per-phase
 *  routing). Built per run rather than kept as a singleton, because each
 *  phase can name its own runner and model, and metered like every other
 *  provider so those calls reach the spend meter too. */
export function localInstanceProvider(opts: { baseUrl: string; modelId: string }): LocalInstanceProvider {
  return metered(new LocalInstanceProvider(opts))
}

function claudeCodeProvider(): ClaudeCodeProvider {
  const own = registry.get()
  if (!own.claudeCode) own.claudeCode = metered(new ClaudeCodeProvider())
  return own.claudeCode
}

function codexProvider(): CodexProvider {
  const own = registry.get()
  if (!own.codex) own.codex = metered(new CodexProvider())
  return own.codex
}

function openrouterProvider(): OpenRouterProvider {
  const own = registry.get()
  if (!own.openrouter) own.openrouter = metered(new OpenRouterProvider())
  return own.openrouter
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

export type { GeminiTier } from './gemini.js'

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
} from './llm.js'
