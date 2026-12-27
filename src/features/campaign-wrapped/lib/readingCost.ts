// What having an AI read sessions, or word the cards, costs: both are done by
// the AI chosen for Campaign Wrapped, or else by the one that writes the Extras.

import { buildLiveRateResolver, fetchConfiguredCloudKeyOptions, getOpenRouterCatalogue, isLocalProvider } from '@/features/providers'
import { autoResolveSession, sessionOn, wrappedSession } from '@/features/routing'
import type { RunSession } from '@shared/engine/routing/sessions'
import { apiJson } from '@shared/engine/platform/apiClient'
import { getProvidersSummary } from '@shared/engine/providers/providerSettings'
import { ensureProvidersInitialized } from '@shared/engine/providers/providers/index'
import type { OtherAi } from '@shared/contracts/madeWrapped'
import { readingPrice, repairSaid } from '@shared/engine/pipeline/readingPrice'
import { estimateMomentsCost } from '@shared/engine/pipeline/runEstimate'
import type { ReadingPrice } from '@shared/wrapped/readingYes'

/** `session`: reading each new one, by itself. */
export type PaidWork = 'reading' | 'wording' | 'session'
const SAID: Record<PaidWork, { free: string; plan: string }> = {
  reading: { free: 'A small model may miss things.', plan: 'about as much as writing the quotes and moments of what it reads again' },
  session: { free: 'A small model may miss things.', plan: "about as much each time as writing that session's quotes and moments again" },
  wording: { free: 'A small model may not be very funny.', plan: 'very little' },
}
const PLANS: Record<string, string> = { claudeCode: 'Claude plan through Claude Code', codex: 'ChatGPT plan through Codex' }
const NAMES: Record<string, string> = { claudeCode: 'Claude Code', codex: 'Codex', gemini: 'Gemini', openrouter: 'OpenRouter' }
const KEYS: Record<string, string> = { gemini: 'Gemini on your paid key', openrouter: 'OpenRouter on your API key' }

/** `price`: what a yes to reading each new session is about. `gone`:
 *  the AI chosen for Campaign Wrapped, when it is not connected. */
export type ReadingCost = { ready: boolean; said: string; price: ReadingPrice; gone?: string }
const FREE: ReadingPrice = { paidBy: [], usd: 0 }
const NONE: ReadingCost = { ready: false, said: 'It needs an AI, and none is set up yet.', price: FREE }

export async function readingCost(letters: number, work: PaidWork = 'reading', other?: OtherAi): Promise<ReadingCost> {
  // What can't be looked up is not taken for "none chosen": that one may cost.
  const own = other ? null : await wrappedSession().catch(() => 'unknown' as const)
  if (own === 'unknown') return NONE
  return costOn(own, letters, work, other)
}

async function costOn(own: RunSession | null, letters: number, work: PaidWork, other?: OtherAi): Promise<ReadingCost> {
  const { free, plan } = SAID[work]
  const onThisComputer = { ready: true, said: `It runs on your own computer, so it costs nothing. ${free}`, price: FREE }
  if (!own && !other && isLocalProvider()) return onThisComputer
  const session = own ?? (await (other ? sessionOn(other) : autoResolveSession({ dryRun: true })).catch(() => null))
  if (!session) return NONE
  const { cloudProvider, geminiTier, model, phaseTarget } = session.phases.phase4
  if (phaseTarget.target === 'local') return onThisComputer
  if (own && !(await fetchConfiguredCloudKeyOptions().catch(() => [])).some((o) => o.provider === cloudProvider && (geminiTier !== 'free' && geminiTier !== 'paid' || o.geminiTier === geminiTier))) {
    return { ...NONE, gone: NAMES[cloudProvider ?? ''] ?? 'an AI' }
  }
  const rates = await getOpenRouterCatalogue().then((r) => buildLiveRateResolver(r.models), () => null)
  // Which key is billed for what the AI declines is asked of the keys.
  await ensureProvidersInitialized()
  // How long the AI thinks is a setting, and part of the price.
  const settings = await apiJson<Record<string, unknown>>('/api/settings', { errorMode: 'status' }).catch(() => ({}))
  const price = readingPrice(session, rates, settings)
  // What another key does and is paid for by use, where one is.
  const repairs = (cloudProvider && repairSaid(cloudProvider, geminiTier)) || ''
  const saying = (said: string) => ({ ready: true, said: [said, repairs].filter(Boolean).join(' '), price })
  if (cloudProvider && PLANS[cloudProvider]) {
    const named = model && model !== 'default' ? ` (${model})` : ''
    const { signedIn } = await getProvidersSummary().catch(() => ({ signedIn: undefined }))
    if (!signedIn?.some((slot) => slot === cloudProvider)) {
      return saying(`It uses ${NAMES[cloudProvider]}${named}, which is not signed in with a plan, so this may stop, or be charged by use.`)
    }
    return saying(`It uses your ${PLANS[cloudProvider]}${named}, ${plan}.`)
  }
  if (!price.paidBy.includes(cloudProvider as 'gemini')) {
    return saying('It uses your free Gemini key, which costs nothing.')
  }
  const dollars = estimateMomentsCost(session, letters, rates, settings)?.totalDollars ?? 0
  return { ready: true, said: `It uses ${KEYS[cloudProvider ?? ''] ?? 'an API key'}${model ? ` (${model})` : ''}, and costs about $${Math.max(0.01, dollars).toFixed(2)}${work === 'session' ? ' for a session of three hours' : ''}.`, price }
}
