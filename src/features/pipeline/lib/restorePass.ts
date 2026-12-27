// Layer-2 explicit-content failsafe: a post-hoc Gemini "restore" pass.
//
// When a Claude Code chronicle is suspected of having sanitised mature
// content, this reconciles it against the raw grounded transcript using
// Gemini (permissive, BLOCK_NONE) and returns a corrected chronicle — plus a
// re-extraction of the extras (quotes / jests / gore) straight from the
// transcript. Single Gemini call each: Gemini's large context holds the whole
// transcript, so we sidestep the transcript↔chronicle chunk-alignment problem.
//
// Results are returned for the UI to present for review (Replace / Discard) —
// never auto-applied — which also covers the case where a very long chronicle
// would exceed the output cap and come back truncated.

import { withoutNeverShown } from '@shared/lib/neverShown'
import { stripTableLaughed } from '@shared/contracts/transcriptMarkers'
import { savedHumourTaste } from '@shared/engine/pipeline/runSettings'
import { MAX_OUTPUT_TOKENS } from '@shared/engine/providers/constants'
import { getCloudProvider } from '@shared/engine/providers/providers/index'
import { meetSpeakers } from '@shared/engine/providers/speakerNames'
import { resolveRestoreTarget, restoreAvailable } from '@shared/engine/pipeline/restoreTarget'
import { hasPaidGemini } from '@shared/engine/pipeline/readingPrice'
import { phase4Extras, restoreChronicleParts } from '@shared/engine/pipeline/prompts'
import { lineChecker, readMoments } from '@shared/engine/pipeline/momentLines'
import { normalizeQuotes } from '@shared/engine/pipeline/quotes'
import type { ExtrasOutput } from '@shared/engine/pipeline/types'

/** True iff ANY configured provider can run the restore pass. Named for
 *  Gemini historically, when Gemini was the only one that could. */
export function geminiAvailableForRestore(prefer: 'gemini' | 'openrouter' = 'gemini'): boolean {
  return restoreAvailable(prefer)
}

/** Which AI a restore goes to, and who charges for it. */
export function restoreBy(): { name: string; pays: string } {
  const router = resolveRestoreTarget('pass')?.provider === 'openrouter'
  const charging = router ? 'OpenRouter charges your API key' : hasPaidGemini() && 'Google charges your paid key'
  return {
    name: router ? 'DeepSeek V4 Pro' : 'Gemini Pro',
    pays: charging ? `${charging} for it, more than for the rest of the chronicle.` : 'No extra bill.',
  }
}

export async function runChronicleRestore(args: {
  groundedTranscript: string
  chronicle: string
  signal?: AbortSignal
  /** Which provider a routing preset would rather repair with. */
  prefer?: 'gemini' | 'openrouter'
}): Promise<string> {
  const target = resolveRestoreTarget('pass', args.prefer ?? 'gemini')
  if (!target) throw new Error('No provider configured that can run a restore pass.')
  const gem = getCloudProvider(target.provider, { geminiTier: 'auto' })
  await meetSpeakers(args.groundedTranscript)
  const parts = restoreChronicleParts({
    transcript: stripTableLaughed(args.groundedTranscript),
    chronicle: args.chronicle,
  })
  const res = await gem.generate(
    {
      systemPrompt: parts.systemPrompt,
      userPrompt: parts.userPrompt,
      model: target.model,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      safetyMode: 'permissive',
      responseFormat: 'text',
    },
    { signal: args.signal, contextLabel: `Restore — chronicle [${target.label}]` },
  )
  return withoutNeverShown(res.text)
}

export async function runExtrasRestore(args: {
  groundedTranscript: string
  /** Canonical lore, so a restore attributes moments to the same names the
   *  rest of the run used. Optional: a restore is a salvage path and must
   *  still work for a caller that has no lore to hand. */
  kbConcat?: string
  signal?: AbortSignal
  prefer?: 'gemini' | 'openrouter'
}): Promise<ExtrasOutput | null> {
  const target = resolveRestoreTarget('pass', args.prefer ?? 'gemini')
  if (!target) throw new Error('No provider configured that can run a restore pass.')
  const gem = getCloudProvider(target.provider, { geminiTier: 'auto' })
  await meetSpeakers(args.groundedTranscript)
  // Re-extract from the whole transcript in one pass (Gemini's large context).
  const humour = await savedHumourTaste()
  const userPrompt = phase4Extras({
    humour,
    groundedChunk: stripTableLaughed(args.groundedTranscript),
    dmAnswers: {},
    kbConcat: args.kbConcat ?? '',
    index: 0,
    total: 1,
  })
  const res = await gem.generate(
    {
      systemPrompt: '',
      userPrompt,
      model: target.model,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      safetyMode: 'permissive',
      responseFormat: 'json',
    },
    { signal: args.signal, contextLabel: `Restore — extras [${target.label}]` },
  )
  return parseExtras(res.text, args.groundedTranscript)
}

/** Tolerant JSON-object parse → ExtrasOutput. Returns null if unusable.
 *  `source` is the text the model read, which the spoken lines are checked
 *  against. */
export function parseExtras(raw: string, source: string): ExtrasOutput | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const p = parsed as Record<string, unknown>
  return { ...readMoments(p, lineChecker(source)), quotes: normalizeQuotes(p.quotes) }
}
