// What having an AI read each new session for Campaign Wrapped would cost now,
// and whose keys pay.

import { getClaudeFailsafeEnabled, getFailsafeTarget } from '../guardrails/claudeFailsafe.js'
import type { LiveRateResolver } from '../providers/liveRates.js'
import { getCloudProvider } from '../providers/providers/index.js'
import type { CloudProvider } from '../providers/profiles.js'
import type { GeminiTier } from '../../contracts/providers.js'
import type { RunSession } from '../routing/sessions.js'
import type { Payer, ReadingPrice } from '../../wrapped/readingYes.js'
import { asideRoute } from './askInParts.js'
import { resolveChosenRestoreTarget } from './restoreTarget.js'
import { estimateMomentsCost, onPaidKey, type Thinking } from './runEstimate.js'

/** What a typical evening of three hours comes to. */
export const SESSION_LETTERS = 150_000

export const hasPaidGemini = (): boolean => (getCloudProvider('gemini', { geminiTier: 'paid' }) as { hasKey?: () => boolean }).hasKey?.() ?? false

/** Who does what Claude declines, when the user has the failsafe on. */
const whoRepairs = () => (getClaudeFailsafeEnabled() ? resolveChosenRestoreTarget(getFailsafeTarget()) : null)

/** The key that is billed for what this AI can't do, if there is one. */
function repairPayer(provider: CloudProvider, tier?: GeminiTier): Payer | null {
  if (provider === 'gemini') return tier === 'free' && hasPaidGemini() ? 'gemini-repairs' : null
  if (provider !== 'claudeCode') return null
  const repair = whoRepairs()
  if (repair?.provider === 'gemini') return hasPaidGemini() ? 'gemini-repairs' : null
  return repair?.provider === 'openrouter' ? 'openrouter-repairs' : null
}

/** The same in a sentence, or '' when nobody is billed. */
export function repairSaid(provider: CloudProvider, tier?: GeminiTier): string {
  const payer = repairPayer(provider, tier)
  if (!payer) return ''
  if (provider === 'gemini') return "What the free key can't do goes to your paid one, which you pay for by use."
  return `What Claude declines goes to your ${payer === 'gemini-repairs' ? 'paid Gemini' : 'OpenRouter'} key, which you pay for by use.`
}

function payersOf(session: RunSession | null): Payer[] {
  const { route, local } = asideRoute(session)
  if (!session || local || !route.cloudProvider || route.cloudProvider === 'codex') return []
  if (route.cloudProvider === 'claudeCode' || (route.cloudProvider === 'gemini' && route.geminiTier === 'free' && !onPaidKey(session))) {
    const payer = repairPayer(route.cloudProvider, route.geminiTier)
    return payer ? [payer] : []
  }
  return [route.cloudProvider]
}

export const readingPrice = (session: RunSession | null, rates: LiveRateResolver | null, settings: Thinking): ReadingPrice => ({
  paidBy: payersOf(session),
  usd: (session && estimateMomentsCost(session, SESSION_LETTERS, rates, settings)?.totalDollars) ?? 0,
})
