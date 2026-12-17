import { useSyncExternalStore } from 'react'
import { Receipt } from 'lucide-react'
import {
  formatDollars,
  getRunSpend,
  meteredDollars,
  subscribeRunSpend,
  type SpendBasis,
  type SpendLine,
} from '@/features/providers'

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

function kTokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000).toLocaleString()}k` : String(n)
}

/** What the current (or last) run actually spent, from what the providers
 *  reported on each call. Renders nothing until a run has made a call.
 *
 *  Reads the spend meter directly, so it stays current during a run
 *  without the pipeline threading usage through its events. */
export function RunSpendCard() {
  // The snapshot must be referentially stable between changes, so read the
  // JSON string and parse it below rather than returning a fresh object.
  const raw = useSyncExternalStore(
    subscribeRunSpend,
    () => JSON.stringify(getRunSpend()),
    () => 'null',
  )
  const run = JSON.parse(raw) as ReturnType<typeof getRunSpend>
  if (!run || run.lines.length === 0) return null

  const total = meteredDollars(run)
  const lines = [...run.lines].sort((a, b) => b.dollars - a.dollars)
  const shown = run.shownEstimateUsd ?? run.estimateUsd
  const hasEstimate = shown !== null && shown !== undefined && shown > 0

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
        {hasEstimate && <> (estimated {formatDollars(shown as number)} before the run)</>}.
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
    </div>
  )
}
