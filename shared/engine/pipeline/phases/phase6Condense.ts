import { shouldRetrieveVaultKb } from '../../providers/modelLimits.js'
import type { GeminiTier } from '../../providers/providers/index.js'
import { chunkText } from '../chunker.js'
import { dedupeBullets } from '../bulletDedup.js'
import { parseCondenseChunk } from '../condenseParse.js'
import { withoutMarks } from '../wholeAnswer.js'
import { compactKb } from '../../lore/kbCompact.js'
import { getRetrievalProfile, type AliasIndex } from '../../lore/aliasIndexClient.js'
import { retrieveForText } from '../../lore/vaultRetrieval.js'
import type { CloudProvider } from '../../providers/profiles.js'
import type { PhaseTarget } from '../../routing/sessions.js'
import { proportionalChunkTarget } from '../../platform/wordCount.js'
import { phase6CondenseLocal, phase6CondenseParts, phase6QuickRecapLocal, phase6QuickRecapParts } from '../prompts.js'
import type { KBDocument } from '../../lore/kbDocument.js'
import { namesNotIn } from '../../lore/nameGuard.js'
import { hasCondensedVersion } from '../types.js'
import type {
  CondenseOutput,
  DMAnswers,
  PhaseId,
} from '../types.js'
import { buildKbConcat } from '../buildKbConcat.js'
import { chunkedGenerate } from '../chunkedGenerate.js'
import { chunkSizeForPhase, resolveModelContextTokens, resolvePhaseModel, isLocalTarget } from '../phaseModel.js'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents.js'
import type { PipelineCallbacks } from '../pipelineEvents.js'
import { resolveThinkingBudget } from '../thinkingBudget.js'
import { runLog } from '../../platform/runContext.js'

/** Static scaffolding in the Phase 6 cloud prompt, excluding the KB and the
 *  chronicle chunk. Measured from phase6CondenseParts in prompts.ts; used to
 *  decide whether the full vault still fits the model's context window. */
const PHASE6_PROMPT_OVERHEAD_CHARS = 3_790

/** The most of a chronicle one quick-recap request carries, about 50k tokens.
 *  Condense's own chunks are kept small so that each has room for a long
 *  answer; a recap's answer is a few lines, and one written from the whole
 *  session at once reads as one. */
const QUICK_RECAP_CHUNK_CHARS = 200_000

/** Names a quick recap uses that its chronicle does not. */
export function unknownNamesInRecap(chronicle: string, recap: CondenseOutput): string[] {
  return namesNotIn(chronicle, [recap.narrative, ...recap.bulletPoints].join('\n'))
}

/**
 * Phase 6 — Condense. Optional final pass triggered by the user from the
 * Chronicle view. Takes the finished chronicle and produces:
 *
 *   - narrative: the key parts of the story retold to the slider's length
 *   - bulletPoints: none; older saved chronicles have some
 *
 * With `format: 'quickRecap'` the two fields hold the quick recap instead:
 * one short paragraph and a few bullets.
 *
 * Unlike Phase 4 (which accumulates per-chunk JSON arrays), Phase 6
 * concatenates per-chunk narratives and merges per-chunk bullets. In
 * the common case where the chronicle fits in one chunk this is a
 * single LLM call.
 */
