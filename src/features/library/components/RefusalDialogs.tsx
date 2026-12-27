// The boxes for the parts of a session the AI refused: writing them again with
// another AI, and checking what another AI wrote in their place.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { repairChoices, type FallbackRecord, type RefusalRecord, type RepairTarget } from '@/features/pipeline'
import { getProvidersSummary, listConfiguredCloudKeyOptions, type CloudKeyOption } from '@/features/providers'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'

const PHASE_LABEL: Record<string, string> = {
  phase1_ground: 'Grounding',
  phase2_audit: 'Audit (DM questions)',
  phase3_chronicle: 'Chronicle',
  phase4_extras: 'Extras',
  phase6_condense: 'Condense',
}

/** Pop-up to have the parts an AI refused written again by any AI connected here.
 *  Each row re-runs just that chunk and splices/merges the result back in. */
export function RefusalRepairModal({
  open,
  onOpenChange,
  refusals,
  onRepair,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  refusals: RefusalRecord[]
  onRepair: (rec: RefusalRecord, opts: { target: RepairTarget }) => Promise<{ ok: boolean; reason?: string; onlyThisPart?: boolean }>
}) {
  // null until the connections have been read. `plans`: those signed in to.
  const [connected, setConnected] = useState<{ options: CloudKeyOption[]; plans: CloudKeyOption[] } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [done, setDone] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [repairingAll, setRepairingAll] = useState(false)

  useEffect(() => {
    if (!open) return
    let gone = false
    void getProvidersSummary().then(
      (summary) => {
        const options = listConfiguredCloudKeyOptions(summary)
        if (!gone) setConnected({ options, plans: options.filter((o) => summary.signedIn?.some((slot) => slot === o.slot)) })
      },
      () => !gone && setConnected({ options: [], plans: [] }),
    )
    return () => {
      gone = true
    }
  }, [open])

  const pending = refusals.filter((r) => !r.repaired && !done[r.id])
  const choices = repairChoices(connected?.options ?? [], (pending[0] ?? refusals[0])?.refusedBy, connected?.plans)
  const target = choices.find((c) => c.id === picked) ?? choices[0]

  const repairOne = async (rec: RefusalRecord): Promise<'done' | 'not this part' | 'failed'> => {
    if (!target) return 'failed'
    setBusy((b) => ({ ...b, [rec.id]: true }))
    setErrors((e) => ({ ...e, [rec.id]: '' }))
    try {
      const res = await onRepair(rec, { target })
      if (res.ok) {
        setDone((d) => ({ ...d, [rec.id]: true }))
        toast.success(`Repaired ${PHASE_LABEL[rec.phase] ?? rec.phase} chunk ${rec.chunkIndex + 1}.`)
        return 'done'
      }
      setErrors((e) => ({ ...e, [rec.id]: res.reason ?? 'Repair failed.' }))
      toast.error(res.reason ?? 'Repair failed.')
      return res.onlyThisPart ? 'not this part' : 'failed'
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err)
      setErrors((e) => ({ ...e, [rec.id]: msg }))
      toast.error(msg)
      return 'failed'
    } finally {
      setBusy((b) => ({ ...b, [rec.id]: false }))
    }
  }

  const repairAll = async () => {
    setRepairingAll(true)
    try {
      // One at a time, so that a connection that can't answer says so once
      // instead of on every row. A part it won't write says nothing of the next.
      for (const rec of refusals.filter((r) => !r.repaired && !done[r.id])) {
        if ((await repairOne(rec)) === 'failed') break
      }
    } finally {
      setRepairingAll(false)
    }
  }

  const hasPhase1 = refusals.some((r) => !r.repaired && r.phase === 'phase1_ground')

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Review &amp; Repair Refusals</DialogTitle>
          <DialogDescription>
            The AI refused these parts or stopped part-way, so they are missing or cut short here. Pick an
            AI to write just those parts again. What it writes goes back where it belongs; a condensed part goes at the end.
          </DialogDescription>
        </DialogHeader>

        <div className="mb-3 flex flex-wrap items-center gap-3">
          {connected?.options.length === 0 ? (
            <p className="text-sm">No AI is connected. Connect one in Settings → AI and models first.</p>
          ) : (
            <label className="flex items-center gap-2 text-xs font-medium">
              Write them with
              <select
                className="rounded border border-border bg-background px-2 py-1 text-sm font-normal"
                value={target?.id ?? ''}
                disabled={!target || repairingAll}
                onChange={(e) => setPicked(e.target.value)}
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button size="sm" onClick={() => void repairAll()} disabled={!target || repairingAll || pending.length === 0}>
            {repairingAll ? 'Repairing…' : `Repair all (${pending.length})`}
          </Button>
          {target && <p className="text-sm">{target.pays}</p>}
        </div>

        {hasPhase1 && (
          <p className="mb-3 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
            ⚠ A grounding (Phase 1) repair re-grounds the source span, but the chronicle and extras
            were already written from the ungrounded text — they may need regenerating afterwards.
          </p>
        )}

        <div className="space-y-4">
          {refusals.length === 0 && (
            <p className="text-sm text-muted-foreground">No unrepaired refusals — nothing to repair.</p>
          )}
          {refusals.map((rec) => {
            const isDone = rec.repaired || done[rec.id]
            return (
              <div key={rec.id} className="rounded-md border border-border p-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  {PHASE_LABEL[rec.phase] ?? rec.phase} · chunk {rec.chunkIndex + 1}
                  {rec.totalChunks ? `/${rec.totalChunks}` : ''}
                  {isDone && <span className="ml-2 text-green-600 dark:text-green-400">repaired ✓</span>}
                </p>

                <details className="mb-2">
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    Source span (what was said) — {rec.sourceSpan.length.toLocaleString()} chars
                  </summary>
                  <div className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs">
                    {rec.sourceSpan || '(unavailable)'}
                  </div>
                </details>

                {rec.refusedText && (
                  <details className="mb-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      What the AI answered instead
                    </summary>
                    <div className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs">
                      {rec.refusedText}
                    </div>
                  </details>
                )}

                <div className="mt-2 flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!target || isDone || busy[rec.id] || repairingAll}
                    onClick={() => void repairOne(rec)}
                  >
                    {busy[rec.id] ? 'Repairing…' : isDone ? 'Repaired' : 'Repair this chunk'}
                  </Button>
                  {errors[rec.id] && (
                    <span className="text-xs text-rose-600 dark:text-rose-400">{errors[rec.id]}</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Pop-up to review each failsafe-repaired chunk: read the transcript span,
 *  edit the wording the other AI wrote, and apply it back into the chronicle. */
export function FallbackReviewModal({
  open,
  onOpenChange,
  fallbacks,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  fallbacks: FallbackRecord[]
  onApply: (index: number, edited: string) => { ok: boolean; reason?: string }
}) {
  // Per-item draft text. Keyed by index; initialised lazily from the record's
  // replacementText the first time the modal renders an item.
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [applied, setApplied] = useState<Record<number, boolean>>({})

  const draftFor = (i: number) => drafts[i] ?? fallbacks[i]?.replacementText ?? ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Review &amp; ground fallbacks</DialogTitle>
          <DialogDescription>
            Claude Code looked like it refused these chunks, so the AI you chose for that wrote them. Check each
            against the transcript, edit the wording, and apply it back into the chronicle.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {fallbacks.length === 0 && (
            <p className="text-sm text-muted-foreground">No fallbacks this run.</p>
          )}
          {fallbacks.map((fb, i) => (
            <div key={i} className="rounded-md border border-border p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                {fb.phase.replace('_', ' ')} · chunk {fb.chunkIndex + 1}
                {fb.replacementText ? '' : ' · ⚠ not repaired'}
              </p>

              <details className="mb-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">
                  Transcript span (what was said) — {fb.transcriptExcerpt.length.toLocaleString()} chars
                </summary>
                <div className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs">
                  {fb.transcriptExcerpt || '(unavailable)'}
                </div>
              </details>

              {fb.refusedText && (
                <details className="mb-2">
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    What the AI answered instead
                  </summary>
                  <div className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs">
                    {fb.refusedText}
                  </div>
                </details>
              )}

              <label className="mb-1 block text-xs font-medium">Your wording (edit freely)</label>
              <textarea
                className="min-h-32 w-full rounded border border-border bg-background p-2 text-sm"
                value={draftFor(i)}
                onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
              />
              <div className="mt-2 flex items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const res = onApply(i, draftFor(i))
                    if (res.ok) {
                      setApplied((a) => ({ ...a, [i]: true }))
                      toast.success(`Applied your edit to chunk ${fb.chunkIndex + 1}.`)
                    } else {
                      toast.error(res.reason ?? 'Could not apply this edit.')
                    }
                  }}
                >
                  Apply to chronicle
                </Button>
                {applied[i] && <span className="text-xs text-green-600 dark:text-green-400">Applied ✓</span>}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
