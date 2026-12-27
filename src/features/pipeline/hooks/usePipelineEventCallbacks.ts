import { useMemo, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { vlog } from '@/features/maintenance'
import type { PipelineEvent } from '@shared/engine/pipeline/pipeline'
import { showCleanupToast, showPreGroundToast } from '@/features/pipeline/lib/pipelineToasts'
import { missingLinesAfter, fallbackFrom, refusalFrom, recordsAtStart } from '@shared/engine/pipeline/runState'
import type { QuotaKind } from '../components/RateLimitDialog'
import type { RetryState } from '../components/RetryBanner'
import type { RefinementActions } from './useRefinementState'

/** What the rate-limit dialog shows while it is open. */
export type RateLimitDialogState = {
  quotaKind: QuotaKind
  phaseLabel: string
  // Verbose-dialog payload — every field is best-effort, the dialog
  // gracefully degrades when any is missing.
  provider: 'gemini' | 'local' | 'claudeCode' | 'codex' | 'openrouter'
  activeTier: 'free' | 'paid' | 'auto'
  model: string
  keyFingerprint?: string
  requestsInLastMinute?: number
  rpmCap?: number
  tpmCap?: number
  permanentlyOnFallback: boolean
}

/** The run's event handler: every PipelineEvent goes to the verbose log and
 *  becomes the state change, banner or toast the Chronicle tab shows. */
export function usePipelineEventCallbacks({
  actions,
  setRetryState,
  setRateLimitDialog,
}: {
  actions: RefinementActions
  setRetryState: Dispatch<SetStateAction<RetryState | null>>
  setRateLimitDialog: Dispatch<SetStateAction<RateLimitDialogState | null>>
}) {
  const callbacks = useMemo(
    () => ({
      onEvent: (e: PipelineEvent) => {
        // Mirror every PipelineEvent into the verbose ring buffer so
        // window.__tusk.dumpRecentEvents() shows the full event timeline
        // even when no diagnostic toast fired. Cheap when verbose is off
        // (just a push to the bounded ring).
        vlog('pipeline', e)
        switch (e.type) {
          case 'phase_start':
            // Forward the optional resumed startChunkIndex so the UI
            // counter primes correctly instead of briefly showing
            // "chunk 1/N" while the loop is actually working on chunk N.
            actions.startPhase(e.phase, e.totalChunks, e.startChunkIndex ?? 0)
            actions.changeRefusals((known) => recordsAtStart(known, e))
            actions.setFallbacks((known) => recordsAtStart(known, e))
            actions.setMissingLines((known) => missingLinesAfter(known, e))
            break
          case 'chunk_done':
            actions.onChunkDone(e.index, e.partial)
            // A successful chunk means any pending retry resolved — drop
            // the banner so it doesn't linger past its useful life.
            setRetryState(null)
            break
          case 'countdown':
            actions.onCountdown(e.msRemaining)
            break
          case 'retry_waiting':
            // Provider hit a transient error and is pausing. Show the
            // countdown banner so the UI doesn't look hung.
            setRetryState({
              phase: e.phase,
              attempt: e.attempt,
              maxAttempts: e.maxAttempts,
              resumeAt: Date.now() + e.waitMs,
            })
            break
          case 'phase_complete':
            // handled by per-phase completion in runAll
            break
          case 'cleanup':
            showCleanupToast(e.report)
            break
          case 'pre_ground':
            showPreGroundToast(e.report)
            break
          case 'quota_exhausted':
            // Surface the dialog. The chunk loop continues retrying
            // internally; the user's choice either lets it keep going
            // (slow down / fallback) or aborts (stop / pause).
            // Carries the verbose payload (key fingerprint, recent-call
            // count, RPM/TPM caps, permanent-fallback flag) so the dialog
            // can produce specific advice instead of a generic message.
            setRateLimitDialog({
              quotaKind: e.quotaKind,
              phaseLabel: `${e.phase.replace('_', ' ')} — ${e.provider} ${e.tier}`,
              provider: e.provider,
              activeTier: e.tier,
              model: e.model,
              keyFingerprint: e.keyFingerprint,
              requestsInLastMinute: e.requestsInLastMinute,
              rpmCap: e.rpmCap,
              tpmCap: e.tpmCap,
              permanentlyOnFallback: e.permanentlyOnFallback ?? false,
            })
            break
          case 'auto_fallback':
            if (e.reason === 'claude_refusal') {
              // The AI refused/blanked a chunk. A repaired one goes to the
              // post-run review modal, which is about what the other AI wrote; one
              // that was NOT repaired is persisted as a repairable
              // RefusalRecord instead.
              if (e.repaired) {
                const written = fallbackFrom(e)
                if (written) actions.setFallbacks((before) => [...before, written])
                toast.warning(
                  `Claude Code looked like it refused chunk ${(e.chunkIndex ?? 0) + 1} — ` +
                    `the AI you chose for that redid it. Review & ground it from the chronicle when the run finishes.`,
                )
              } else {
                // Unrepaired: marked in the document + recorded for targeted
                // repair. Persist via a ref-backed accumulator (avoids the
                // stale-closure race when multiple refusals fire in a row).
                const rec = refusalFrom(e)
                if (rec) actions.changeRefusals((known) => [...known, rec])
                toast.warning(
                  `The AI didn't write all of part ${(e.chunkIndex ?? 0) + 1}. ` +
                    `Once the run finishes, “Repair what is missing” has it written again.`,
                )
              }
              break
            }
            toast.info(
              e.reason === 'hard_zero_quota'
                ? 'Switched to the fallback Gemini key (zero quota on the primary).'
                : e.reason === 'repeated_exhaustion'
                  ? 'Switched to the fallback Gemini key after repeated rate-limiting.'
                  : `Free Gemini ${e.model ?? ''} was overloaded on chunk ${(e.chunkIndex ?? 0) + 1}; recovered via the Paid key.`,
            )
            break
          case 'audit_skipped':
            // Diagnostic toast — surfaces the Phase 2 optimisation when it
            // actually fires. The user sees "saved N calls" rather than
            // wondering why Phase 2 was fast.
            toast.info(
              `Phase 2 audit skipped ${e.skippedChunks}/${e.totalChunks} chunks ` +
                `(grounded text was identical to raw — no clarifications to ask).`,
            )
            break
          case 'audit_fixes':
            if (e.applied > 0) {
              toast.info(
                `Phase 2 fixed ${e.applied} misheard word${e.applied === 1 ? '' : 's'} or name${e.applied === 1 ? '' : 's'} ` +
                  `in the transcript.` +
                  (e.rejected > 0 ? ` ${e.rejected} other suggestion${e.rejected === 1 ? ' was' : 's were'} left alone as not clear-cut.` : ''),
              )
            }
            break
          case 'session_ledger': {
            // "Keep a session ledger": where the listener's questions were answered.
            if (e.asked === 0 && e.notes === 0 && !e.carried && !e.saved) break
            const b = e.bySource
            const found = b.ledger + b.chunk + b.previous + b.session + b.cards
            const considered = e.asked - e.skipped
            toast.info(
              `Session ledger: ${found} of ${considered} listener's question${considered === 1 ? '' : 's'} answered ` +
                `(${b.ledger} already in the ledger, ${b.chunk} in the part itself, ${b.previous} from the part before, ` +
                `${b.session} from earlier in the session, ${b.cards} from your lore); ${b.unanswered} left vague. ` +
                (e.skipped > 0 ? `${e.skipped} more not matched to a part. ` : '') +
                `${e.notes} "where we are" note${e.notes === 1 ? '' : 's'} kept.` +
                (e.unsafeDropped > 0 ? ` ${e.unsafeDropped} line${e.unsafeDropped === 1 ? '' : 's'} with a misheard name left out.` : '') +
                (e.carried
                  ? ` Started from session ${e.carried.fromSession}'s ${e.carried.kind === 'saved' ? 'saved ledger' : e.carried.kind === 'starter' ? 'condensed chronicle (starter ledger built and kept)' : 'catch-up points'}: ${e.carried.lines - e.carried.dropped} line${e.carried.lines - e.carried.dropped === 1 ? '' : 's'}${e.carried.dropped > 0 ? ` (${e.carried.dropped} left out)` : ''}.`
                  : '') +
                (e.saved ? ' Ledger saved for the next session.' : ''),
            )
            break
          }
          case 'prep_one_at_a_time': {
            // "Run prep steps side by side" met the provider's rate limit.
            const step = { phase1_ground: 'Grounding', phase2_audit: 'The audit', phase4_extras: 'Extras', phase6_condense: 'Condense' }[e.phase as string] ?? 'This step'
            toast.info(`${step} reached your provider's rate limit, so its remaining chunks are running one at a time. Nothing is lost.`)
            break
          }
          case 'missing_lines':
            actions.setMissingLines((known) => missingLinesAfter(known, e))
            break
          case 'speaker_dropout':
            // Phase 1's speaker-detach optimisation lost > 15% of markers.
            // Surface so the user can opt out of detach on the next run if
            // attribution quality suffered.
            toast.warning(
              `Speaker attribution: ${(e.dropoutRate * 100).toFixed(0)}% of ` +
                `${e.sourceLines} lines lost their bracket during grounding. ` +
                `Consider running again without the speaker-detach optimisation if ` +
                `the chronicle attributes dialogue incorrectly.`,
            )
            break
          case 'tier_escalated':
            // The pipeline auto-escalated a Free-tier dispatch to Paid for
            // a paid-only model. Surface so the user understands why their
            // Free-tier run is touching Paid budget for this phase.
            toast.info(
              `${e.phase.replace('_', ' ')}: model "${e.model}" requires the Paid tier — ` +
                `this phase will dispatch to the Paid Gemini singleton for its chunks.`,
            )
            break
        }
      },
    }),
    [actions]
  )
  return callbacks
}
