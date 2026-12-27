import type { GeminiTier } from '../../providers/providers/index.js'
import { chunkText } from '../chunker.js'
import { tryParseJson } from '../jsonExtract.js'
import { kbForPhase } from '../../lore/kbCompact.js'
import type { CloudProvider } from '../../providers/profiles.js'
import type { PhaseTarget } from '../../routing/sessions.js'
import {
  phase4CurateExtras,
  phase4CurateExtrasLocal,
  phase4Extras,
  phase4ExtrasLocal,
  phase4LaughedMoments,
  phase4LaughedMomentsLocal,
} from '../prompts.js'
import { MIN_ENTRIES_TO_CURATE, applyCuration, countExtras, formatExtrasForCuration } from '../extrasCuration.js'
import { mainSetOf, mainSetSize, unmarked, withinMainSet } from '../mainQuotes.js'
import { SECOND_LOOK_REQUESTS, addLaughedMoments, laughScenes, readLaughedMoments } from '../extrasLaughs.js'
import { appendNovelQuotes, normalizeQuotes, withSavedQuotes } from '../quotes.js'
import { numberLines } from '../numberedLines.js'
import { quotesInTableOrder, scenesAsOne } from '../quoteOrder.js'
import { keepExchanges, lineChecker, readMoments } from '../momentLines.js'
import type { KBDocument } from '../../lore/kbDocument.js'
import { EXTRAS_CATEGORIES, type DMAnswers, type ExtrasCategory, type ExtrasOutput, type PhaseId, type Quote, type UncheckedLists } from '../types.js'
import { buildKbConcat } from '../buildKbConcat.js'
import { stripTableLaughed } from '../../../contracts/transcriptMarkers.js'
import { declinedPart, mergeDeclined, DECLINED_REPLY } from '../extrasDeclined.js'
import { withoutMarks } from '../wholeAnswer.js'
import { detectRefusal } from '../refusalDetection.js'
import { settingsInForce } from '../../platform/settingsInForce.js'
import { extrasEarlier, extrasMargins, findReactionHints, formatReactionHints } from '../extrasContext.js'
import { chunkedGenerate } from '../chunkedGenerate.js'
import { chunkSizeForPhase, resolvePhaseModel, isLocalTarget } from '../phaseModel.js'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents.js'
import type { PipelineCallbacks } from '../pipelineEvents.js'
import { resolveThinkingBudget } from '../thinkingBudget.js'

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
  const { dmAnswers, kb, callbacks, categories } = args
  // The chunks never see where the table laughed: see extrasLaughs.ts.
  const groundedTranscript = stripTableLaughed(withoutMarks(args.groundedTranscript))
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
  // For every request of the step: the parts, the final sort, the second look.
  const thinkingBudget = resolveThinkingBudget(phase, {
    disableThinkingOnGrounding: false,
    perPhaseThinking: { phase4: args.thinkingOn },
  })
  // "What do you find funny?", as it stood when this run read its settings.
  const humour = settingsInForce().humour

  const startIdx = args.startChunkIndex ?? 0
  callbacks.onEvent({
    type: 'phase_start',
    phase,
    totalChunks: chunks.length,
    startChunkIndex: startIdx,
    chunkSizeChars: phase4ChunkSize,
    ...(!EXTRAS_CATEGORIES.every(wants) && { someLists: true as const }),
  })

  let accumulated: ExtrasOutput = args.priorExtras
    ? {
        jests: [...args.priorExtras.jests],
        gore: [...args.priorExtras.gore],
        quotes: [...args.priorExtras.quotes],
        ...(args.priorExtras.declined ? { declined: [...args.priorExtras.declined] } : {}),
        ...(args.priorExtras.exchanges ? { exchanges: args.priorExtras.exchanges } : {}),
      }
    : { jests: [], gore: [], quotes: [] }
  /** Those of the parts done before this run was stopped. */
  const earlierQuotes = accumulated.quotes
  const checkLines = lineChecker(groundedTranscript)

  const local = isLocalTarget(args.phaseTarget, args.cloudProvider)
  // A small local model loses count, prose has no lines, and putting fragments
  // together is a rewrite: those copy the words out.
  const lines = local || args.extrasSourceKind === 'chronicle' || args.reassembleQuotes ? null : numberLines(chunks)
  /** One part's prompt. The margins and reaction hints come from the same chunk
   *  array, so a resumed run that restores its chunk boundaries gets the same
   *  ones. */
  const buildPrompt = (text: string, index: number, total: number) => {
    const inNumbers = lines?.piece(text, index)
    const { before, after } = extrasMargins(inNumbers && lines ? lines.parts : chunks, index)
    // A passage the AI just refused isn't sent again as the long background, or
    // it could cost this part too. The short margin still goes, and so does the
    // background when parts are sent side by side, before the refusal is known.
    const refusedBefore = accumulated.declined?.some((d) => d.part === index) ?? false
    const promptArgs = {
      groundedChunk: text,
      dmAnswers,
      kbConcat,
      index,
      total,
      contextBefore: before || undefined,
      contextAfter: after || undefined,
      reactionHints: formatReactionHints(findReactionHints(text, extrasMargins(chunks, index).before)) || undefined,
      funnyMoments: args.funnyMoments?.trim() || undefined,
      categories,
      humour,
    }
    const userPrompt = local
      ? phase4ExtrasLocal(promptArgs)
      : phase4Extras({
          ...promptArgs,
          ...(inNumbers && { groundedChunk: inNumbers, numbered: true }),
          sourceKind: args.extrasSourceKind,
          reassemble: args.reassembleQuotes,
          earlier: args.extrasSourceKind === 'chronicle' || refusedBefore ? undefined : extrasEarlier(chunks, index) || undefined,
        })
    return { systemPrompt: '', userPrompt }
  }
  const onChunkDone = (absoluteIndex: number, text: string) => {
    const answer = tryParseJson<ExtrasOutput>(text, '{')
    const parsed = answer && lines ? lines.spokenIn(answer) : answer
    if (text === DECLINED_REPLY || (!parsed && detectRefusal(text, undefined, { expectJson: '{' }).refused)) {
      accumulated.declined = mergeDeclined(accumulated.declined, [
        declinedPart(chunks[absoluteIndex], absoluteIndex, chunks.length, categories),
      ])
    }
    if (parsed) {
      // Two parts can pick the same moment: it is kept once (jest/gore by
      // their words, quotes by speaker and line, each turn of an exchange too).
      const seenJests = new Set(accumulated.jests)
      const seenGore = new Set(accumulated.gore)
      const moments = readMoments(parsed, checkLines)
      if (wants('jests')) accumulated.jests.push(...moments.jests.filter((j) => !seenJests.has(j)))
      if (wants('gore')) accumulated.gore.push(...moments.gore.filter((g) => !seenGore.has(g)))
      accumulated = keepExchanges(accumulated, accumulated.exchanges, moments.exchanges)
      if (wants('quotes')) {
        const quotes = normalizeQuotes(parsed.quotes)
        // By number, the answer holds those of the parts before it too.
        accumulated.quotes = lines ? withSavedQuotes(earlierQuotes, quotes) : appendNovelQuotes(accumulated.quotes, quotes)
      }
    } else {
      console.warn(`[phase4] chunk ${absoluteIndex} returned non-JSON; skipping (${text.length} characters).`)
    }
    callbacks.onEvent({
      type: 'chunk_done',
      phase,
      index: absoluteIndex,
      totalChunks: chunks.length,
      partial: JSON.stringify(accumulated, null, 2),
    })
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
    // JSON phase: an unrepaired refusal becomes a valid empty extras
    // object (no inline banner). chunks here ARE the grounded spans, so the
    // default sourceSpan is correct; record the size for a faithful repair.
    refusalMarker: () => DECLINED_REPLY,
    parallelPrep: true,
    expectJson: '{',
    answers: 'list',
    chunkSizeChars: phase4ChunkSize,
    buildRequest: (chunk, index, total) => buildPrompt(chunk, index, total),
    onChunkDone,
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) =>
      `Phase 4 (Extras) — chunk ${absoluteIndex + 1}/${chunks.length}`,
    phaseId: phase,
    onPipelineEvent: callbacks.onEvent,
    thinkingBudget,
  })

  accumulated.quotes = quotesInTableOrder(accumulated.quotes, groundedTranscript)
  const unchecked: UncheckedLists = {}
  const mainSize = mainSetSize(groundedTranscript, args.extrasSourceKind)
  const { sorted, weakest } = await curateExtras(accumulated)
  const looked = await addWhatTheTableLaughedAt(sorted, weakest)
  const missed = Object.keys(unchecked).length > 0
  const complete = missed ? { ...looked, unchecked } : looked
  if (missed) showExtras(complete)

  callbacks.onEvent({ type: 'phase_complete', phase })
  return complete

  /** One call over the whole set, on the same model and route as the chunks.
   *  Null when it was blocked, refused or failed: the caller keeps what it had. */
  async function askOnce(input: string, userPrompt: string, label: string): Promise<string | null> {
    let response: string | null = null
    try {
      await chunkedGenerate({
        chunks: [input],
        tier: 'pro',
        modelOverride: args.model,
        phaseTarget: args.phaseTarget,
        cloudProvider: args.cloudProvider,
        geminiTier: args.geminiTier,
        geminiPaidOnlyModels: args.geminiPaidOnlyModels,
        // No pipeline events: a refusal record here would point repair at
        // chunk 0 of the extras, which is not what was refused.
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
        contextLabel: () => `Phase 4 (Extras) — ${label}`,
        phaseId: phase,
        thinkingBudget,
      })
    } catch (err) {
      if (callbacks.signal?.aborted || (err as { isRunSpendCap?: boolean })?.isRunSpendCap === true) throw err
      console.warn(`[phase4] ${label} failed; keeping what was picked:`, (err as Error)?.message ?? err)
      return null
    }
    return response
  }

  function showExtras(extras: ExtrasOutput): void {
    callbacks.onEvent({
      type: 'chunk_done',
      phase,
      index: chunks.length - 1,
      totalChunks: chunks.length,
      partial: JSON.stringify(extras, null, 2),
    })
  }

  /** The second look (see extrasLaughs.ts). Only ever adds. A long, merry
   *  evening takes up to three requests, each shown what the ones before added;
   *  one that fails costs only its own scenes. */
  async function addWhatTheTableLaughedAt(extras: ExtrasOutput, weakest: Quote[]): Promise<ExtrasOutput> {
    if (!wants('quotes') && !wants('jests')) return extras
    let added = extras
    for (const { scenes, laughs } of laughScenes(args.groundedTranscript, phase4ChunkSize, SECOND_LOOK_REQUESTS)) {
      if (callbacks.signal?.aborted) break
      const promptArgs = { scenes, picked: formatExtrasForCuration(added), kbConcat, categories, humour }
      const userPrompt = local ? phase4LaughedMomentsLocal(promptArgs) : phase4LaughedMoments(promptArgs)
      const response = await askOnce(scenes.join('\n\n'), userPrompt, 'where the table laughed')
      const found = response === null ? null : tryParseJson<Record<string, unknown>>(response, '{')
      // A refusal leaves an empty object behind, an answer always has a list.
      if (!found || (!Array.isArray(found.quotes) && !Array.isArray(found.jests))) {
        unchecked.laughs = (['quotes', 'jests'] as const).filter(wants)
        continue
      }
      const read = readLaughedMoments(found, checkLines)
      const more = addLaughedMoments(
        added,
        { ...read, quotes: wants('quotes') ? read.quotes : [], jests: wants('jests') ? read.jests : [] },
        laughs,
      )
      if (countExtras(more) === countExtras(added)) continue
      const before = new Set(added.quotes)
      const fresh = new Set(more.quotes.filter((q) => !before.has(q)))
      const quotes = withinMainSet(more.quotes, fresh, mainSize, weakest)
      added = { ...more, quotes: quotesInTableOrder(quotes, groundedTranscript) }
      showExtras(added)
    }
    return added
  }

  /** The final pass over the whole set (see extrasCuration.ts). Runs on the
   *  same model and route as the chunks; any failure keeps everything. */
  async function curateExtras(found: ExtrasOutput): Promise<{ sorted: ExtrasOutput; weakest: Quote[] }> {
    // A run stopped after this sort and carried on comes here with its marks.
    const extras = { ...found, quotes: found.quotes.map(unmarked) }
    if (countExtras(extras) < MIN_ENTRIES_TO_CURATE || callbacks.signal?.aborted) return { sorted: extras, weakest: [] }
    const main = mainSetOf(extras.quotes, mainSize)
    const promptArgs = { entries: formatExtrasForCuration(extras, main !== undefined), funnyMoments: args.funnyMoments, humour, mainSize: main }
    const userPrompt = local ? phase4CurateExtrasLocal(promptArgs) : phase4CurateExtras(promptArgs)
    const response = await askOnce(promptArgs.entries, userPrompt, 'final curation')
    const { extras: sorted, dropped, scenes = [], weakest = [], unread } = applyCuration(extras, response ?? '', main)
    const kept = { ...sorted, quotes: scenesAsOne(sorted.quotes, scenes, groundedTranscript) }
    if (unread) unchecked.sort = EXTRAS_CATEGORIES.filter(wants)
    if (dropped > 0 || kept.quotes.some((q) => q.more || q.rank)) showExtras(kept)
    return { sorted: kept, weakest }
  }
}
