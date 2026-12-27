import { useState, type ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import { Button as DeskButton, Fold } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import { useChronicleLength } from '@/features/library'
import { DMQuestionFields, OutputChoices } from '@/features/pipeline'
import type { DMAnswers, OutputSelection, RefinementState } from '@shared/engine/pipeline/types'
import { answerRun, chooseOutputs, draftFor, keepDraft, type Draft } from '../lib/runsStore'

const chosen = (o: OutputSelection) =>
  [
    o.chronicle && 'chronicle',
    o.extras && 'extras',
    o.condensed && o.condensePercentage > 0 && 'condensed chronicle',
    o.quickRecap && 'quick recap',
  ]
    .filter(Boolean)
    .join(', ')

/** The DM's questions, and the last chance to change what gets written. What
 *  else the run can do goes `beside` the answers' own buttons. */
export function RunQuestions({ id, run, beside }: { id: string; run: RefinementState; beside?: ReactNode }) {
  const [draft, setDraft] = useState<Draft>(() => draftFor(id) ?? { answers: run.dmAnswers })
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { answers } = draft
  const length = useChronicleLength(run.groundedTranscript)
  const outputs = draft.outputs ?? run.outputSelection
  const funny = draft.funny ?? run.funnyMoments ?? ''

  const change = (part: Partial<Draft>) => {
    const next = { ...draft, ...part }
    keepDraft(id, next)
    setDraft(next)
  }

  async function go(given: DMAnswers) {
    setSending(true)
    setProblem(null)
    try {
      if (draft.outputs) await chooseOutputs(id, draft.outputs)
      await answerRun(id, given, funny)
      keepDraft(id)
    } catch (err) {
      setProblem((err as Error).message)
      setSending(false)
    }
  }

  const questions = <DMQuestionFields questions={run.dmQuestions} answers={answers} onChange={(a) => change({ answers: a })} />
  const willWrite = chosen(outputs) || 'nothing yet'
  const choices = (
    <OutputChoices value={outputs} onChange={(o) => change({ outputs: o })} funnyMoments={funny} onFunnyMoments={(f) => change({ funny: f })} wrapped={{}} chronicleWords={length.words} />
  )
  const said = problem && (
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
      {problem}
    </p>
  )

  if (DESK) {
    return (
      <div className="w-full space-y-4">
        {questions}
        <Fold title="What it will write" now={willWrite}>
          {choices}
        </Fold>
        {said}
        <div className="flex flex-wrap gap-3">
          <DeskButton go onClick={() => void go(answers)} disabled={sending}>
            Continue to chronicle
          </DeskButton>
          <DeskButton onClick={() => void go({})} disabled={sending}>
            Skip all
          </DeskButton>
          {beside}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {questions}
      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer">
          It will write: {willWrite}
          <span className="ml-2 text-xs text-muted-foreground">Change</span>
        </summary>
        <div className="mt-3 space-y-3">{choices}</div>
      </details>
      {said}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void go(answers)} disabled={sending}>
          Continue to chronicle
        </Button>
        <Button variant="outline" onClick={() => void go({})} disabled={sending}>
          Skip all
        </Button>
      </div>
    </div>
  )
}
