// Output picker — sits between the DM-questions step and the actual run.
// User picks which of {Chronicle, Extras, Condensed, Quick recap} this run should
// produce. Selection persists across runs via localStorage so a returning
// user resumes their preferred shape.
//
// Phase dependency note: Condensed and Quick recap (both Phase 6) require
// Chronicle (Phase 3) because they are written from the chronicle text.
// OutputChoices enforces this. No direct-condense path today.

import { useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Button } from '@/platform/ui/button'
import { Play, Sparkles } from 'lucide-react'
import type { OutputSelection } from '@shared/engine/pipeline/types'
import { Button as DeskButton, Card as DeskCard } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import { useChronicleLength } from '@/features/library'
import { LengthNote } from './LengthNote'
import { OutputChoices } from './OutputChoices'

type Props = {
  /** Initial selection — typically the value persisted in localStorage
   *  (caller wires this via useLocalStorage). */
  initial: OutputSelection
  /** Fired when the user clicks "Run with selection". The caller is
   *  responsible for persisting + dispatching the pipeline. */
  onConfirm: (selection: OutputSelection, funnyMoments: string) => void
  /** The run's "moments I found funny" notes so far (per run, unlike the
   *  selection, which persists across runs). */
  initialFunnyMoments?: string
  /** The notes typed so far, when their box is left, so going back a step or a
   *  reload keeps them. */
  onFunnyMoments?: (funnyMoments: string) => void
  /** Fired when the user clicks "Back" so they can change DM answers. */
  onBack?: () => void
  /** Approximate chunk count from the grounded transcript so we can show
   *  a rough cost-hint per phase. Optional. */
  estimatedChunks?: number
  /** What the chronicle is written from, for how long it should be. */
  transcript: string
}

export function OutputPicker({
  initial,
  onConfirm,
  onBack,
  estimatedChunks,
  transcript,
  initialFunnyMoments = '',
  onFunnyMoments,
}: Props) {
  const [selection, setSelection] = useState(initial)
  const length = useChronicleLength(transcript)
  const [funnyMoments, setFunnyMoments] = useState(initialFunnyMoments)

  const { chronicle, extras, condensed, quickRecap = false } = selection
  const noneSelected = !chronicle && !extras && !condensed && !quickRecap
  // The slider at 0% means no condensed version, as its note says.
  const condensedWillRun = condensed && selection.condensePercentage > 0

  function onRun() {
    if (noneSelected) return
    onConfirm({ ...selection, condensed: condensedWillRun, quickRecap }, funnyMoments)
  }

  const choices = (
    <>
      <OutputChoices
        value={selection}
        onChange={setSelection}
        funnyMoments={funnyMoments}
        onFunnyMoments={setFunnyMoments}
        chronicleWords={length.words}
      />
      <LengthNote length={length} outputs={selection} />
    </>
  )
  /** What is typed is kept each time its box is left. */
  const keepNotes = () => {
    if (funnyMoments !== initialFunnyMoments) onFunnyMoments?.(funnyMoments)
  }

  if (DESK) {
    const writes = [chronicle, extras, condensedWillRun].filter(Boolean).length
    const requests = (estimatedChunks ?? 0) * writes + (quickRecap ? 1 : 0)
    return (
      <DeskCard lead title="What should Tomes write?">
        <p>You can add the rest later from the finished chronicle.</p>
        <div className="w-full space-y-4" onBlur={keepNotes}>
          {choices}
        </div>
        {noneSelected ? (
          <p className="desk-notice">Tick at least one thing to go on.</p>
        ) : (
          !!estimatedChunks && requests > 0 && <p className="desk-quiet">That is about {requests} {requests === 1 ? 'request' : 'requests'} to your AI.</p>
        )}
        <div className="flex flex-wrap gap-3">
          <DeskButton go onClick={onRun} disabled={noneSelected}>
            Start writing
          </DeskButton>
          {onBack && <DeskButton onClick={onBack}>Back to the questions</DeskButton>}
        </div>
      </DeskCard>
    )
  }

  // Phase plan preview — describes exactly which phases will fire so the
  // user can sanity-check the cost before clicking Run. Phase 5 (Polish)
  // is shown as "(local-LLM only; cloud providers skip)" rather than
  // hidden — it's part of the architecture so users on a local backend
  // know to expect it. Cloud users see the same label so they can match
  // it against the "Phase 3.5 skipped" line they'll later see in logs.
  const phasesThatWillRun: string[] = []
  if (chronicle) phasesThatWillRun.push('Phase 3 (Chronicle)', 'Phase 3.5 (Polish — local-LLM only; cloud providers skip)')
  if (extras) phasesThatWillRun.push('Phase 4 (Extras)')
  if (condensedWillRun) phasesThatWillRun.push('Phase 5 (Condense)')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="h-5 w-5" />
          Pick outputs for this run
        </CardTitle>
        <CardDescription>
          Phase 1 + 2 are complete. Choose which downstream outputs you want — skipped
          phases never call the model, so this is where you save API tokens. You can
          always generate the remaining outputs later from the chronicle card.
        </CardDescription>
      </CardHeader>
      <CardContent
        className="space-y-4"
        onBlur={keepNotes}
      >
        {choices}

        {!noneSelected && phasesThatWillRun.length > 0 && (
          <div className="rounded border border-blue-500/30 bg-blue-50 p-3 text-xs dark:bg-blue-950/30">
            <p className="font-medium">This run will execute:</p>
            <ul className="mt-1 list-disc pl-4 text-muted-foreground">
              {phasesThatWillRun.map((p) => (
                <li key={p}>{p}</li>
              ))}
              {quickRecap && <li>Quick recap (one small extra call)</li>}
            </ul>
            {estimatedChunks && estimatedChunks > 0 ? (
              <p className="mt-2 text-muted-foreground">
                Approximate work: ~{estimatedChunks} chunks per phase, so roughly{' '}
                {estimatedChunks * phasesThatWillRun.length} model calls total.
              </p>
            ) : null}
          </div>
        )}

        {noneSelected && (
          <div className="rounded border border-amber-500/40 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            Select at least one output. With nothing checked, no phases run and
            you'd have to start over from Phase 1 to get any output.
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          {onBack && (
            <Button variant="ghost" onClick={onBack}>
              Back
            </Button>
          )}
          <Button onClick={onRun} disabled={noneSelected} className="ml-auto">
            <Play className="mr-1 h-4 w-4" />
            Run with selection
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
