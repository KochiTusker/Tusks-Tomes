import { type GeminiTier, isLocalProvider } from '@/features/providers'
import { chunkText } from '../chunker'
import { tryParseJson } from '../jsonExtract'
import { kbForPhase } from '@/features/lore'
import type { CloudProvider } from '@/features/providers'
import type { PhaseTarget } from '@/features/routing'
import { phase4CurateExtras, phase4CurateExtrasLocal, phase4Extras, phase4ExtrasLocal } from '../prompts'
import { MIN_ENTRIES_TO_CURATE, applyCuration, countExtras, formatExtrasForCuration } from '../extrasCuration'
import { appendNovelQuotes, normalizeQuotes } from '../quotes'
import type { DMAnswers, ExtrasCategory, ExtrasOutput, KBDocument, PhaseId } from '@/features/pipeline/lib/types'
import { buildKbConcat } from '../buildKbConcat'
import { stripTranscriptMarkers } from '@shared/contracts/transcriptMarkers'
import { extrasMargins, findReactionHints, formatReactionHints } from '../extrasContext'
import { chunkedGenerate } from '../chunkedGenerate'
import { chunkSizeForPhase, resolvePhaseModel } from '../phaseModel'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents'
import type { PipelineCallbacks } from '../pipelineEvents'
import { resolveThinkingBudget } from '../thinkingBudget'

