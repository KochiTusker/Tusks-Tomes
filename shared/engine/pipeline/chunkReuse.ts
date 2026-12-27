// "Skip unchanged chunks": before a chunk's request goes to the model, look
// for a reply saved for that exact request on an earlier run, and use it.
//
// The rule for when a reply may be reused lives in one place, the request
// key (shared/contracts/chunkReplies.ts): every byte the model would see, the
// connection and the model. So a chunk is re-run when its own text changed,
// or when something it reads changed (the audit reads the grounded chunk,
// each chronicle chunk reads the previous one's ending), and reused otherwise.
//
// The switch is put in force by fetchRunSettings (runSettings.ts), the one
// place every surface that starts a run reads its settings, the same way the
// run's spending limit is. Every failure here (the server is unreachable, a
// file is unreadable) means "ask the model", never a failed run.

import { apiJson } from '../platform/apiClient.js'
import {
  chunkReplyKey,
  MAX_CHUNK_REPLY_CHARS,
  type ChunkRepliesSummary,
} from '../../contracts/chunkReplies.js'
import type { GenerateRequest, LLMProvider } from '../providers/providers/llm.js'
import { detectRefusal } from './refusalDetection.js'
import { tryParseJson } from './jsonExtract.js'
import { appFetch } from '../platform/runContext.js'

const BASE = '/api/chunk-replies'

/** The key for a request as it is about to be sent to `provider`. A local
 *  runner is told apart by its address as well as its name, since every local
 *  runner is called "local" and two of them can serve a model of one name. */
export function keyForRequest(provider: LLMProvider, req: GenerateRequest): string {
  const address = (provider as { baseUrl?: unknown }).baseUrl
  return chunkReplyKey({
    provider: typeof address === 'string' ? `${provider.name} ${address}` : provider.name,
    model: req.model,
    systemPrompt: req.systemPrompt,
    cacheablePrefix: req.cacheablePrefix,
    userPrompt: req.userPrompt,
    maxOutputTokens: req.maxOutputTokens,
    temperature: req.temperature,
    responseFormat: req.responseFormat,
    safetyMode: req.safetyMode,
    thinkingBudget: req.thinkingBudget,
  })
}

/** Whether a reply is worth keeping: a JSON phase's reply must parse, and no
 *  reply may read as a refusal or a dropped chunk, whichever connection gave it.
 *  A reply that is not kept is simply asked for again next time. */
export function isReusableReply(text: string, req: GenerateRequest, expectJson?: '[' | '{'): boolean {
  if (detectRefusal(text, req.userPrompt?.length, { expectJson }).refused) return false
  return !expectJson || tryParseJson<unknown>(text, expectJson) !== null
}

/** The reply saved for this key, or null (none saved, or it can't be read). */
export async function findSavedReply(key: string): Promise<string | null> {
  try {
    const res = await appFetch(`${BASE}/${key}`)
    if (!res.ok) return null
    const body = (await res.json()) as { text?: unknown }
    return typeof body.text === 'string' && body.text.length > 0 ? body.text : null
  } catch {
    return null
  }
}

/** Save a reply for a later run. A failed save is logged, never thrown: the
 *  run already has its reply, and only a future re-run would miss it. */
export async function saveReply(key: string, text: string): Promise<void> {
  if (!text || text.length > MAX_CHUNK_REPLY_CHARS) return
  try {
    const res = await appFetch(`${BASE}/${key}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
    if (!res.ok) console.warn(`[chunkReuse] saving a reply failed: HTTP ${res.status}`)
  } catch (err) {
    console.warn('[chunkReuse] saving a reply failed:', err)
  }
}

/** How many replies are saved, for Settings. */
export function savedRepliesSummary(): Promise<ChunkRepliesSummary> {
  return apiJson<ChunkRepliesSummary>(BASE, { errorMode: 'json' })
}

/** Forget every saved reply, so the next run asks the model for everything. */
export async function clearSavedReplies(): Promise<number> {
  const body = await apiJson<{ cleared: number }>(BASE, { method: 'DELETE', errorMode: 'json' })
  return body.cleared
}
