import { stripTableLaughed } from '../../../contracts/transcriptMarkers.js'
import { shouldRetrieveVaultKb } from '../../providers/modelLimits.js'
import type { GeminiTier } from '../../providers/providers/index.js'
import { chunkText, chunkTextAtScenes } from '../chunker.js'
import { compactKb, kbForPhase } from '../../lore/kbCompact.js'
import { getLoreCards } from '../../lore/loreCardsClient.js'
import { getRetrievalProfile, type AliasIndex } from '../../lore/aliasIndexClient.js'
import { nameGuardQuestions } from '../../lore/nameGuard.js'
import { retrieveForText } from '../../lore/vaultRetrieval.js'
import { splitVaultMap, withVaultMap } from '../../lore/vaultMapDocs.js'
import { cardsForChunk, cardsNamedIn, renderChunkCards, type LoreCard, type LoreCardMap } from '../../../contracts/loreCards.js'
import { createSessionLedger, type SessionLedger, type SessionLedgerState } from '../../../contracts/sessionLedger.js'
import { settingsInForce } from '../../platform/settingsInForce.js'
import { canCarry, saveLedger, seedForRun } from '../ledgerCarry.js'
import type { CloudProvider } from '../../providers/profiles.js'
import type { PhaseTarget } from '../../routing/sessions.js'
import { phase3ChronicleLocal, phase3ChronicleParts } from '../prompts.js'
import type { KBDocument } from '../../lore/kbDocument.js'
import type { DMAnswers, DMQuestion, PhaseId } from '../types.js'
import { buildKbConcat } from '../buildKbConcat.js'
import { withoutMarks } from '../wholeAnswer.js'
import { chunkedGenerate } from '../chunkedGenerate.js'
import { chunkSizeForPhase, resolveModelContextTokens, resolvePhaseModel, isLocalTarget } from '../phaseModel.js'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents.js'
import type { PipelineCallbacks } from '../pipelineEvents.js'
import { runLog } from '../../platform/runContext.js'

/** Static scaffolding in the Phase 3 cloud prompt, excluding the KB, the
 *  grounded chunk and the prior tail. Measured from phase3ChronicleParts in
 *  prompts.ts; feeds the same fit decision as its Phase 6 counterpart. */
const PHASE3_PROMPT_OVERHEAD_CHARS = 7_335

/** How much of the chronicle written so far rides along as continuity context
 *  in each Phase 3 chunk prompt. */
const PHASE3_PRIOR_TAIL_CHARS = 2_000

/** What the lore block says when the lore travels as cards ("Send lore as
 *  cards", G4): the stable prefix keeps the vault map and this pointer, and
 *  each chunk brings its own cards. */
const LORE_AS_CARDS_NOTE =
  '(This run sends the lore as cards: each part of the transcript comes with LORE CARDS FOR THIS PART, ' +
  'the Knowledge Base cards of who and what appears in it.)'

