// A chronicle this page is writing itself, in the Desk look: at work, waiting
// for the DM, stopped, or at work in another tab.
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button, Card, Fold, Status } from '@/platform/desk'
import { formatDuration, useEta } from '@/platform/hooks/useEta'
import { DESK } from '@/platform/lib/look'
import type { RunSession } from '@/features/routing'
import { transcriptToRead } from '@shared/contracts/transcriptMarkers'
import { toAsk, type DMAnswers, type DMQuestion, type PhaseId } from '@shared/engine/pipeline/types'
import { STEP_NAMES, stepsOf, type Step } from '../lib/steps'
import { DMQuestionFields } from './DMQuestionFields'
import { PhaseRail, type RailLiveState } from './PhaseRail'
import { RetryBanner, type RetryState } from './RetryBanner'
import { RunInFull } from './RunInFull'
import { RunSpendCard } from './RunSpendCard'

/** Marks a chronicle being written or read on this page, so that the Desk look
 *  can put an empty upload card out of the way (palette.css). While the page is
 *  `writing` there is no other way to the next recording, so a button brings it
 *  back. */
export function InHand({ writing, children }: { writing?: boolean; children: ReactNode }) {
  /** The user wants the upload card back, to have the next recording transcribed meanwhile. */
  const [adding, setAdding] = useState(false)
  if (!DESK) return <>{children}</>
  return (
    <div data-in-hand={writing && adding ? undefined : ''} className="space-y-5">
      {children}
      {writing && !adding && (
        <div data-add-recording>
          <Button
            onClick={() => {
              setAdding(true)
              requestAnimationFrame(() => document.querySelector('[data-upload]')?.scrollIntoView({ block: 'start' }))
            }}
          >
            Add the next recording meanwhile
          </Button>
        </div>
      )}
    </div>
  )
}

export function RunAtWork({
  name,
  phase,
  steps,
  done,
  total,
  coolingMs,
  latest,
  retry,
  shortened,
  session,
  rail,
  onStop,
  onSaveSoFar,
}: {
  name: string
  phase: PhaseId
  steps: Step[]
  done: number
  total: number
  /** How long it still waits before its next request. */
  coolingMs: number
  /** What has been written in this step. */
  latest: string
  retry: RetryState | null
  /** Developers' test mode cut the transcript. */
  shortened: { originalChars: number; outputChars: number } | null
  session: RunSession | null
  rail?: RailLiveState
  /** Missing while there is nothing to stop yet. */
  onStop?: () => void
  onSaveSoFar?: () => void
}) {
  const { etaMs, percent } = useEta({ currentIndex: done, totalChunks: total, phaseKey: phase, active: true })
  const part = total > 0 ? `, part ${Math.min(done + 1, total)} of ${total}` : ''
  return (
    <RunInFull
      name={name}
      now={`${STEP_NAMES[phase]}${part}`}
      going
      percent={total > 0 ? percent : undefined}
      steps={steps}
      used={<RunSpendCard soFar />}
      below={
        (latest || session) && (
          <Card>
            <div className="w-full">
              {latest && (
                <Fold title="The latest words">
                  <div tabIndex={0} role="region" aria-label="The latest words" className="max-h-72 w-full overflow-auto whitespace-pre-wrap">
                    {transcriptToRead(latest.slice(-1500))}
                  </div>
                </Fold>
              )}
              {session && (
                <Fold title="Which AI does what">
                  <PhaseRail session={session} live={rail} className="flex-wrap" />
                </Fold>
              )}
            </div>
          </Card>
        )
      }
    >
      <p>
        Keep this tab open until it has finished.
        {etaMs !== null && ` About ${formatDuration(etaMs)} left in this step.`}
      </p>
      {retry ? (
        <RetryBanner state={retry} />
      ) : (
        coolingMs > 0 && (
          <p className="desk-quiet">Waiting {Math.ceil(coolingMs / 1000)} seconds before the next request, to stay within your AI&apos;s limits.</p>
        )
      )}
      {shortened && (
        <p className="desk-notice">
          Dev test mode is on: only the first {shortened.outputChars.toLocaleString()} of {shortened.originalChars.toLocaleString()} characters are
          used, so this is not the whole session. Turn it off in Settings.
        </p>
      )}
      {(onStop || onSaveSoFar) && (
        <div className="flex flex-wrap gap-3">
          {onStop && <Button onClick={onStop}>Stop</Button>}
          {onSaveSoFar && <Button onClick={onSaveSoFar}>Save what there is so far</Button>}
        </div>
      )}
      {onStop && <p className="desk-quiet">Stop keeps the finished parts, and you can carry on from them.</p>}
    </RunInFull>
  )
}