export async function runPhase6(args: {
  chronicle: string
  format?: 'condensed' | 'quickRecap'
  kb: KBDocument[]
  dmAnswers: DMAnswers
  campaign: string
  sessionNumber: number
  callbacks: PipelineCallbacks
  model?: string
  phaseTarget?: PhaseTarget
  cloudProvider?: CloudProvider
  geminiTier?: GeminiTier
  geminiPaidOnlyModels?: string[]
  allPhasesFast?: boolean
  personaTemplates?: { cloud?: string; local?: string }
  /** Lore alias index, for vault-agnostic KB retrieval. Optional: retrieval
   *  falls back to note-title matching when absent. */
  aliasIndex?: AliasIndex | null
  /** settings.retrieveVaultKb (default false). When on, the cloud condense
   *  prompt receives only the lore the chronicle actually references instead
   *  of the entire vault. Measured on Session 29: 2,228,864 -> 176,196 chars
   *  (-92%) with 17/17 referenced entities still present. */
  retrieveVaultKb?: boolean
  /** Context window of the Phase 6 model, in tokens. Omit it and it is looked
   *  up from the model catalogue (contextWindow.ts); pass null to declare it
   *  unknown. When the full vault cannot fit this window,
   *  retrieval turns itself on — otherwise the call is simply impossible on
   *  any model smaller than about 1M tokens. */
  modelContextTokens?: number | null
  safetyMultiplier?: number | (() => number)
  /** Stage 4: per-phase thinking override. Especially useful here —
   *  Phase 6 condense quality on Flash-Lite undershoots length targets;
   *  flipping thinking ON brings it close to Pro at much lower cost. */
  thinkingOn?: boolean
  /** v1.1.0+: explicit word-count target from the Condense Slider. When
   *  omitted, the prompt falls back to the legacy `min(2000, 25%)` formula
   *  so existing pause/resume checkpoints (no slider value persisted) keep
   *  working. Computed at session-build-time as
   *  `Math.round(chronicleWordCount * sliderPercentage / 100)`. */
  targetWordCount?: number
}): Promise<CondenseOutput> {
  const { kb, dmAnswers, campaign, sessionNumber, callbacks } = args
  const phase: PhaseId = 'phase6_condense'
  const chronicle = withoutMarks(args.chronicle)

  if (!chronicle.trim()) {
    return { narrative: '', bulletPoints: [] }
  }

  const quickRecap = args.format === 'quickRecap'
  const local = isLocalTarget(args.phaseTarget, args.cloudProvider)
  const personaTemplate = local ? args.personaTemplates?.local : args.personaTemplates?.cloud
  // Phases 3 and 6 are the cloud phases handed the FULL vault (1/2/4 send
  // compactKb). On the reference vault that is ~557k tokens per call to
  // condense an already-written chronicle. Retrieval narrows it to the notes
  // the chronicle actually references — see vaultRetrieval.ts for the safety
  // invariant that keeps this from dropping grounding.
  const fullKbChars = kb.reduce((sum, d) => sum + (d.text?.length ?? 0), 0)
  const modelContextTokens = local
    ? null
    : await resolveModelContextTokens(args.modelContextTokens, args.phaseTarget, args.cloudProvider, args.model)
  const retrievalDecision = local
    ? { retrieve: false, reason: 'fits' as const }
    : shouldRetrieveVaultKb({
        userEnabled: args.retrieveVaultKb === true,
        kbChars: fullKbChars,
        chunkChars: chunkSizeForPhase({
          phase: 'p6',
          cloudProvider: args.cloudProvider,
          geminiTier: args.geminiTier,
          phaseTarget: args.phaseTarget,
          model: resolvePhaseModel(args.model, 'pro'),
          allPhasesFast: args.allPhasesFast,
        }),
        overheadChars: PHASE6_PROMPT_OVERHEAD_CHARS,
        contextLength: modelContextTokens,
      })

  // The vault layout's folder roles (session logs, reference material) are
  // read only when retrieval runs; without a layout file they are null and
  // retrieval selects exactly as it did before the file existed.
  const retrieval = retrievalDecision.retrieve
    ? retrieveForText(chronicle, kb, { index: args.aliasIndex ?? null, profile: await getRetrievalProfile() })
    : null
  const retrievedKb = retrieval ? retrieval.docs : kb

  // Retrieval telemetry. Previously the whole stats block was discarded by
  // this, its only caller, so there was no way to tell whether a -92% payload
  // reduction had also dropped a note the chronicle needed. Recall is the one
  // thing that matters here and it was the one thing unmeasured.
  runLog('pipeline', {
    event: 'phase6_kb_retrieval',
    decision: retrievalDecision.reason,
    applied: retrievalDecision.retrieve,
    modelContextTokens,
    fullKbChars,
    ...(retrieval
      ? {
          selectedChars: retrieval.stats.selectedChars,
          totalChars: retrieval.stats.totalChars,
          selectedDocs: retrieval.stats.selectedDocs,
          totalDocs: retrieval.stats.totalDocs,
          literalMatches: retrieval.stats.literalMatches,
          coreDocs: retrieval.stats.coreDocs,
          carriedDocs: retrieval.stats.carriedDocs,
          droppedForBudget: retrieval.stats.droppedForBudget,
          matchedEntityCount: retrieval.matchedEntities.length,
        }
      : {}),
  })

  const kbConcat = local
    ? compactKb(buildKbConcat(kb)).text
    : buildKbConcat(retrievedKb)
  let chunkChars = chunkSizeForPhase({
    phase: 'p6',
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    phaseTarget: args.phaseTarget,
    model: resolvePhaseModel(args.model, 'pro'),
    allPhasesFast: args.allPhasesFast,
  })
  if (quickRecap && !local) {
    // Two characters a token leaves half of a small model's window free.
    const fits = modelContextTokens ? modelContextTokens * 2 : QUICK_RECAP_CHUNK_CHARS
    chunkChars = Math.max(chunkChars, Math.min(QUICK_RECAP_CHUNK_CHARS, fits))
  }
  const chunks = chunkText(chronicle, chunkChars)

  callbacks.onEvent({ type: 'phase_start', phase, totalChunks: chunks.length, ...(quickRecap && { quickRecap }) })

  // Held per chunk and assembled in chunk order, so a chunk re-run after the
  // first pass still lands in its place in the session.
  /** The parts of a quick recap the AI refused at least once. */
  const refusedParts = new Set<number>()
  const chunkResults: (CondenseOutput | null)[] = chunks.map(() => null)
  const assemble = (): CondenseOutput => ({
    narrative: chunkResults
      .map((r) => r?.narrative ?? '')
      .filter(Boolean)
      .join(quickRecap ? ' ' : '\n\n'),
    bulletPoints: chunkResults.flatMap((r) => r?.bulletPoints ?? []),
  })

  // The explicit targetWordCount is a whole-output target, but condense runs
  // once per chunk and the per-chunk outputs are concatenated. Stamping the
  // full target into every chunk's prompt would scale the total by the chunk
  // count — and the chunk count is provider/model-dependent (Gemini paid
  // condenses in larger chunks than Claude), so the same slider value produced
  // different lengths on different providers. Split the target proportionally
  // by each chunk's share of the chronicle so the concatenated total lands on
  // the target regardless of how many chunks it took. Single chunk → full
  // target (unchanged). The legacy formula (targetWordCount omitted) is left
  // alone: "25% of the chronicle" already self-normalizes because each chunk
  // sees only its own slice.
  const totalChars = chunks.reduce((sum, c) => sum + c.length, 0)
  const perChunkTarget = (chunk: string): number | undefined =>
    proportionalChunkTarget(args.targetWordCount, chunk.length, totalChars)

  // A chunk whose output cannot be read is re-run once rather than skipped.
  // Skipping it used to drop that stretch of the session from both the
  // condensed narrative and the recap with no sign anything was missing —
  // when it was the first chunk, both simply began partway through.
  const unreadable = new Set<number>()
  // A quick recap that names someone the chronicle does not is asked for once
  // more, told which names are wrong.
  const wrongNames = new Map<number, string[]>()
  const recordChunk = (index: number, text: string, attempt: 'first' | 'retry'): void => {
    const parsed = parseCondenseChunk(text)
    const kept = chunkResults[index]
    // The first answer could be read and only its names were in doubt, so an
    // empty or unreadable second one does not replace it.
    if (kept && !hasCondensedVersion(parsed)) return
    // The condensed version is prose: bullets a persona asked for are left
    // out, and a reply of nothing else has not answered.
    if (parsed && (quickRecap || parsed.narrative || parsed.bulletPoints.length === 0)) {
      chunkResults[index] = quickRecap ? parsed : { ...parsed, bulletPoints: [] }
      unreadable.delete(index)
      if (quickRecap && attempt === 'first') {
        const names = unknownNamesInRecap(chronicle, parsed)
        if (names.length > 0) wrongNames.set(index, names)
      }
      return
    }
    unreadable.add(index)
    console.warn(`[phase6] chunk ${index} output could not be read (${attempt} attempt) (${text.length} characters).`)
    runLog('pipeline', {
      event: 'phase6_chunk_unreadable',
      index,
      totalChunks: chunks.length,
      attempt,
      outputChars: text.length,
    })
  }

  const condenseChunks = (retryOnly: Set<number> | null) => chunkedGenerate({
    chunks,
    // The retry pass keeps absolute chunk indices (so labels and any refusal
    // record point at the right span) and skips every chunk that was read.
    startChunkIndex: retryOnly ? Math.min(...retryOnly) : 0,
    shouldSkip: retryOnly ? (i) => !retryOnly.has(i) : undefined,
    tier: 'pro',
    modelOverride: args.model,
    phaseTarget: args.phaseTarget,
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    geminiPaidOnlyModels: args.geminiPaidOnlyModels,
    // JSON phase: an unrepaired Claude refusal becomes a valid empty condense
    // object (no inline banner). chunks ARE the chronicle spans → default
    // sourceSpan is correct; a repair re-condenses just this span.
    // A quick recap is asked for again instead, and says so if that fails too.
    refusalMarker: () => (quickRecap ? '' : '{"narrative":"","bulletPoints":[]}'),
    parallelPrep: true,
    expectJson: '{',
    answers: 'condensed',
    buildRequest: (chunk, index) => {
      if (quickRecap) {
        const recapArgs = {
          chronicle: chunk,
          campaign,
          sessionNumber,
          share: chunk.length / totalChars,
          wrongNames: wrongNames.get(index),
        }
        return local
          ? { systemPrompt: '', userPrompt: phase6QuickRecapLocal(recapArgs) }
          : { systemPrompt: '', ...phase6QuickRecapParts(recapArgs) }
      }
      const promptArgs = {
        chronicle: chunk,
        campaign,
        sessionNumber,
        kbConcat,
        dmAnswers,
        personaTemplate,
        // Whole-run target stays stable across chunks (cacheable prefix);
        // the per-chunk share rides in the user prompt.
        targetWordCount: args.targetWordCount,
        chunkTargetWordCount: perChunkTarget(chunk),
      }
      if (local) {
        return { systemPrompt: '', userPrompt: phase6CondenseLocal(promptArgs) }
      }
      // Cloud: split into a stable cacheable prefix (KB + DM Q&A + format
      // spec + target word count) and a per-chunk user prompt (campaign +
      // chronicle chunk). The target lives in the prefix so it's part of
      // the cache key — different slider positions produce different cache
      // entries, which is the intended behaviour.
      const parts = phase6CondenseParts(promptArgs)
      return { systemPrompt: '', cacheablePrefix: parts.cacheablePrefix, userPrompt: parts.userPrompt }
    },
    onChunkDone: (absoluteIndex, text) => {
      if (retryOnly) {
        // Skipped chunks arrive here too, with no output; ignore them. The
        // progress counter already reached the end in the first pass, so the
        // retry does not emit chunk_done and walk it backwards.
        if (retryOnly.has(absoluteIndex)) recordChunk(absoluteIndex, text, 'retry')
        return
      }
      recordChunk(absoluteIndex, text, 'first')
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: absoluteIndex,
        totalChunks: chunks.length,
        partial: JSON.stringify(assemble(), null, 2),
      })
    },
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) =>
      `Phase 5 (Condense) — ${quickRecap ? 'quick recap ' : ''}chunk ${absoluteIndex + 1}/${chunks.length}` +
      (retryOnly ? ` (retry: ${wrongNames.has(absoluteIndex) ? 'names not in the chronicle' : 'previous output unreadable'})` : ''),
    phaseId: phase,
    // A refused part is kept so that Repair can write it again as condensed
    // prose. A quick recap is not that: it is simply asked for again.
    onPipelineEvent: (e) => {
      const refused = e.type === 'auto_fallback' && e.reason === 'claude_refusal' && !e.repaired
      if (quickRecap && refused) refusedParts.add(e.chunkIndex ?? 0)
      else callbacks.onEvent(e)
    },
    thinkingBudget: resolveThinkingBudget(phase, {
      disableThinkingOnGrounding: false,
      perPhaseThinking: { phase6: args.thinkingOn },
    }),
  })

  await condenseChunks(null)
  const again = new Set([...unreadable, ...wrongNames.keys()])
  if (again.size > 0) await condenseChunks(again)
  // Refused both times: no recap is better than one that passes over part of the
  // session, and it is no reason to stop a run whose chronicle is written.
  if ([...unreadable].some((i) => refusedParts.has(i))) {
    unreadable.clear()
    chunkResults.fill(null)
  }
  if (unreadable.size > 0) {
    const which = [...unreadable].sort((a, b) => a - b).map((i) => `${i + 1}/${chunks.length}`).join(', ')
    throw new Error(
      `The AI's answer for part ${which.replace(/\//g, ' of ')} of the short version could not be read, twice. ` +
        `Nothing was kept of it, rather than one with that part of the session missing. Try again, or with another AI.`,
    )
  }

  const accumulated = assemble()

  // v1.1.0 — boundary-event bullet dedup. When chunk N+1 starts with the
  // same event chunk N ended on, the per-chunk condense often emits the
  // event twice with slightly different phrasing. dedupeBullets collapses
  // exact + near-duplicates (Levenshtein >= 80% similarity) while preserving
  // first-occurrence chronological order. No-op when there's nothing to
  // dedup (≤1 bullet, or zero overlap).
  accumulated.bulletPoints = dedupeBullets(accumulated.bulletPoints)

  callbacks.onEvent({ type: 'phase_complete', phase })
  return accumulated
}
