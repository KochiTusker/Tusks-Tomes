import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'
import { Button } from '@/platform/ui/button'
import { DMQuestionFields } from './DMQuestionFields'
import { toAsk, type DMAnswers, type DMQuestion } from '@shared/engine/pipeline/types'

type Props = {
  open: boolean
  questions: DMQuestion[]
  initialAnswers?: DMAnswers
  onSubmit: (answers: DMAnswers) => void
  onSkip: () => void
  /** Closed without answering or skipping (Escape, the X, a click outside).
   *  The run goes on waiting. */
  onClose: () => void
  /** What has been typed so far, each time a box is left and when this closes,
   *  so a look elsewhere or a reload keeps it. */
  onDraft: (answers: DMAnswers) => void
}

export function DMQuestionsModal({ open, questions, initialAnswers, onSubmit, onSkip, onClose, onDraft }: Props) {
  const [answers, setAnswers] = useState<DMAnswers>(initialAnswers ?? {})

  useEffect(() => {
    if (open) setAnswers(initialAnswers ?? {})
  }, [open, initialAnswers])

  const n = toAsk(questions).length
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) return
        onDraft(answers)
        onClose()
      }}
    >
      <DialogContent onBlur={() => onDraft(answers)}>
        <DialogHeader>
          <DialogTitle>Dungeon Master clarifications</DialogTitle>
          <DialogDescription>
            The audit pass surfaced {n} question
            {n === 1 ? '' : 's'} about ambiguous moments. Answer what you can —
            unanswered ones will be skipped. You can close this to look something up; your
            answers are kept.
          </DialogDescription>
        </DialogHeader>

        {n === 0 && (
          <p className="text-sm text-muted-foreground">
            No questions surfaced. You can continue straight to the chronicle.
          </p>
        )}
        {questions.length > 0 && <DMQuestionFields questions={questions} answers={answers} onChange={setAnswers} />}

        <DialogFooter>
          <Button variant="outline" onClick={onSkip}>
            Skip all
          </Button>
          <Button onClick={() => onSubmit(answers)}>Continue to chronicle</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
