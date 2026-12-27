import { formatDollars } from '@/features/providers'
import type { StepCost } from '@shared/engine/pipeline/runEstimate'
import type { PhaseId } from '@shared/engine/pipeline/types'

const STEP_NAMES: Record<PhaseId, string> = {
  phase1_ground: 'Names and lore',
  phase2_audit: 'Questions',
  phase3_chronicle: 'Chronicle',
  phase5_polish: 'Polish',
  phase4_extras: 'Quotes and moments',
  phase6_condense: 'Short version',
}

const PAID_BY: Record<Exclude<StepCost['paidBy'], 'key'>, string> = {
  claudePlan: 'In your Claude plan',
  chatgptPlan: 'In your ChatGPT plan',
  freeKey: 'On your free key',
  freeModel: 'A free model',
  computer: 'On your computer',
}

const much = (step: StepCost) => {
  if (step.paidBy !== 'key') return PAID_BY[step.paidBy]
  if (!step.priceKnown) return 'Price not known'
  return `About ${formatDollars(step.dollars)}`
}

/** Each step of the run about to start: the model, and what it should cost. */
export function StepCosts({ steps }: { steps: StepCost[] }) {
  return (
    <details className="text-xs" data-testid="step-costs">
      <summary className="cursor-pointer font-medium">Cost of each step</summary>
      <ul className="mt-2 max-w-md space-y-1">
        {steps.map((step) => (
          <li key={step.phase} className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 break-words">
              {STEP_NAMES[step.phase]}
              {step.model && <span className="text-muted-foreground"> · {step.model}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{much(step)}</span>
          </li>
        ))}
      </ul>
      {steps.some((s) => s.paidBy === 'key' && !s.priceKnown) && (
        <p className="mt-2 text-muted-foreground">
          The price list could not be read for every model, so the total is a rough guess.
        </p>
      )}
    </details>
  )
}
