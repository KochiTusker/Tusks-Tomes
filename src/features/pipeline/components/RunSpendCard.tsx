import { useSyncExternalStore, type ReactNode } from 'react'
import { Receipt } from 'lucide-react'
import { Card, Fold } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import {
  formatDollars,
  getRunSpend,
  meteredDollars,
  subscribeRunSpend,
  type SpendBasis,
  type SpendLine,
} from '@/features/providers'
import type { PhaseUsage, UsagePhase } from '@shared/contracts/runUsage'

/** Where each line's figure comes from, in the user's terms. */
const BASIS_LABEL: Record<SpendBasis, string> = {
  billed: 'billed by OpenRouter',
  computed: "priced from Google's token counts",
  'free-tier': 'Gemini free tier, no charge',
  subscription: 'included in your subscription',
  local: 'ran on your computer',
}

const PROVIDER_LABEL: Record<string, string> = {
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  claudeCode: 'Claude Code',
  codex: 'Codex',
  local: 'Local',
}

const PHASE_LABEL: Record<UsagePhase, string> = {
  grounding: 'Ground',
  audit: 'Audit',
  chronicle: 'Chronicle',
  polish: 'Polish',
  extras: 'Extras',
  condense: 'Condense',
  captions: 'Caption repair',
  other: 'Other',
}

/** "42s", "3m 05s", "1h 02m": wall time as a person reads it. */
function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

function kTokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000).toLocaleString()}k` : String(n)
}

/** What the current (or last) run actually spent, from what the providers
 *  reported on each call. Renders nothing until a run has made a call.
 *
 *  Reads the spend meter directly, so it stays current during a run
 *  without the pipeline threading usage through its events. `soFar` while it
 *  is still going; `afterwards`: what was spent on it since. */
export function RunSpendCard({ soFar = false, afterwards }: { soFar?: boolean; afterwards?: ReactNode }) {
  // The snapshot must be referentially stable between changes, so read the
  // JSON string and parse it below rather than returning a fresh object.
  const raw = useSyncExternalStore(
    subscribeRunSpend,
    () => JSON.stringify(getRunSpend()),
    () => 'null',
  )
  const run = JSON.parse(raw) as ReturnType<typeof getRunSpend>
  return DESK ? <RunUsed run={run} soFar={soFar} afterwards={afterwards} /> : <SpentToday run={run} afterwards={afterwards} />
}

type Run = NonNullable<ReturnType<typeof getRunSpend>>

const reusedIn = (run: Run | null): number => (typeof run?.reusedReplies === 'number' && run.reusedReplies > 0 ? run.reusedReplies : 0)

const estimateOf = (run: Run): number | null => {
  const shown = run.shownEstimateUsd ?? run.estimateUsd
  return shown !== null && shown !== undefined && shown > 0 ? shown : null
}

const STEP_LABEL: Record<UsagePhase, string> = {
  grounding: 'Names and lore',
  audit: 'Questions',
  chronicle: 'Chronicle',
  polish: 'Polish',
  extras: 'Quotes and moments',
  condense: 'Short version',
  captions: 'Caption repair',
  other: 'Other',
}

const requests = (n: number) => `${n} ${n === 1 ? 'request' : 'requests'}`
const paid = (l: Pick<SpendLine, 'basis'>) => l.basis === 'billed' || l.basis === 'computed'

/** The same in the Desk look, for any run: money, time and tokens at a glance,
 *  with each step and each AI folded under them. */
export function RunUsed({ run, soFar, afterwards }: { run: Run | null; soFar: boolean; afterwards?: ReactNode }) {
  const reused = reusedIn(run)
  if (!run || (run.lines.length === 0 && reused === 0)) return null
  const total = meteredDollars(run)
  const estimate = estimateOf(run)
  const phases = run.phases ?? []
  const lines = [...run.lines].sort((a, b) => b.dollars - a.dollars)
  const sum = (of: (l: SpendLine) => number) => lines.reduce((n, l) => n + of(l), 0)
  const cached = sum((l) => l.cachedInputTokens)
  const thinking = sum((l) => l.thinkingTokens)
  const unpaid = [...new Set(lines.filter((l) => !paid(l)).map((l) => BASIS_LABEL[l.basis]))]
  const facts: [string, string][] = [
    ['Cost', lines.some(paid) ? formatDollars(total) : 'Nothing charged'],
    ...(phases.length > 0 ? [['AI working time', duration(phases.reduce((ms, p) => ms + p.ms, 0))] as [string, string]] : []),
    ['Requests', String(sum((l) => l.calls))],
    ['Tokens read', kTokens(sum((l) => l.inputTokens)) + (cached > 0 ? ` (${kTokens(cached)} reused)` : '')],
    ['Tokens written', kTokens(sum((l) => l.outputTokens)) + (thinking > 0 ? ` (${kTokens(thinking)} thinking)` : '')],
  ]
  return (
    <div data-testid="run-spend">
      <Card title={soFar ? 'What it has used so far' : 'What it used'}>
        {/* Beside a run at work it is a narrow column; under a finished one it has the page's width. */}
        <dl className={soFar ? 'w-full space-y-1' : 'grid w-full grid-cols-2 gap-4 md:grid-cols-5'}>
          {facts.map(([what, much]) => (
            <div key={what} className={soFar ? 'flex flex-wrap justify-between gap-x-4' : undefined}>
              <dt className="desk-quiet">{what}</dt>
              <dd className="tabular-nums">{much}</dd>
            </div>
          ))}
        </dl>
        {estimate !== null && lines.some(paid) && <p className="desk-quiet">The estimate was {formatDollars(estimate)}.</p>}
        {unpaid.length > 0 && <p className="desk-quiet">{lines.some(paid) ? 'Some of it was ' : 'It was '}{unpaid.map((u) => UNPAID[u] ?? u).join(', and ')}.</p>}
        {reused > 0 && (
          <p className="desk-quiet" data-testid="run-spend-reused">
            {reused === 1 ? '1 part was' : `${reused} parts were`} the same as in an earlier run, so the saved answer{reused === 1 ? ' was' : 's were'} used
            again at no cost.
          </p>
        )}
        {afterwards}
        <div className="w-full">
          {phases.length > 0 && (
            <div data-testid="run-spend-phases">
              <Fold title="For each step">
                <Uses
                  of={phases.map((p) => ({
                  id: p.phase,
                  name: STEP_LABEL[p.phase] ?? p.phase,
                  much: p.dollars > 0 ? `${formatDollars(p.dollars)}, ${duration(p.ms)}` : duration(p.ms),
                  ...p,
                }))}
                />
              </Fold>
            </div>
          )}
          {lines.length > 0 && (
            <Fold title="For each AI">
              <Uses
                of={lines.map((l) => ({
                  ...l,
                  id: `${l.provider}:${l.model}:${l.basis}`,
                  name: `${PROVIDER_LABEL[l.provider] ?? l.provider}, ${l.model}`,
                  much: paid(l) ? formatDollars(l.dollars) : 'No charge',
                }))}
              />
              {lines.some(paid) && (
                <p className="desk-quiet">
                  OpenRouter&apos;s cost is what it billed. Gemini&apos;s is worked out from Google&apos;s own token counts and list prices.
                </p>
              )}
            </Fold>
          )}
        </div>
      </Card>
    </div>
  )
}

/** The labels above, after "It was". */
const UNPAID: Record<string, string> = {
  'Gemini free tier, no charge': 'on the Gemini free tier',
  'ran on your computer': 'done on your own computer',
}

type Use = { id: string; name: string; much: string } & Pick<
  PhaseUsage,
  'calls' | 'inputTokens' | 'cachedInputTokens' | 'outputTokens' | 'thinkingTokens'
>

function Uses({ of }: { of: Use[] }) {
  return (
    <ul className="space-y-3">
      {of.map((u) => (
        <li key={u.id}>
          <div className="flex justify-between gap-4">
            <span className="min-w-0 break-words">{u.name}</span>
            <span className="shrink-0 tabular-nums">{u.much}</span>
          </div>
          <p className="desk-quiet">
            {requests(u.calls)}, {kTokens(u.inputTokens)} tokens read
            {u.cachedInputTokens > 0 && ` (${kTokens(u.cachedInputTokens)} reused)`}, {kTokens(u.outputTokens)} written
            {u.thinkingTokens > 0 && ` (${kTokens(u.thinkingTokens)} thinking)`}
          </p>
        </li>
      ))}
    </ul>
  )
}

/** The card of the older look. */
function SpentToday({ run, afterwards }: { run: Run | null; afterwards?: ReactNode }) {
  const reused = reusedIn(run)
  if (!run || (run.lines.length === 0 && reused === 0)) return null

  const total = meteredDollars(run)
  const lines = [...run.lines].sort((a, b) => b.dollars - a.dollars)
  const estimate = estimateOf(run)

  return (
    <div className="rounded-md border border-border bg-card/40 p-4" data-testid="run-spend">
      <h3 className="flex items-center gap-2 font-display text-sm uppercase tracking-wider">
        <Receipt className="h-4 w-4" />
        What this run has spent
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        <span className="font-display text-base font-semibold text-primary">
          {formatDollars(total)}
        </span>{' '}
        on API keys so far
        {estimate !== null && <> (estimated {formatDollars(estimate)} before the run)</>}.
        OpenRouter figures are what it billed; Gemini figures are Google's own
        token counts for each call, thinking included, at Google's list price.
      </p>
      <ul className="mt-3 space-y-1 text-xs">
        {lines.map((l: SpendLine) => (
          <li
            key={`${l.provider}:${l.model}:${l.basis}`}
            className="flex items-baseline justify-between gap-3"
          >
            <span className="min-w-0 truncate">
              <span className="font-medium">{PROVIDER_LABEL[l.provider] ?? l.provider}</span>{' '}
              <span className="font-mono text-[11px]">{l.model}</span>
              <span className="text-muted-foreground">
                {' '}· {l.calls} call{l.calls === 1 ? '' : 's'} · {kTokens(l.inputTokens)} in /{' '}
                {kTokens(l.outputTokens)} out
                {l.thinkingTokens > 0 && <> (incl. {kTokens(l.thinkingTokens)} thinking)</>}
              </span>
            </span>
            <span className="shrink-0 text-right">
              {l.basis === 'billed' || l.basis === 'computed' ? (
                <>
                  {formatDollars(l.dollars)}{' '}
                  <span className="text-muted-foreground">{BASIS_LABEL[l.basis]}</span>
                </>
              ) : (
                <span className="text-muted-foreground">{BASIS_LABEL[l.basis]}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {reused > 0 && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="run-spend-reused">
          {reused} chunk{reused === 1 ? ' was' : 's were'} unchanged since an earlier run, so the saved
          answer{reused === 1 ? ' was' : 's were'} used again at no cost.
        </p>
      )}
      {afterwards}
      {run.phases && run.phases.length > 0 && <PhaseBreakdown phases={run.phases} />}
    </div>
  )
}

/** Where the run's tokens and time went, phase by phase. Cached tokens are
 *  the part of the prompt a connection reused rather than read afresh. */
function PhaseBreakdown({ phases }: { phases: PhaseUsage[] }) {
  return (
    <div className="mt-3 border-t border-border pt-2" data-testid="run-spend-phases">
      <h4 className="text-xs font-medium">By phase</h4>
      <ul className="mt-1 space-y-1 text-xs">
        {phases.map((p) => (
          <li key={p.phase} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate">
              <span className="font-medium">{PHASE_LABEL[p.phase] ?? p.phase}</span>
              <span className="text-muted-foreground">
                {' '}· {p.calls} call{p.calls === 1 ? '' : 's'} · {kTokens(p.inputTokens)} in
                {p.cachedInputTokens > 0 && <> ({kTokens(p.cachedInputTokens)} reused)</>} /{' '}
                {kTokens(p.outputTokens)} out
              </span>
            </span>
            <span className="shrink-0 text-right text-muted-foreground">{duration(p.ms)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
