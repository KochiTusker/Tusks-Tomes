import { chunkText } from '../chunker.js'
import { compactKb } from '../../lore/kbCompact.js'
import { phase5PolishLocal } from '../prompts.js'
import type { KBDocument } from '../../lore/kbDocument.js'
import type { PhaseId } from '../types.js'
import { buildKbConcat } from '../buildKbConcat.js'
import { chunkedGenerate } from '../chunkedGenerate.js'
import { holdsMarkedPart } from '../wholeAnswer.js'
import { chunkSizeForPhase, isLocalTarget } from '../phaseModel.js'
import type { PhaseTarget } from '../../routing/sessions.js'
import { providerEventForwarder, retryWaitingForwarder } from '../pipelineEvents.js'
import type { PipelineCallbacks } from '../pipelineEvents.js'

/**
 * Final review sweep over the chronicle. Runs only when the chronicle was
 * written by a local model, and on that same model — the cloud chronicle from
 * Phase 3 is already high quality. The polish pass
 * catches residual lore-spelling errors that crept in chunk-by-chunk, smooths
 * rough chunk-boundary transitions, removes OOC residue that slipped past
 * Phase 3's filter, and tightens verbose sections.
 *
 * Re-uses the compact-KB glossary so the polish prompt stays in budget for
 * a 16k-context local model.
 */
export async function runPhase5Polish(args: {
  chronicle: string
  kb: KBDocument[]
  callbacks: PipelineCallbacks
  /** The chronicle phase's target: Polish has no routing of its own. */
  phaseTarget?: PhaseTarget
  /** Optional persona template (local-only — phase 5 never runs cloud). */
  personaTemplate?: string
  safetyMultiplier?: number | (() => number)
}): Promise<string> {
  const { chronicle, kb, callbacks, personaTemplate, phaseTarget } = args
  const phase: PhaseId = 'phase5_polish'

  // Cloud doesn't need polish — its chronicle is already accurate. Pass through.
  if (!isLocalTarget(phaseTarget)) return chronicle

  if (!chronicle.trim()) return chronicle

  const kbConcat = compactKb(buildKbConcat(kb)).text
  const chunks = chunkText(chronicle, chunkSizeForPhase({ phase: 'p5', phaseTarget }))

  callbacks.onEvent({ type: 'phase_start', phase, totalChunks: chunks.length })

  const marked = holdsMarkedPart(chunks)
  let polished = ''

  await chunkedGenerate({
    chunks,
    tier: 'pro',
    phaseTarget,
    buildRequest: (chunk, index, total) => {
      const priorTail = polished.slice(-1500)
      const userPrompt = phase5PolishLocal({
        chronicleChunk: chunk,
        kbConcat,
        index,
        total,
        priorTail,
        personaTemplate,
      })
      return { systemPrompt: '', userPrompt }
    },
    // The chronicle is already written, so a part the model won't polish stays
    // as it was, and so does one holding any of a part that Repair looks for.
    refusalMarker: (i) => chunks[i],
    answers: 'rewrite',
    shouldSkip: (i) => marked[i],
    skipText: (i) => chunks[i],
    onChunkDone: (absoluteIndex, text) => {
      polished = polished ? `${polished}\n\n${text.trim()}` : text.trim()
      callbacks.onEvent({
        type: 'chunk_done',
        phase,
        index: absoluteIndex,
        totalChunks: chunks.length,
        partial: polished,
      })
    },
    signal: callbacks.signal,
    onCountdown: (ms) => callbacks.onEvent({ type: 'countdown', phase, msRemaining: ms }),
    onProviderEvent: providerEventForwarder(phase, callbacks),
    onRetry: retryWaitingForwarder(phase, callbacks),
    safetyMultiplier: args.safetyMultiplier,
    contextLabel: (absoluteIndex) =>
      `Phase 3.5 (Polish) — chunk ${absoluteIndex + 1}/${chunks.length}`,
    phaseId: phase,
    onPipelineEvent: (e) => { if (!(e.type === 'auto_fallback' && e.reason === 'claude_refusal' && !e.repaired)) callbacks.onEvent(e) },
  })

  callbacks.onEvent({ type: 'phase_complete', phase })
  return polished
}
