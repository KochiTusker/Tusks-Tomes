import { stripTableLaughed } from '../../../contracts/transcriptMarkers.js'
import type { GeminiTier } from '../../providers/providers/index.js'
import { auditParts } from '../auditParts.js'
import { tryParseJson } from '../jsonExtract.js'
import { getLoreCards } from '../../lore/loreCardsClient.js'
import { kbForPhase } from '../../lore/kbCompact.js'
import { nameGuardQuestions } from '../../lore/nameGuard.js'
import { splitVaultMap, withVaultMap } from '../../lore/vaultMapDocs.js'
import { settingsInForce } from '../../platform/settingsInForce.js'
import {
  mergeListenerQuestions,
  parseListenerQuestions,
  type ListenerQuestion,
  type SessionLedgerState,
} from '../../../contracts/sessionLedger.js'
import type { CloudProvider } from '../../providers/profiles.js'
import type { PhaseTarget } from '../../routing/sessions.js'
import { phase2Audit, phase2AuditLocal } from '../prompts.js'
import type { KBDocument } from '../../lore/kbDocument.js'
import { toAsk, type DMQuestion, type PhaseId } from '../types.js'
import { applyAuditFixes, parseProposedFixes, type AppliedFix, type ProposedFix } from '../auditFixes.js'
import { buildKbConcat } from '../buildKbConcat.js'
import { chunkedGenerate } from '../chunkedGenerate.js'
import { neverShown } from '../../../lib/neverShown.js'
import { chunkSizeForPhase, resolvePhaseModel, isLocalTarget } from '../phaseModel.js'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents.js'
import type { PipelineCallbacks } from '../pipelineEvents.js'
import { asDrafted, checkQuestions, sceneNote, type DraftQuestion } from '../questionCheck.js'
import { stretchOf } from '../wholeAnswer.js'
import { runLog } from '../../platform/runContext.js'

/** What the audit produces: questions for the DM, and the grounded
 *  transcript with any clear-cut transcription slips fixed (see
 *  auditFixes.ts). `groundedTranscript` is the input unchanged when no fix
 *  passed the guard. */
export type AuditResult = {
  questions: DMQuestion[]
  groundedTranscript: string
  fixes: AppliedFix[]
  /** "Keep a session ledger" (G5) was on: the listener's questions the audit
   *  raised, for the chronicle. Absent when it was off. */
  sessionLedger?: SessionLedgerState
}

