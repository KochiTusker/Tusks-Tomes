import { formatDollars, useActiveConnection, type ActiveConnection } from '@/features/providers'
import type { RunSession } from '@/features/routing'
import { Button } from '@/platform/ui/button'
import { repairSaid } from '@shared/engine/pipeline/readingPrice'
import { cloudPhases, type StepCost } from '@shared/engine/pipeline/runEstimate'
import { openRoutingSurface } from './PhaseRail'

/** The steps on a plan, by the slot that says somebody is signed in to it. */
const PLAN = { claudePlan: ['claudeCode', 'Claude Code'], chatgptPlan: ['codex', 'Codex'] } as const

const ON: Record<Exclude<StepCost['paidBy'], 'key'>, string> = {
  claudePlan: 'Claude Code on your Claude plan',
  chatgptPlan: 'Codex on your ChatGPT plan',
  freeKey: 'Gemini on your free key',
  freeModel: 'a free model on OpenRouter',
  computer: 'an AI on this computer',
}

const writer = (step: StepCost) => {
  if (step.paidBy !== 'key') return ON[step.paidBy]
  return step.chargedBy === 'Google' ? 'Gemini on your paid key' : 'OpenRouter on your API key'
}

const list = (names: Iterable<string>) => [...new Set(names)].join(', ').replace(/, ([^,]+)$/, ' and $1')

/** A cost in a sentence. */
export const about = (usd: number) => (usd < 0.005 ? 'less than a cent' : `about ${formatDollars(usd)}`)

type Props = {
  session: RunSession | null
  /** Each step of the run about to start. */
  steps: StepCost[]
  dollars: number | null
  /** What reading it for Campaign Wrapped adds, where it will be. */
  readAfter?: number
  connection: ActiveConnection
}

/** Which AI is about to write, and whether it costs money: said in the open
 *  beside every button that starts a run, since a saved key bills without
 *  another word. */
export function WhoWritesIt({ session, steps, connection, ...costs }: Props) {
  const { active, hasLoaded, options, notConnected } = connection
  if (!hasLoaded || options.length === 0) return null
  // Only where a step about to run would go to it: each can have an AI of its own.
  const missing =
    notConnected &&
    !!session &&
    Object.values(cloudPhases(session, steps.map((s) => s.phase))).some(
      (route) => route.provider === active?.provider && (route.provider !== 'gemini' || (route.tier === 'free') === (active.geminiTier === 'free')),
    )
  return (
    <>
      {missing && <NotConnected name={active!.short} />}
      {/* Beside one that is not connected, only what the others charge. */}
      <WhoPays steps={missing ? steps.filter((s) => s.paidBy === 'key') : steps} connection={connection} {...costs} />
    </>
  )
}

/** The same on a screen that does not follow the connection itself. */
export function WhoWritesAgain(props: Omit<Props, 'connection'>) {
  return <WhoWritesIt {...props} connection={useActiveConnection()} />
}

function WhoPays({ steps, dollars, readAfter = 0, connection }: Omit<Props, 'session'>) {
  if (steps.length === 0) return null
  // The chronicle's own AI first.
  const inOrder = [...steps].sort((a, b) => Number(b.phase === 'phase3_chronicle') - Number(a.phase === 'phase3_chronicle'))
  const charging = [...new Set(inOrder.flatMap((s) => (s.paidBy === 'key' ? [s.chargedBy] : [])))]
  const onPlan = steps.some((s) => s.paidBy === 'claudePlan' || s.paidBy === 'chatgptPlan')
  // Set to be used, and not known to be signed in: it may stop, or be signed in
  // some other way that is billed.
  const unsure = Object.entries(PLAN).flatMap(([paidBy, [slot, name]]) =>
    steps.some((s) => s.paidBy === paidBy) && !connection.plans.some((p) => p.slot === slot) ? [name] : [])
  const rough = steps.some((s) => s.paidBy === 'key' && !s.priceKnown)
  const also = [
    unsure.length > 0 && `${list(unsure)} ${unsure.length === 1 ? 'is' : 'are'} not signed in with a plan, so this may stop, or be charged by use.`,
    steps.some((s) => s.paidBy === 'claudePlan') && repairSaid('claudeCode'),
    steps.some((s) => s.paidBy === 'freeKey') && repairSaid('gemini', 'free'),
    readAfter > 0 && `Reading it for Campaign Wrapped afterwards costs ${about(readAfter)}${charging.length ? ' more' : ''}.`,
  ].filter((x) => typeof x === 'string' && x !== '')
  return (
    <p className="text-sm" data-testid="who-pays">
      Written by {list(inOrder.map(writer))}.{' '}
      {also.length > 0 && `${also.join(' ')} `}
      {charging.length === 0 ? (
        also.length === 0 && 'No extra bill.'
      ) : (
        <>
          <strong>
            {list(charging)} {charging.length === 1 ? 'charges' : 'charge'} you{dollars ? ` about ${formatDollars(dollars)}${rough ? ', a rough guess' : ''}` : ' for it'}.
          </strong>{' '}
          {!onPlan && connection.plans.length > 0 && `You are also signed in to ${list(connection.plans.map((p) => p.short))}, which adds no bill. `}
          <Button variant="link" size="sm" className="h-auto p-0" onClick={openRoutingSurface}>
            Choose another AI
          </Button>
        </>
      )}
    </p>
  )
}

/** The AI Tomes is set to, on a computer that has no key or tool for it. */
function NotConnected({ name }: { name: string }) {
  return (
    <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm" data-testid="not-connected">
      <strong>{name} is not connected on this computer,</strong> and Tomes is set to use it. Connect it, or{' '}
      <Button variant="link" size="sm" className="h-auto p-0" onClick={openRoutingSurface}>
        choose another AI
      </Button>
      .
    </p>
  )
}
