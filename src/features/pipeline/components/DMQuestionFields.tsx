import { useId } from 'react'
import { Label } from '@/platform/ui/label'
import { Textarea } from '@/platform/ui/textarea'
import { toAsk, type DMAnswers, type DMQuestion } from '@shared/engine/pipeline/types'

/** The audit's questions, each with a box for its answer, and folded away under
 *  them the ones the session answered, each with a box to put it right. */
export function DMQuestionFields({
  questions,
  answers,
  onChange,
}: {
  questions: DMQuestion[]
  answers: DMAnswers
  onChange: (answers: DMAnswers) => void
}) {
  // Two runs may have questions on one page, numbered alike.
  const own = useId()
  const answered = questions.flatMap((q) => (q.settled ? [{ ...q, settled: q.settled }] : []))
  return (
    <div className="space-y-4">
      {toAsk(questions).map((q, i) => (
        <div key={q.id} className="space-y-2 border-l-2 border-primary/30 pl-3">
          <Label htmlFor={`${own}${q.id}`} className="text-sm">
            <span className="text-muted-foreground mr-2">{i + 1}.</span>
            {q.question}
          </Label>
          {q.moment && <p className="text-xs text-muted-foreground">When: {q.moment}</p>}
          {q.why && <p className="text-xs text-muted-foreground">Why it matters: {q.why}</p>}
          {q.context && (
            <p className="text-xs italic text-muted-foreground">
              "{q.context}"
            </p>
          )}
          <Textarea
            id={`${own}${q.id}`}
            rows={2}
            value={answers[q.id] ?? ''}
            onChange={(e) => onChange({ ...answers, [q.id]: e.target.value })}
            placeholder="Your answer (or leave blank to skip)"
          />
        </div>
      ))}
      {answered.length > 0 && (
        <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer">
            Tomes found the answer to {answered.length === 1 ? 'one more question' : `${answered.length} more questions`} in the session
          </summary>
          <div className="mt-3 space-y-4">
            <p className="text-xs text-muted-foreground">You don&apos;t have to do anything here. If one is wrong, type the right answer.</p>
            {answered.map((q) => (
              <div key={q.id} className="space-y-2 border-l-2 border-primary/30 pl-3">
                <Label htmlFor={`${own}${q.id}`} className="text-sm">
                  {q.question}
                </Label>
                <p>Tomes&apos; answer: {q.settled.answer}</p>
                <p className="text-xs italic text-muted-foreground">&quot;{q.settled.line}&quot;</p>
                <Textarea
                  id={`${own}${q.id}`}
                  rows={1}
                  value={answers[q.id] ?? ''}
                  onChange={(e) => onChange({ ...answers, [q.id]: e.target.value })}
                  placeholder="Only if that is wrong"
                />
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