export async function runPhase2(args: {
  rawTranscript: string
  groundedTranscript: string
  kb: KBDocument[]
  callbacks: PipelineCallbacks
  model?: string
  phaseTarget?: PhaseTarget
  cloudProvider?: CloudProvider
  geminiTier?: GeminiTier
  geminiPaidOnlyModels?: string[]
  allPhasesFast?: boolean
  safetyMultiplier?: number | (() => number)
}): Promise<AuditResult> {
  const { rawTranscript, groundedTranscript, kb, callbacks } = args
  const phase: PhaseId = 'phase2_audit'
  // The audit prompt has always told the model to weigh candidates against
  // the Knowledge Base and to flag contradictions with canon — but the lore
  // was never actually passed in, so it was judging against something it
  // could not see. kbForPhase gives this phase the compact form.
  // The vault map, when there is one, goes in front of the lore on every
  // chunk and is kept out of compaction, so the model always knows which
  // notes below are worth weighing before it reads them.
  const { mapText, docs } = splitVaultMap(kb)
  const kbConcat = withVaultMap(mapText, kbForPhase(phase, buildKbConcat(docs)).text)

  const phase2ChunkSize = chunkSizeForPhase({
    phase: 'p2',
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    phaseTarget: args.phaseTarget,
    model: resolvePhaseModel(args.model, 'pro'),
    allPhasesFast: args.allPhasesFast,
  })
  // The audit reads the transcript without the laugh marks; its fixes are put
  // in the marked one.
  const parts = auditParts(stripTableLaughed(rawTranscript), stripTableLaughed(groundedTranscript), phase2ChunkSize)
  const rawChunks = parts.map((part) => part.raw)
  const groundedChunks = parts.map((part) => part.grounded)
  const total = parts.length

  callbacks.onEvent({ type: 'phase_start', phase, totalChunks: total })

  const drafts: DraftQuestion[] = []
  const proposedFixes: Array<{ chunkIndex: number; chunk: string; fixes: ProposedFix[] }> = []
  const phase2Local = isLocalTarget(args.phaseTarget, args.cloudProvider)
  // "Keep a session ledger" (G5): a cloud audit also lists listener's
  // questions. A local audit's prompt is left as it is; the chronicle still
  // keeps the ledger, just without questions.
  const ledgerOn = settingsInForce().sessionLedger
  const listenerQuestions = ledgerOn && !phase2Local
  const listenerByChunk: ListenerQuestion[][] = []
  // "Check questions against the whole session" (questionCheck.ts): a cloud
  // audit only, since a small local model asks more on purpose.
  const wholeSession = settingsInForce().wholeSessionQuestions && !phase2Local
  const promptExtras = { ...(listenerQuestions ? { listenerQuestions } : {}), ...(wholeSession ? { sceneNote: true } : {}) }
  const scenes = Array.from({ length: total }, () => '')
  // Where each audit part starts in the session (0 to 1), so a listener's
  // question is answered at the part of the chronicle where it was raised.
  const groundedChars = groundedChunks.reduce((n, c) => n + c.length, 0) || 1
  const chunkStarts = groundedChunks.map((_, i) => groundedChunks.slice(0, i).reduce((n, c) => n + c.length, 0) / groundedChars)
  const placeholderChunks = Array.from({ length: total }, () => '')

  // Audit-skip: when Phase 1 produced grounded text byte-identical to
  // the raw input for a chunk, there's nothing for the audit to flag —
  // the model would return `[]` after a full prompt round trip. Pre-
  // compute the diff so chunkedGenerate can skip the API call entirely.
  // Whitespace normalisation handles trailing-newline differences that
  // wouldn't affect content judgement.
  const normalise = (s: string) => s.replace(/\s+/g, ' ').trim()
  const skipMask = new Array<boolean>(total)
  let skippedCount = 0
  for (let i = 0; i < total; i++) {
    if (normalise(rawChunks[i]) === normalise(groundedChunks[i])) {
      skipMask[i] = true
      skippedCount += 1
    }
  }

  const auditRequest = (index: number, rawChunk: string, groundedChunk: string) => {
    const promptArgs = { rawChunk, groundedChunk, kbConcat, index, total }
    // Local model: aggressive uncertainty surfacing. Cloud: conservative
    // (only ask when truly necessary). Same JSON output shape.
    const userPrompt = phase2Local
      ? phase2AuditLocal(promptArgs)
      : phase2Audit({ ...promptArgs, ...promptExtras })
    return { systemPrompt: '', userPrompt }
  }

  await chunkedGenerate({
    chunks: placeholderChunks,
    tier: 'pro',
    modelOverride: args.model,
    phaseTarget: args.phaseTarget,
    cloudProvider: args.cloudProvider,
    geminiTier: args.geminiTier,
    geminiPaidOnlyModels: args.geminiPaidOnlyModels,
    shouldSkip: (i) => skipMask[i] === true,
    skipText: () => '[]', // empty JSON array — the parser below recognises it
    // JSON phase: an unrepaired refusal becomes a valid empty array
    // (no inline banner — it would break parsing). The grounded span + chunk
    // size are recorded so a repair can re-run the audit on just this chunk.
    refusalMarker: () => '[]',
    parallelPrep: true,
    expectJson: '[',
    answers: 'list',
    buildPieceRequest: (index, from, to) =>
      auditRequest(index, stretchOf(rawChunks[index], from, to), stretchOf(groundedChunks[index], from, to)),
    refusalSourceSpan: (i) => groundedChunks[i],
    chunkSizeChars: phase2ChunkSize,
    buildRequest: (_chunk, index) => auditRequest(index, rawChunks[index], groundedChunks[index]),
    onChunkDone: (absoluteIndex, text) => {
      const parsed = tryParseJson<DMQuestion[]>(text, '[')
      if (Array.isArray(parsed)) {
        // Two parts can raise the same question, and so can the pieces of one
        // part: it is asked once. An answer goes by its id, so no two share one.
        const seen = new Set(drafts.map((q) => q.question.trim().toLowerCase()))
        const ids = new Set(drafts.map((q) => q.id))
        const idFor = (given: string | undefined, j: number): string => {
          let id = given || `q-${absoluteIndex + 1}-${j + 1}`
          for (let n = 1; ids.has(id); n++) id = `q-${absoluteIndex + 1}-${j + n}`
          ids.add(id)
          return id
        }
        const novel = parsed
          .filter((q) => {
            if (!q || typeof q !== 'object' || !q.question || neverShown(`${q.question}\n${q.context ?? ''}`)) return false
            const asked = String(q.question).trim().toLowerCase()
            return !seen.has(asked) && Boolean(seen.add(asked))
          })
          .map((q, j) => ({
            id: idFor(q.id, j),
            question: q.question,
            context: q.context,
            part: absoluteIndex,
            ...(wholeSession && typeof (q as DraftQuestion).about === 'string' ? { about: (q as DraftQuestion).about } : {}),
          }))
        drafts.push(...novel)
        if (wholeSession) scenes[absoluteIndex] = sceneNote(parsed)
        if (listenerQuestions) listenerByChunk[absoluteIndex] = parseListenerQuestions(parsed, chunkStarts[absoluteIndex])
        const fixes = parseProposedFixes(parsed)
        if (fixes.length > 0) {
          proposedFixes.push({ chunkIndex: absoluteIndex, chunk: groundedChunks[absoluteIndex], fixes })
        }
      } else {
        console.warn(`[phase2] chunk ${absoluteIndex} returned non-JSON; skipping (${text.length} characters).`)
      }
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: absoluteIndex,
        totalChunks: total,
        partial: JSON.stringify(drafts.map(asDrafted), null, 2),
      })
    },
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) => `Phase 2 (Audit) — chunk ${absoluteIndex + 1}/${total}`,
    phaseId: phase,
    onPipelineEvent: callbacks.onEvent,
  })

  if (skippedCount > 0) {
    callbacks.onEvent({
      type: 'audit_skipped',
      phase,
      skippedChunks: skippedCount,
      totalChunks: total,
    })
  }

  const allQuestions = wholeSession
    ? await checkQuestions({
        drafts,
        scenes,
        parts: groundedChunks,
        kbConcat,
        route: {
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
        },
      })
    : drafts.map(asDrafted)

  // Fixes are applied once, after every chunk is in, so each is checked
  // against the whole transcript (a fix must name text that occurs exactly
  // once) and the chunk boundaries the audit read by stay fixed throughout.
  const fixed = applyAuditFixes(groundedTranscript, proposedFixes)
  if (fixed.applied.length > 0 || fixed.rejected > 0) {
    callbacks.onEvent({
      type: 'audit_fixes',
      phase,
      applied: fixed.applied.length,
      rejected: fixed.rejected,
    })
  }

  // The unknown-name guard ("Send lore as cards", G4): a name the lore does
  // not know that sounds like one it does becomes a question for the DM, so
  // it is settled before the chronicle can turn it into a new character.
  // Code only, after the fixes, so a slip the audit already fixed is not asked.
  if (settingsInForce().loreCards) {
    const cards = await getLoreCards()
    if (cards) {
      const guard = nameGuardQuestions(stripTableLaughed(fixed.text), cards, toAsk(allQuestions).map((q) => q.question))
      allQuestions.push(...guard)
      if (guard.length > 0) runLog('pipeline', { event: 'name_guard', questions: guard.length })
    }
  }

  const sessionLedger: SessionLedgerState | undefined = ledgerOn
    ? { listenerQuestions: mergeListenerQuestions(listenerByChunk.filter(Boolean)) }
    : undefined
  if (sessionLedger) runLog('pipeline', { event: 'listener_questions', count: sessionLedger.listenerQuestions.length })

  callbacks.onEvent({ type: 'phase_complete', phase })
  return { questions: allQuestions, groundedTranscript: fixed.text, fixes: fixed.applied, ...(sessionLedger ? { sessionLedger } : {}) }
}
