// Another of the user's AIs, as a request names it.

import type { OtherAi } from '../../../../shared/contracts/madeWrapped.js'
import { ALL_CLOUD_KEY_OPTIONS } from '../../../../shared/engine/providers/cloudKeys.js'
import { isObject, isText } from './campaignSessions.js'

const MAX_MODEL = 200

/** Null where it is none. */
export function readOther(v: unknown): OtherAi | null {
  if (!isObject(v)) return null
  const { provider, geminiTier, model } = v
  const option = ALL_CLOUD_KEY_OPTIONS.find((o) => o.provider === provider && o.geminiTier === geminiTier)
  if (!option || (model !== undefined && !(isText(model) && model.length <= MAX_MODEL))) return null
  return { provider: option.provider, ...(option.geminiTier && { geminiTier: option.geminiTier }), ...(model !== undefined && { model }) }
}