export async function runPhase4(args: {
  groundedTranscript: string
  dmAnswers: DMAnswers
  callbacks: PipelineCallbacks
  startChunkIndex?: number
  priorExtras?: ExtrasOutput
  model?: string
  phaseTarget?: PhaseTarget
  cloudProvider?: CloudProvider
  geminiTier?: GeminiTier
  geminiPaidOnlyModels?: string[]
  allPhasesFast?: boolean
  /** Resume-only chunk-size override. See runPhase1's doc. */
  chunkSizeChars?: number
  safetyMultiplier?: number | (() => number)
  /** Stage 4: per-phase thinking-budget override. true = thinking on
   *  (slower + better extraction quality, ~3× output token cost),
   *  false = thinking off (cheaper), undefined = legacy default. */
  thinkingOn?: boolean
  /** Reforge-only: what `groundedTranscript` actually IS. 'chronicle' tells the
   *  cloud extras prompt it's reading finished narrative prose (cheaper, lossier
   *  source) rather than a bracketed transcript. Default 'transcript'. */
  extrasSourceKind?: 'transcript' | 'chronicle'
  /** settings.reassembleQuotes (default false). Lets the cloud extras prompt
   *  rejoin Whisper's ~2s fragments into complete sentences instead of quoting
   *  them raw. Ignored by the local prompt variant. */
  reassembleQuotes?: boolean
  /** Reforge-only: which lists to extract. Absent = all three. A category not
   *  asked for stays empty even if the model fills it anyway, so the caller
   *  can keep its earlier copy of that list without a stray merge. */
  categories?: readonly ExtrasCategory[]
  /** The user's own rough notes on moments they found funny. Sent to every
   *  chunk as steering, and to the final curation pass as must-keeps. */
  funnyMoments?: string
  kb: KBDocument[]
}): Promise<ExtrasOutput> {
  const { groundedTranscript, dmAnswers, kb, callbacks, categories } = args
  const phase: PhaseId = 'phase4_extras'
  const wants = (c: ExtrasCategory) => !categories || categories.includes(c)
  // Extras attributes each quote/jest/gore beat to a character by name, so it
  // needs the same canonical spellings the rest of the run is held to.
  const kbConcat = kbForPhase(phase, buildKbConcat(kb)).text
  const phase4ChunkSize =
    args.chunkSizeChars ??
    chunkSizeForPhase({
      phase: 'p4',
      cloudProvider: args.cloudProvider,
      geminiTier: args.geminiTier,
      phaseTarget: args.phaseTarget,
      model: resolvePhaseModel(args.model, 'pro'),
      allPhasesFast: args.allPhasesFast,
    })
  const chunks = chunkText(groundedTranscript, phase4ChunkSize)

  const startIdx = args.startChunkIndex ?? 0
  callbacks.onEvent({
    type: 'phase_start',
    phase,
    totalChunks: chunks.length,
    startChunkIndex: startIdx,
    chunkSizeChars: phase4ChunkSize,
  })

  const accumulated: ExtrasOutput = args.priorExtras
    ? {
        jests: [...args.priorExtras.jests],
        gore: [...args.priorExtras.gore],
        quotes: [...args.priorExtras.quotes],
      }
    : { jests: [], gore: [], quotes: [] }

  const local = isLocalProvider()
  /** One prompt for the span chunks[from..to] (`from < to` only for a fused
   *  retry). The margins and reaction hints come from the same chunk array,
   *  so a resumed run that restores its chunk boundaries gets the same ones. */
  const buildPrompt = (text: string, from: number, to: number, total: number) => {
    const { before, after } = extrasMargins(chunks, from, to)
    const promptArgs = {
      groundedChunk: text,
      dmAnswers,
      kbConcat,
      index: to,
      total,
      contextBefore: before || undefined,
      contextAfter: after || undefined,
      reactionHints: formatReactionHints(findReactionHints(text, before)) || undefined,
      funnyMoments: args.funnyMoments?.trim() || undefined,
      categories,
    }
    const phaseIsLocal = local || args.phaseTarget?.target === 'local'
    const userPrompt = phaseIsLocal
      ? phase4ExtrasLocal(promptArgs)
      : phase4Extras({
          ...promptArgs,
          sourceKind: args.extrasSourceKind,
          reassemble: args.reassembleQuotes,
        })
    return { systemPrompt: '', userPrompt }
  }
  await chunkedGenerate({
    chunks,
    startChunkIndex: startIdx,
    tier: 'pro',
    modelOverride: args.model,
    phaseTarget: args.phaseTarget,
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    geminiPaidOnlyModels: args.geminiPaidOnlyModels,
    // Extras (quotes / jests / gore) is JSON-shaped per chunk. A blocked
    // chunk becomes an empty extras object — the other chunks still produce
    // their share. The skipText must parse as a valid Phase 4 payload so
    // tryParseJson<ExtrasOutput> in onChunkDone returns a usable object.
    softSkipOnProhibitedContent: true,
    skipText: () => '{"jests":[],"gore":[],"quotes":[]}',
    // JSON phase: an unrepaired Claude refusal becomes a valid empty extras
    // object (no inline banner). chunks here ARE the grounded spans, so the
    // default sourceSpan is correct; record the size for a faithful repair.
    refusalMarker: () => '{"jests":[],"gore":[],"quotes":[]}',
    expectJson: '{',
    chunkSizeChars: phase4ChunkSize,
    buildRequest: (chunk, index, total) => buildPrompt(chunk, index, index, total),
    // Layer B fusion fallback — see runPhase2 for the design notes. Phase 4
    // dedup happens in onChunkDone below (quote: speaker+line; jest/gore:
    // exact-text). Chunk 0 returns null → fall through to soft-skip.
    buildFusedRequestOnBlock: (index, total) => {
      if (index === 0) return null
      return buildPrompt(chunks[index - 1] + '\n\n' + chunks[index], index - 1, index, total)
    },
    onChunkDone: (absoluteIndex, text) => {
      const parsed = tryParseJson<ExtrasOutput>(text, '{')
      if (parsed) {
        // Layer B fusion dedup: when chunk i recovers via fusion with
        // chunk i-1, the response may re-emit i-1's extras. Dedup by
        // string equality (jest/gore) and speaker+line (quotes, including
        // each turn of an exchange) so the final extras card doesn't
        // double-count.
        const seenJests = new Set(accumulated.jests)
        const seenGore = new Set(accumulated.gore)
        if (wants('jests') && Array.isArray(parsed.jests)) {
          accumulated.jests.push(
            ...parsed.jests
              .filter((j): j is string => typeof j === 'string')
              .map(stripTranscriptMarkers)
              .filter((j) => Boolean(j) && !seenJests.has(j)),
          )
        }
        if (wants('gore') && Array.isArray(parsed.gore)) {
          accumulated.gore.push(
            ...parsed.gore
              .filter((g): g is string => typeof g === 'string')
              .map(stripTranscriptMarkers)
              .filter((g) => Boolean(g) && !seenGore.has(g)),
          )
        }
        if (wants('quotes')) {
          accumulated.quotes = appendNovelQuotes(accumulated.quotes, normalizeQuotes(parsed.quotes))
        }
      } else {
        console.warn(`[phase4] chunk ${absoluteIndex} returned non-JSON; skipping. Raw:`, text.slice(0, 200))
      }
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: absoluteIndex,
        totalChunks: chunks.length,
        partial: JSON.stringify(accumulated, null, 2),
      })
    },
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) =>
      `Phase 4 (Extras) — chunk ${absoluteIndex + 1}/${chunks.length}`,
    phaseId: phase,
    onPipelineEvent: callbacks.onEvent,
    thinkingBudget: resolveThinkingBudget(phase, {
      disableThinkingOnGrounding: false,
      perPhaseThinking: { phase4: args.thinkingOn },
    }),
  })

  const curated = await curateExtras(accumulated)

  callbacks.onEvent({ type: 'phase_complete', phase })
  return curated

  /** The final pass over the whole set (see extrasCuration.ts). Runs on the
   *  same model and route as the chunks; any failure keeps everything. */
  async function curateExtras(extras: ExtrasOutput): Promise<ExtrasOutput> {
    if (countExtras(extras) < MIN_ENTRIES_TO_CURATE || callbacks.signal?.aborted) return extras
    const promptArgs = { entries: formatExtrasForCuration(extras), funnyMoments: args.funnyMoments }
    const phaseIsLocal = local || args.phaseTarget?.target === 'local'
    const userPrompt = phaseIsLocal ? phase4CurateExtrasLocal(promptArgs) : phase4CurateExtras(promptArgs)
    let response = ''
    try {
      await chunkedGenerate({
        chunks: [promptArgs.entries],
        tier: 'pro',
        modelOverride: args.model,
        phaseTarget: args.phaseTarget,
        cloudProvider: args.cloudProvider,
        geminiTier: args.geminiTier,
        geminiPaidOnlyModels: args.geminiPaidOnlyModels,
        // A blocked or refused curation keeps every entry. No pipeline
        // events: a refusal record here would point repair at chunk 0 of
        // the extras, which is not what was refused.
        softSkipOnProhibitedContent: true,
        skipText: () => '{}',
        refusalMarker: () => '{}',
        expectJson: '{',
        buildRequest: () => ({ systemPrompt: '', userPrompt }),
        onChunkDone: (_i, text) => {
          response = text
        },
        signal: callbacks.signal,
        onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
        onRetry: retryWaitingForwarder(phase, callbacks),
        safetyMultiplier: args.safetyMultiplier,
        contextLabel: () => 'Phase 4 (Extras) — final curation',
        phaseId: phase,
      })
    } catch (err) {
      if (callbacks.signal?.aborted) throw err
      console.warn('[phase4] curation failed; keeping every entry:', (err as Error)?.message ?? err)
      return extras
    }
    const { extras: kept, dropped } = applyCuration(extras, response)
    if (dropped > 0) {
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: chunks.length - 1,
        totalChunks: chunks.length,
        partial: JSON.stringify(kept, null, 2),
      })
    }
    return kept
  }
}
