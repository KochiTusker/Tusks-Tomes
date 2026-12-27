// How a run's saved state changes as it goes, one function per change. The page
// keeps the state in localStorage and the server in the run's folder, so both
// apply these rather than each keeping its own idea of what a finished phase
// leaves behind.

import type { SessionLedgerState } from '../../contracts/sessionLedger.js'
import type { PipelineEvent } from './pipelineEvents.js'
import { genRefusalId, type FallbackRecord, type RefusalRecord } from './refusalDetection.js'
import type { CheckpointPhaseId } from './runCheckpoint.js'
import type { CondenseOutput, DMQuestion, ExtrasOutput, PhaseId, RefinementState } from './types.js'

type Change = Partial<RefinementState>

/** What the finished step leaves for the next to start from. */
const stepOver = { partialOutput: '', countdownMs: 0 }

export const runChanges = {
  /** On a resume `startChunkIndex` is the part the phase begins at, so the
   *  counter does not read 1 while the work is on part 22. */
  startPhase: (phase: PhaseId, totalChunks: number, startChunkIndex = 0): Change => ({
    status: phase,
    currentPhase: phase,
    currentChunkIndex: startChunkIndex,
    totalChunks,
    countdownMs: 0,
    lastError: undefined,
  }),
  chunkDone: (index: number, partialOutput: string): Change => ({
    currentChunkIndex: index + 1,
    partialOutput,
    countdownMs: 0,
  }),
  completePhase1: (groundedTranscript: string): Change => ({ groundedTranscript, ...stepOver }),
  /** The audit's questions, and the grounded transcript with the audit's
   *  clear-cut fixes applied (unchanged when it made none). */
  completePhase2: (audit: {
    questions: DMQuestion[]
    groundedTranscript: string
    sessionLedger?: SessionLedgerState
  }): Change => ({
    dmQuestions: audit.questions,
    groundedTranscript: audit.groundedTranscript,
    sessionLedger: audit.sessionLedger,
    status: 'awaiting_dm',
    ...stepOver,
  }),
  completePhase3: (chronicle: string): Change => ({ chronicle, ...stepOver }),
  completePhase4: (extras: ExtrasOutput): Change => ({ extras, ...stepOver }),
  completePhase6: (condensed: CondenseOutput): Change => ({ condensed, ...stepOver }),
  /** The one way a run becomes done: with outputs the user picks, any phase
   *  may be the last, so none of them says it. */
  markRunComplete: (): Change => ({ status: 'done', currentPhase: null, ...stepOver }),
}

/** The record of a part the AI refused and nothing repaired, kept with the run
 *  so that the part can be redone later; null for any other event. */
export function refusalFrom(e: PipelineEvent): RefusalRecord | null {
  if (e.type !== 'auto_fallback' || e.reason !== 'claude_refusal' || e.repaired) return null
  return {
    id: e.refusalId ?? genRefusalId(),
    phase: e.phase,
    chunkIndex: e.chunkIndex ?? 0,
    totalChunks: e.totalChunks ?? 0,
    sourceSpan: e.transcriptExcerpt ?? '',
    refusedBy: e.provider,
    refusedText: e.refusedText ?? '',
    marker: e.marker ?? '',
    chunkSizeChars: e.chunkSizeChars,
    repaired: false,
    createdAt: new Date().toISOString(),
  }
}

/** The record of a part the AI refused and another one wrote; null for any
 *  other event. */
export function fallbackFrom(e: PipelineEvent): FallbackRecord | null {
  if (e.type !== 'auto_fallback' || e.reason !== 'claude_refusal' || !e.repaired) return null
  return {
    phase: e.phase,
    chunkIndex: e.chunkIndex ?? 0,
    transcriptExcerpt: e.transcriptExcerpt ?? '',
    refusedText: e.refusedText ?? '',
    replacementText: e.replacementText ?? '',
  }
}

/** The records of refused parts still true once a phase starts writing: one
 *  that writes all of it from its first part asks for them again. */
export function recordsAtStart<T extends { phase: string; repaired?: boolean }>(
  known: T[],
  e: Extract<PipelineEvent, { type: 'phase_start' }>,
): T[] {
  if (e.startChunkIndex || e.quickRecap || e.someLists) return known
  return known.filter((r) => r.repaired || r.phase !== e.phase)
}

/** How many lines seem to be missing so far, after `e`: counted afresh when the
 *  names are corrected from the first part again. */
export function missingLinesAfter(known: number | undefined, e: PipelineEvent): number | undefined {
  if (e.type === 'phase_start') return e.phase === 'phase1_ground' && !e.startChunkIndex ? undefined : known
  return e.type === 'missing_lines' ? (known ?? 0) + e.count : known
}

const CHECKPOINT_PHASES: Partial<Record<PhaseId, CheckpointPhaseId>> = {
  phase1_ground: 1,
  phase2_audit: 2,
  phase3_chronicle: 3,
  phase4_extras: 4,
  phase6_condense: 6,
}

/** A phase as a checkpoint numbers it; null for one that is not paused in. */
export function checkpointPhase(phase: PhaseId | null): CheckpointPhaseId | null {
  return (phase && CHECKPOINT_PHASES[phase]) ?? null
}

/** What a finished run puts in the Saved Chronicles library. */
export function libraryOutputs(state: RefinementState) {
  return {
    extras: state.extras ?? undefined,
    condensed: state.condensed ?? undefined,
    groundedTranscript: state.groundedTranscript || undefined,
    originalTranscript: state.rawTranscript || undefined,
    refusals: state.refusals ?? undefined,
    dmQuestions: state.dmQuestions ?? undefined,
    dmAnswers: state.dmAnswers ?? undefined,
    savedFile: state.savedFile,
    savedFileMark: state.savedFileMark,
  }
}
