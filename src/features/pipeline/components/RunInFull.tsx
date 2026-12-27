// One run in full in the Desk look, whether the server or this page is doing
// it: what is going on, with its steps and what it has used beside it.
import type { ReactNode } from 'react'
import { Check, Circle, CircleDot, Loader2 } from 'lucide-react'
import { Card, Columns } from '@/platform/desk'
import { Progress } from '@/platform/ui/progress'
import type { Step } from '../lib/steps'

export function RunInFull({
  name,
  now,
  going,
  percent,
  steps,
  used,
  below,
  children,
}: {
  /** The session. */
  name: string
  /** How it stands, in a few words. */
  now: string
  /** It is being worked on just now. */
  going: boolean
  /** How far this step is, out of 100. */
  percent?: number
  steps: Step[]
  used?: ReactNode
  /** More cards under the first. */
  below?: ReactNode
  /** What it means for the user, and what can be done about it. */
  children: ReactNode
}) {
  return (
    <Columns
      main={
        <>
          <Card lead>
            <div className="w-full">
              <p className="desk-quiet">{name}</p>
              <div role="status">
                <h2>{now}</h2>
              </div>
            </div>
            {percent !== undefined && <Progress value={percent} aria-label="This step" />}
            {children}
          </Card>
          {below}
        </>
      }
      side={
        <>
          <Card title="Step by step">
            <ol className="w-full space-y-2" aria-label="Steps">
              {steps.map((step) => (
                <StepLine key={step.name} step={step} going={going} />
              ))}
            </ol>
          </Card>
          {used}
        </>
      }
    />
  )
}

function StepLine({ step: { name, state }, going }: { step: Step; going: boolean }) {
  const Mark = state === 'done' ? Check : state === 'to-come' ? Circle : going ? Loader2 : CircleDot
  const said = state === 'done' ? ', done' : state === 'to-come' ? ', to come' : ''
  return (
    <li aria-current={state === 'now' ? 'step' : undefined} className={state === 'now' ? 'flex gap-3 font-semibold' : 'desk-quiet flex gap-3'}>
      <Mark aria-hidden className={`mt-1 h-4 w-4 shrink-0 ${state === 'now' && going ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      <span>
        {name}
        {said && <span className="sr-only">{said}</span>}
      </span>
    </li>
  )
}
