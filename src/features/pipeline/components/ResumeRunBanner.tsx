// Banner shown above the Chronicle tab when one or more paused runs are
// on disk. Click "Resume" to pick up at the exact chunk the prior session
// stopped on — handy after a Gemini free-tier daily quota refills overnight.
//
// The banner self-loads on mount and auto-hides when the list is empty.

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { Button } from '@/platform/ui/button'
import { PlayCircle, Trash2, History } from 'lucide-react'
import { Button as DeskButton, Card as DeskCard } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import { formatAgo } from '@/platform/lib/relativeTime'
import { STEP_NAMES } from '../lib/steps'
import { deleteRun, listRuns } from '@shared/engine/pipeline/runStorage'
import { CHECKPOINT_SCHEMA_VERSION, type RunCheckpointSummary } from '@shared/engine/pipeline/runCheckpoint'

const PHASE_LABEL: Record<number, string> = {
  1: 'Phase 1 — Grounding',
  2: 'Phase 2 — Audit',
  3: 'Phase 3 — Chronicle',
  4: 'Phase 4 — Extras',
  6: 'Phase 5 — Condense',
}

/** A checkpoint numbers its steps; the page names them. */
const STEP: Record<number, string> = {
  1: STEP_NAMES.phase1_ground,
  2: STEP_NAMES.phase2_audit,
  3: STEP_NAMES.phase3_chronicle,
  4: STEP_NAMES.phase4_extras,
  6: STEP_NAMES.phase6_condense,
}

function fmtRelative(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const minutes = Math.floor((Date.now() - d.getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

type Props = {
  onResume: (runId: string) => void
  /** Another run is being started just now. */
  disabled?: boolean
}

export function ResumeRunBanner({ onResume, disabled = false }: Props) {
  const [runs, setRuns] = useState<RunCheckpointSummary[]>([])
  const [loading, setLoading] = useState(true)

  const reload = async () => {
    try {
      const r = await listRuns()
      setRuns(r)
    } catch (err) {
      console.warn('[ResumeRunBanner] listRuns failed:', err)
      setRuns([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void reload()
  }, [])

  if (loading || runs.length === 0) return null

  const handleDelete = async (runId: string) => {
    try {
      await deleteRun(runId)
      toast.success('Checkpoint deleted.')
      await reload()
    } catch (err) {
      toast.error(`Delete failed: ${(err as Error).message}`)
    }
  }

  if (DESK) {
    return (
      <DeskCard title="Paused earlier">
        <ul className="w-full divide-y">
          {runs.map((run) => {
            const tooOld = run.schemaVersion !== CHECKPOINT_SCHEMA_VERSION
            const { phase, chunkIndex, totalChunks } = run.progress
            return (
              <li key={run.runId} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3">
                <div className="min-w-[min(100%,16rem)] flex-1">
                  <p className="font-semibold">
                    {run.campaign?.trim() ? `${run.campaign.trim()}, session ${run.sessionNumber}` : `Session ${run.sessionNumber}`}
                  </p>
                  <p className="desk-quiet">
                    {STEP[phase] ?? 'Under way'}
                    {totalChunks > 0 && `, part ${Math.min(chunkIndex + 1, totalChunks)} of ${totalChunks}`}. Paused {formatAgo(run.pausedAt)}
                    {run.pausedReason === 'quota' && ', when your allowance was used up'}.
                  </p>
                  {tooOld && <p className="desk-quiet">An older version of Tomes saved this, so it can&apos;t be carried on. Start the session again.</p>}
                </div>
                <div className="flex flex-wrap gap-3">
                  <DeskButton go={!tooOld} disabled={tooOld || disabled} onClick={() => onResume(run.runId)}>
                    Resume
                  </DeskButton>
                  <DeskButton onClick={() => void handleDelete(run.runId)}>Delete</DeskButton>
                </div>
              </li>
            )
          })}
        </ul>
      </DeskCard>
    )
  }

  return (
    <Card className="border-violet-500/40 bg-violet-500/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="h-4 w-4 text-violet-500" />
          {runs.length === 1 ? '1 paused run' : `${runs.length} paused runs`} on disk
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {runs.map((run) => {
          const incompatible = run.schemaVersion !== CHECKPOINT_SCHEMA_VERSION
          const phaseLabel = PHASE_LABEL[run.progress.phase] ?? `Phase ${run.progress.phase}`
          return (
            <div
              key={run.runId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-violet-500/20 bg-background/60 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {run.campaign || 'Untitled campaign'} — Session {run.sessionNumber}
                </div>
                <div className="text-xs text-muted-foreground">
                  Paused {fmtRelative(run.pausedAt)} · {phaseLabel} · chunk{' '}
                  {run.progress.chunkIndex + 1}/{run.progress.totalChunks}
                  {run.pausedReason === 'quota' ? ' · quota hit' : ''}
                </div>
                {incompatible && (
                  <p className="mt-1 text-xs text-amber-600">
                    Saved by an older version of Tomes (schema v{run.schemaVersion}). Cannot resume —
                    export the partial output instead, then delete.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="default"
                  disabled={incompatible || disabled}
                  onClick={() => onResume(run.runId)}
                >
                  <PlayCircle className="mr-1 h-4 w-4" />
                  Resume
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleDelete(run.runId)}
                  title="Discard this checkpoint"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
