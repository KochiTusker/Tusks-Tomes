// What answers when the model a step is set to is no longer offered: the
// connection's own list is read again, and the model Tomes would pick for that
// size answers instead. The saved choice stays as it is, so the app says which
// model answered rather than changing a setting.

import {
  GEMINI_FLASH,
  GEMINI_FLASH_LITE,
  GEMINI_PRO,
  OPENROUTER_DEEPSEEK_V4_PRO,
  OPENROUTER_GPT_OSS_120B,
} from '../../../models/catalogue.js'
import {
  classifyGeminiTier,
  geminiVersionOf,
  isSpecialtyGeminiModel,
  type GeminiModelTier,
} from '../../../models/geminiTier.js'
import { getOpenRouterCatalogue, isTextPipelineModel } from '../openrouterModelsClient.js'
import type { LLMProvider } from './llm.js'

const GEMINI_OF_SIZE: Record<GeminiModelTier, string> = {
  'pro-plus': GEMINI_PRO,
  pro: GEMINI_PRO,
  flash: GEMINI_FLASH,
  'flash-lite': GEMINI_FLASH_LITE,
  other: GEMINI_FLASH,
}

const SMALL_RE = /(?:^|[-/.])(?:flash|lite|mini|nano|haiku|small|fast|lightning|tiny|air|\d{1,2}b)(?:[-:.]|$)/
const FREE = ':free'

/** Every message in an error, however many labels it has been wrapped in. */
function saidBy(err: unknown): { text: string; status?: number } {
  const lines: string[] = []
  let status: number | undefined
  for (let e = err; e instanceof Error; e = e.cause) {
    lines.push(e.message)
    status ??= (e as { status?: number }).status
  }
  return { text: lines.join('\n'), status }
}

/** Google's two answers for a model a key can't use: never heard of, or closed
 *  to keys that had not used it before. A prefix cache that ran out is also a
 *  404, and is not about the model. */
function geminiSaysGone(err: unknown): boolean {
  const { text } = saidBy(err)
  return /no longer available|models\/\S+ is not found/i.test(text) && !/cachedContent/i.test(text)
}

/** OpenRouter's answers for a name it can't serve. One of them, "no endpoints
 *  found matching your data policy", is about a model that exists, so the list
 *  has the last word. */
function openRouterMayBeGone(err: unknown): boolean {
  const { text, status } = saidBy(err)
  if (/data policy/i.test(text)) return false
  return status === 404 || (status === 400 && /not a valid model/i.test(text))
}

const newestGemini = (ids: string[], prefix = ''): string | undefined =>
  ids
    .filter((id) => geminiVersionOf(id.slice(prefix.length)) > 0)
    .sort((a, b) => geminiVersionOf(b) - geminiVersionOf(a) || a.length - b.length)[0]

/** The default of the gone model's size, or else the newest of that size. */
function geminiOfSize(gone: string, listed: string[], prefix = ''): string | null {
  const size = classifyGeminiTier(gone)
  const usual = prefix + GEMINI_OF_SIZE[size]
  const others = listed.filter((id) => id !== gone)
  if (others.includes(usual)) return usual
  const sameSize = others.filter((id) => id.startsWith(`${prefix}gemini-`) && classifyGeminiTier(id) === size && !isSpecialtyGeminiModel(id))
  return newestGemini(sameSize, prefix) ?? null
}

async function insteadOfGemini(gone: string, provider: LLMProvider): Promise<string | null> {
  const found = geminiOfSize(gone, await provider.listModels())
  if (found) return found
  // The list could not be read, or holds nothing of the size.
  const usual = GEMINI_OF_SIZE[classifyGeminiTier(gone)]
  return usual === gone ? null : usual
}

async function insteadOfOpenRouter(gone: string): Promise<string | null> {
  const { models, error } = await getOpenRouterCatalogue({ force: true })
  if (error || models.length === 0 || models.some((m) => m.id === gone)) return null
  const listed = models.filter(isTextPipelineModel).map((m) => m.id)
  const usual = SMALL_RE.test(gone)
    ? [OPENROUTER_GPT_OSS_120B, OPENROUTER_DEEPSEEK_V4_PRO]
    : [OPENROUTER_DEEPSEEK_V4_PRO, OPENROUTER_GPT_OSS_120B]
  // Somebody on a free model did not agree to pay for another.
  if (gone.endsWith(FREE)) return usual.map((id) => id + FREE).find((id) => listed.includes(id)) ?? null
  const google = 'google/'
  const ofGoogle = gone.replace(/^~/, '').startsWith(google)
    ? geminiOfSize(gone, listed.filter((id) => !id.endsWith(FREE)), google)
    : null
  return ofGoogle ?? usual.find((id) => listed.includes(id)) ?? null
}

/** The model to ask instead, when `err` says that `model` is gone; null when
 *  it says anything else, or nothing fitting is offered. */
export async function modelInstead(provider: LLMProvider, model: string, err: unknown): Promise<string | null> {
  if (provider.name === 'gemini') return geminiSaysGone(err) ? insteadOfGemini(model, provider) : null
  if (provider.name === 'openrouter') return openRouterMayBeGone(err) ? insteadOfOpenRouter(model) : null
  return null
}