/** The DM's questions, on the page itself. What is typed is kept each time a
 *  box is left. */
export function RunAsks({
  name,
  questions,
  kept,
  onDraft,
  onGoOn,
}: {
  name: string
  questions: DMQuestion[]
  kept: DMAnswers
  onDraft: (answers: DMAnswers) => void
  onGoOn: (answers: DMAnswers) => void
}) {
  const [answers, setAnswers] = useState(kept)
  const n = toAsk(questions).length
  return (
    <RunInFull
      name={name}
      now={n === 0 ? 'Nothing to ask you' : `${n} ${n === 1 ? 'question' : 'questions'} for the DM`}
      going={false}
      steps={stepsOf({ at: 'answers' })}
      used={<RunSpendCard soFar />}
    >
      {n > 0 && <p>Answer what you can and leave the rest blank. It waits for as long as you like and costs nothing.</p>}
      {questions.length > 0 && (
        <div className="w-full" onBlur={() => onDraft(answers)}>
          <DMQuestionFields questions={questions} answers={answers} onChange={setAnswers} />
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Button go onClick={() => onGoOn(answers)}>
          Continue to chronicle
        </Button>
        {n > 0 && <Button onClick={() => onGoOn({})}>Skip all</Button>}
      </div>
    </RunInFull>
  )
}

export function RunStopped({
  name,
  error,
  interrupted,
  carryOn,
  busy,
  whoWrites,
  settled,
  onAgain,
  onClear,
}: {
  name: string
  error: string
  /** The page was closed or reloaded; nothing went wrong. */
  interrupted: boolean
  carryOn: { from: string; go: () => void } | null
  busy: boolean
  /** Who would write it again, and who pays. */
  whoWrites: ReactNode
  /** False until that is known. */
  settled: boolean
  onAgain: () => void
  onClear: () => void
}) {
  return (
    <Card lead title={interrupted ? 'This chronicle stopped when its page closed' : 'This chronicle stopped: something went wrong'}>
      <p className="desk-quiet">{name}</p>
      <Status tone="warn">Not finished</Status>
      <p>
        {carryOn
          ? 'Everything finished so far is kept. You can carry on from there.'
          : 'If it is listed above as paused earlier, Resume there carries on from where it stopped.'}
      </p>
      {!interrupted && <WhatWentWrong error={error} />}
      {whoWrites}
      <div className="flex flex-wrap gap-3">
        {carryOn && (
          <Button go disabled={busy} onClick={carryOn.go}>
            Continue from {carryOn.from}
          </Button>
        )}
        <Button disabled={busy || !settled} onClick={onAgain}>
          Start it again from the beginning
        </Button>
        <Button onClick={onClear}>Clear this page</Button>
      </div>
    </Card>
  )
}

/** Longer than this, an error is a report and not a sentence. */
const SHORT_ERROR = 400

function WhatWentWrong({ error }: { error: string }) {
  const whole = (
    <div tabIndex={0} role="region" aria-label="The whole message" className="max-h-96 w-full overflow-auto whitespace-pre-wrap break-words">
      {error}
    </div>
  )
  return (
    <div className="desk-notice w-full">
      {error.length <= SHORT_ERROR ? (
        <p className="whitespace-pre-wrap break-words">{error}</p>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words">{error.slice(0, SHORT_ERROR).trimEnd()}…</p>
          <Fold title="The whole message">{whole}</Fold>
        </>
      )}
      <Button
        onClick={() =>
          void navigator.clipboard.writeText(error).then(
            () => toast.success('Message copied.'),
            () => toast.error('It could not be copied. Select it and copy it yourself.'),
          )
        }
      >
        Copy the message
      </Button>
    </div>
  )
}

export function RunElsewhere(): ReactNode {
  return (
    <Card lead title="This chronicle is being written in another tab">
      <p>Its progress and the Stop button are in that tab. Keep it open: closing it stops the chronicle.</p>
    </Card>
  )
}
