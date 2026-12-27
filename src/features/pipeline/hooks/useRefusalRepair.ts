import { useCallback, type RefObject } from 'react'
import { toast } from 'sonner'
import { otherCampaignOpen } from '@/features/campaigns'
import { updateChronicle } from '@/features/library'
import { missingLines } from '@shared/engine/pipeline/missingLines'
import { buildKbConcat } from '@shared/engine/pipeline/pipeline'
import { quotesInTableOrder } from '@shared/engine/pipeline/quoteOrder'
import {
  repairRefusal,
  spliceProse,
  mergeQuestions,
  mergeExtras,
  type RepairContext,
  type RepairTarget,
} from '@/features/pipeline/lib/repair'
import type { RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
import type { KBDocument } from '@shared/engine/lore/kbDocument'
import type { RefinementState } from '@shared/engine/pipeline/types'
import { askBeforeLeaving } from '@/platform/lib/leaveGuard'
import { holdPage } from '../lib/pageHold'
import type { RefinementActions } from './useRefinementState'

export function useRefusalRepair({
  actions,
  kb,
  campaign,
  sessionNumber,
  stateRef,
}: {
  actions: RefinementActions
  kb: KBDocument[]
  campaign: string
  sessionNumber: number
  stateRef: RefObject<RefinementState>
}): (rec: RefusalRecord, opts: { target: RepairTarget }) => Promise<{ ok: boolean; reason?: string; onlyThisPart?: boolean }> {
  /** Re-process ONE part the AI refused on the AI the user picked and
   *  fold the result back into the run state + Saved Chronicle. Returns
   *  {ok:false, reason} on any failure so the panel can surface it (never a
   *  silent no-op — the original bug). */
  const handleRepairRefusal = useCallback(
    async (
      rec: RefusalRecord,
      opts: { target: RepairTarget },
    ): Promise<{ ok: boolean; reason?: string; onlyThisPart?: boolean }> => {
      const elsewhere = otherCampaignOpen(campaign)
      if (elsewhere) return { ok: false, reason: elsewhere }
      const begun = stateRef.current
      // "Repair all" goes on by itself, and the page may hold another run by now.
      if (!begun.refusals?.some((r) => r.id === rec.id)) {
        return { ok: false, reason: 'That chronicle is no longer on this page, so nothing was changed.' }
      }
      const ctx: RepairContext = {
        groundedTranscript: begun.groundedTranscript,
        rawTranscript: begun.rawTranscript,
        chronicle: begun.chronicle,
        dmQuestions: begun.dmQuestions,
        dmAnswers: begun.dmAnswers,
        kbConcat: buildKbConcat(kb),
        campaign,
        sessionNumber,
        targetWordCount: undefined,
      }
      const release = holdPage()
      const letGo = askBeforeLeaving(() => true)
      const outcome = await repairRefusal(rec, ctx, { target: opts.target }).finally(() => {
        release()
        letGo()
      })
      if (!outcome.ok) return outcome

      // Applied to what the chronicle says now, if it is still here. If another
      // took its place, only its own entry in the library is repaired.
      const now = stateRef.current
      const here =
        now.refusals?.some((r) => r.id === rec.id) === true &&
        (!begun.savedChronicleId || now.savedChronicleId === begun.savedChronicleId)
      if (!here && !begun.savedChronicleId) {
        return { ok: false, reason: 'That chronicle left the page before it was in the library, so there is nothing to repair.' }
      }
      const s = here ? now : begun
      const apply: Partial<RefinementActions> = here ? actions : {}

      // Compute the NEW field values into locals first (stateRef.current won't
      // reflect actions.* until after the next render), apply via actions, AND
      // persist the locals so the library write isn't stale.
      let nextChronicle = s.chronicle
      let nextGrounded = s.groundedTranscript
      let nextDmQuestions = s.dmQuestions
      let nextExtras = s.extras
      let nextCondensed = s.condensed

      if (outcome.kind === 'prose') {
        if (rec.phase === 'phase3_chronicle') {
          const { doc, found, edited } = spliceProse(s.chronicle, rec.marker, outcome.text)
          if (!found) {
            return {
              ok: false,
              reason: 'Repaired text generated, but the marker was no longer in the chronicle (was it edited?).',
            }
          }
          if (edited) toast.info('You had changed that passage, so your words are kept and the new version is below them. Take out the one you don’t want.')
          nextChronicle = doc
          apply.completePhase3?.(doc)
        } else if (rec.phase === 'phase1_ground') {
          const { doc, found } = spliceProse(s.groundedTranscript, rec.sourceSpan, outcome.text)
          if (!found) {
            return {
              ok: false,
              reason: 'Re-grounded text generated, but the original span was no longer in the grounded transcript.',
            }
          }
          nextGrounded = doc
          const count = missingLines(rec.sourceSpan, outcome.text)
          if (count) apply.setMissingLines?.((known) => (known ?? 0) + count)
          apply.completePhase1?.(doc)
        }
      } else if (outcome.kind === 'questions') {
        nextDmQuestions = mergeQuestions(s.dmQuestions, outcome.questions)
        apply.setDMQuestions?.(nextDmQuestions)
      } else if (outcome.kind === 'extras') {
        const base = s.extras ?? { jests: [], gore: [], quotes: [] }
        // The repaired part is no longer one the AI wouldn't do.
        const declined = base.declined?.filter((d) => d.part !== rec.chunkIndex + 1 || d.of !== rec.totalChunks)
        const merged = mergeExtras({ ...base, declined: declined?.length ? declined : undefined }, outcome.extras)
        nextExtras = { ...merged, quotes: quotesInTableOrder(merged.quotes, s.groundedTranscript) }
        apply.completePhase4?.(nextExtras)
      } else if (outcome.kind === 'condense') {
        nextCondensed = s.condensed
          ? {
              ...s.condensed,
              narrative: [s.condensed.narrative, outcome.condensed.narrative].filter(Boolean).join('\n\n'),
              bulletPoints: [...s.condensed.bulletPoints, ...outcome.condensed.bulletPoints],
            }
          : outcome.condensed
        apply.completePhase6?.(nextCondensed)
      }

      // Flip this refusal to repaired in the persisted manifest.
      const nextRefusals = (s.refusals ?? []).map((r) =>
        r.id === rec.id ? { ...r, repaired: true } : r,
      )
      apply.setRefusals?.(nextRefusals)

      // Persist the updated outputs + manifest to the Saved Chronicle.
      const savedId = s.savedChronicleId
      if (savedId) {
        try {
          await updateChronicle(savedId, {
            chronicle: nextChronicle,
            extras: nextExtras ?? undefined,
            condensed: nextCondensed ?? undefined,
            groundedTranscript: nextGrounded || undefined,
            refusals: nextRefusals,
            dmQuestions: nextDmQuestions ?? undefined,
            dmAnswers: s.dmAnswers ?? undefined,
          })
        } catch (err) {
          // The in-memory repair succeeded; only the library write failed.
          // Surface it but don't claim the whole repair failed.
          toast.warning(`Repaired, but couldn't update the saved library copy: ${(err as Error).message}`)
        }
      }
      return { ok: true }
    },
    [actions, campaign, kb, sessionNumber],
  )
  return handleRepairRefusal
}