export async function runPhase3(args: {
  groundedTranscript: string
  dmQuestions: DMQuestion[]
  dmAnswers: DMAnswers
  kb: KBDocument[]
  callbacks: PipelineCallbacks
  startChunkIndex?: number
  priorPartial?: string
  model?: string
  phaseTarget?: PhaseTarget
  cloudProvider?: CloudProvider
  geminiTier?: GeminiTier
  geminiPaidOnlyModels?: string[]
  allPhasesFast?: boolean
  /** Resume-only: forces the chunker to a specific char-count so
   *  boundaries match the paused run when the user has switched
   *  routing between Pause and Resume. See runPhase1's doc. */
  chunkSizeChars?: number
  /** Optional persona templates from the personas add-on. When provided,
   *  the locked bard prompt is replaced by the matching slot for the
   *  cloud-vs-local path. */
  personaTemplates?: { cloud?: string; local?: string }
  /** Lore alias index, for vault-agnostic KB retrieval. Optional: retrieval
   *  falls back to note-title matching when absent. */
  aliasIndex?: AliasIndex | null
  /** settings.retrieveVaultKb (default false). When on, the cloud chronicle
   *  prompt receives only the lore this session actually references rather
   *  than the whole vault.
   *
   *  Phase 3 needs this more than Phase 6 does. The KB rides in the cacheable
   *  prefix, and a prefix is amortised in COST but not in FOOTPRINT: cached
   *  tokens still occupy their full share of the context window on every
   *  call. So a vault that does not fit is not a slow run, it is a run that
   *  cannot happen — and Phase 3 is per-chunk, so it asks the question once
   *  per chunk of the transcript. */
  retrieveVaultKb?: boolean
  /** Context window of the Phase 3 model, in tokens. Omit it and it is looked
   *  up from the model catalogue (contextWindow.ts); pass null to declare it
   *  unknown. When the full vault cannot fit this window, retrieval turns
   *  itself on. */
  modelContextTokens?: number | null
  safetyMultiplier?: number | (() => number)
  /** "Keep a session ledger" (G5): what the run's audit kept for it. Present
   *  = a cloud chronicle keeps the ledger, answers the listener's questions
   *  and cuts its parts at scene breaks; absent = unchanged, byte for byte. */
  sessionLedger?: SessionLedgerState
  /** The run's campaign and session number: with "Carry the ledger to the
   *  next session" (G7) on, the ledger starts from the session before's and
   *  this run's is saved under them. */
  campaign?: string
  sessionNumber?: number
}): Promise<string> {
  const { dmQuestions, dmAnswers, callbacks } = args
  // Where the table laughed is for the Extras alone, never for the story.
  const groundedTranscript = stripTableLaughed(args.groundedTranscript)
  const phase: PhaseId = 'phase3_chronicle'
  // The vault map is lifted out of the lore here and put back in front of it
  // below, so sizing, compaction and retrieval see only real notes and the
  // map reaches every chunk whatever they decide.
  const { mapText, docs: kb } = splitVaultMap(args.kb)
  const local = isLocalTarget(args.phaseTarget, args.cloudProvider)
  const personaTemplate = local ? args.personaTemplates?.local : args.personaTemplates?.cloud
  const phase3ChunkChars =
    args.chunkSizeChars ??
    chunkSizeForPhase({
      phase: 'p3',
      cloudProvider: args.cloudProvider,
      geminiTier: args.geminiTier,
      phaseTarget: args.phaseTarget,
      model: resolvePhaseModel(args.model, 'pro'),
      allPhasesFast: args.allPhasesFast,
    })
  // With the ledger on, a part ends at a scene break where one falls late
  // enough in it (chunker.ts); a local chronicle is left as it is.
  const ledgerOn = !local && args.sessionLedger !== undefined
  const chunks = ledgerOn
    ? chunkTextAtScenes(groundedTranscript, phase3ChunkChars)
    : chunkText(groundedTranscript, phase3ChunkChars)

  const startIdx = args.startChunkIndex ?? 0
  // What each part wrote, by its place in the session.
  // Which parts priorPartial covers is not known, so it is one block before
  // startIdx; the rebuild concatenates it before the fresh chunks.
  const chunkOutputs: string[] = []
  const resumePartial = args.priorPartial ?? ''
  const rebuildAccumulated = (): string => {
    const fresh = chunkOutputs.filter((t) => t && t.length > 0).join('\n\n')
    if (resumePartial && fresh) return `${resumePartial}\n\n${fresh}`
    return resumePartial || fresh
  }

  // phase_start carries the resumed startChunkIndex so the UI counter
  // matches where the loop will actually begin processing.
  callbacks.onEvent({
    type: 'phase_start',
    phase,
    totalChunks: chunks.length,
    startChunkIndex: startIdx,
    chunkSizeChars: phase3ChunkChars,
  })

  // Phase 3 gets the lore too, not only Phase 1. Grounding corrects spelling
  // but is deliberately a near-1:1 transform, so whatever the table said
  // wrongly about a character — pronouns above all — arrives here intact, and
  // the narrator is the only pass that can put it right. Local models take the
  // compact form (full lore would crowd a small context window); cloud takes
  // the full text kbForPhase specifies for this phase — unless the vault is
  // large enough that "full" stops describing the lore and starts describing
  // the failure. Retrieval then narrows it to the notes this session actually
  // references. That decision is made ONCE, against the whole grounded
  // transcript rather than per chunk: a prefix that differs between chunks is
  // a prefix no provider can cache, which would trade the context problem for
  // a cost one.
  const fullKbConcat = buildKbConcat(kb)
  const localKbConcat = local ? withVaultMap(mapText, compactKb(fullKbConcat).text) : ''

  const fullKbChars = kb.reduce((sum, d) => sum + (d.text?.length ?? 0), 0)
  const modelContextTokens = local
    ? null
    : await resolveModelContextTokens(args.modelContextTokens, args.phaseTarget, args.cloudProvider, args.model)
  const retrievalDecision = local
    ? { retrieve: false, reason: 'fits' as const }
    : shouldRetrieveVaultKb({
        userEnabled: args.retrieveVaultKb === true,
        kbChars: fullKbChars,
        chunkChars: chunks.reduce((max, c) => Math.max(max, c.length), 0),
        overheadChars: PHASE3_PROMPT_OVERHEAD_CHARS + PHASE3_PRIOR_TAIL_CHARS,
        contextLength: modelContextTokens,
      })

  // Retrieval stays opt-in, and turns itself on only where the fit can be
  // shown to fail. An unknown context window is not evidence of a bad fit, so
  // it does not override a setting the user left off — see
  // pipeline.phase3Retrieval.test.ts, which pins that.
  // "Send lore as cards" (G4) replaces both the whole lore and retrieval on
  // the cloud path: each chunk gets the cards of who and what it names (and
  // the chunk before named), so the lore no longer grows with the vault. No
  // cards (no lore, the server unreachable) keeps the lore as it was.
  // The ledger reads the cards too (its last source, and its check for
  // misheard names), whether or not the chunks are sent them.
  const settings = settingsInForce()
  const loreCardMap: LoreCardMap | null = !local && (settings.loreCards || ledgerOn) ? await getLoreCards() : null
  const cardMap: LoreCardMap | null = settings.loreCards ? loreCardMap : null
  const namedIn: LoreCard[][] = cardMap ? chunks.map((c) => cardsNamedIn(c, cardMap)) : []
  const chunkCardsFor = (index: number): string | undefined => {
    if (!cardMap) return undefined
    return renderChunkCards(cardsForChunk(namedIn[index], namedIn[index - 1] ?? [], cardMap))
  }

  const retrieve = retrievalDecision.retrieve && !local && !cardMap

  // "Keep a session ledger" (G5, shared/contracts/sessionLedger.ts). A line
  // carrying a name that sounds like a lore name but is not one is not kept.
  // "Carry the ledger to the next session" (G7, ledgerCarry.ts): the ledger
  // opens with the session before's lines; at most one small call, routed
  // like the chronicle, when only its condensed chronicle exists.
  const carry = ledgerOn && settings.carryLedger && canCarry(args.campaign, args.sessionNumber)
  const carried = carry
    ? await seedForRun(args.campaign!.trim(), args.sessionNumber!, {
        tier: 'pro',
        modelOverride: args.model,
        phaseTarget: args.phaseTarget,
        cloudProvider: args.cloudProvider,
        geminiTier: args.geminiTier,
        geminiPaidOnlyModels: args.geminiPaidOnlyModels,
        signal: callbacks.signal,
        safetyMultiplier: args.safetyMultiplier,
        onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
        onProviderEvent: providerEventForwarder(phase, callbacks),
        onRetry: retryWaitingForwarder(phase, callbacks),
      })
    : null
  const ledger: SessionLedger | null = ledgerOn
    ? createSessionLedger({
        chunks,
        questions: args.sessionLedger?.listenerQuestions ?? [],
        cards: loreCardMap,
        isUnsafe: loreCardMap ? (line) => nameGuardQuestions(line, loreCardMap).length > 0 : undefined,
        startChunkIndex: startIdx,
        ...(carried?.seed.length ? { seed: carried.seed } : {}),
      })
    : null

  // The vault layout's folder roles (session logs, reference material) are
  // read only when retrieval runs; without a layout file they are null and
  // retrieval selects exactly as it did before the file existed.
  const retrieval = retrieve
    ? retrieveForText(groundedTranscript, kb, { index: args.aliasIndex ?? null, profile: await getRetrievalProfile() })
    : null

  const cloudKbConcat = local
    ? ''
    : withVaultMap(
        mapText,
        cardMap
          ? LORE_AS_CARDS_NOTE
          : retrieval
            ? buildKbConcat(retrieval.docs)
            : kbForPhase('phase3_chronicle', fullKbConcat).text,
      )

  runLog('pipeline', {
    event: 'phase3_kb_retrieval',
    decision: retrievalDecision.reason,
    applied: retrieve,
    modelContextTokens,
    fullKbChars,
    sentKbChars: cloudKbConcat.length,
    vaultMap: mapText !== null,
    ...(cardMap ? { loreCards: cardMap.cards.length, loreRelations: cardMap.relations.length } : {}),
    ...(retrieval
      ? {
          selectedDocs: retrieval.stats.selectedDocs,
          totalDocs: retrieval.stats.totalDocs,
          literalMatches: retrieval.stats.literalMatches,
          droppedForBudget: retrieval.stats.droppedForBudget,
          matchedEntityCount: retrieval.matchedEntities.length,
        }
      : {}),
  })

  await chunkedGenerate({
    chunks,
    startChunkIndex: startIdx,
    tier: 'pro',
    modelOverride: args.model,
    phaseTarget: args.phaseTarget,
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    geminiPaidOnlyModels: args.geminiPaidOnlyModels,
    answers: 'prose',
    buildRequest: (chunk, index, total, soFar = '') => {
      const priorTail = withoutMarks([rebuildAccumulated(), soFar].filter(Boolean).join('\n\n')).slice(-PHASE3_PRIOR_TAIL_CHARS)
      const ledgerBlock = ledger?.blockFor(index, chunkOutputs[index - 1] ?? '')
      if (local) {
        const userPrompt = phase3ChronicleLocal({
          groundedChunk: chunk,
          dmAnswers,
          dmQuestions,
          kbConcat: localKbConcat,
          index,
          total,
          priorTail,
          personaTemplate,
        })
        return { systemPrompt: '', userPrompt }
      }
      // Cloud: split into a stable cacheable prefix (rules + DM Q&A) and a
      // per-chunk user prompt (prior tail + grounded chunk). Persona templates
      // opt out via an empty prefix.
      const parts = phase3ChronicleParts({
        groundedChunk: chunk,
        dmAnswers,
        dmQuestions,
        kbConcat: cloudKbConcat,
        index,
        total,
        priorTail,
        personaTemplate,
        chunkCards: chunkCardsFor(index),
        ...(ledgerBlock ? { ledgerBlock } : {}),
      })
      return { systemPrompt: '', cacheablePrefix: parts.cacheablePrefix, userPrompt: parts.userPrompt }
    },
    onChunkDone: (absoluteIndex, text) => {
      // The writer's "where we are" note goes into the ledger, not the chronicle.
      chunkOutputs[absoluteIndex] = (ledger ? ledger.recordReply(absoluteIndex, text) : text).trim()
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: absoluteIndex,
        totalChunks: chunks.length,
        partial: rebuildAccumulated(),
      })
    },
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) =>
      `Phase 3 (Chronicle) — chunk ${absoluteIndex + 1}/${chunks.length}`,
    phaseId: phase,
    onPipelineEvent: callbacks.onEvent,
  })

  if (ledger) {
    const stats = ledger.stats()
    // Saved only once every part is written (a cancelled run throws above),
    // and not by a resumed run, whose ledger holds only the parts after the
    // pause: what an earlier complete run saved stays.
    const toSave = carry && startIdx === 0 ? ledger.carryLines() : []
    if (toSave.length) await saveLedger(args.campaign!.trim(), args.sessionNumber!, 'run', toSave)
    runLog('pipeline', { event: 'session_ledger', chunks: chunks.length, ...stats, carried: carried?.from ?? null, saved: toSave.length })
    callbacks.onEvent({
      type: 'session_ledger',
      phase,
      asked: stats.asked,
      skipped: stats.skipped,
      bySource: stats.bySource,
      notes: stats.notes,
      unsafeDropped: stats.unsafeDropped,
      ...(carried?.from ? { carried: { ...carried.from, dropped: stats.seedDropped } } : {}),
      ...(toSave.length ? { saved: true } : {}),
    })
  }

  callbacks.onEvent({ type: 'phase_complete', phase })
  return rebuildAccumulated()
}
