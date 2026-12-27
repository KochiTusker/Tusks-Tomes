import { apiJson } from '@shared/engine/platform/apiClient'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Card, CardContent } from '@/platform/ui/card'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import { saveSettings } from '@/platform/lib/saveSettings'

/** The box for the most one run may cost. `limit` is the saved one. */
export function RunSpendLimit({ limit }: { limit: number }) {
  const [draft, setDraft] = useState(String(limit))
  const [saved, setSaved] = useState(String(limit))
  const [saving, setSaving] = useState(false)

  useAskBeforeLeaving(draft !== saved)

  async function save() {
    const n = draft.trim() === '' ? 0 : Number(draft)
    if (!Number.isFinite(n) || n < 0 || (n > 0 && n < 0.01)) {
      toast.error('The limit must be 0 (no limit) or at least $0.01.')
      setDraft(saved)
      return
    }
    if (String(n) === saved) {
      setDraft(saved)
      return
    }
    setSaving(true)
    try {
      const reply = await saveSettings<{ runSpendCapUsd?: number }>({ runSpendCapUsd: n })
      setDraft(String(reply.runSpendCapUsd ?? n))
      setSaved(String(reply.runSpendCapUsd ?? n))
    } catch (err) {
      setDraft(saved)
      toast.error(`Couldn't save that setting: ${(err as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-3">
      <label className="flex flex-wrap items-center gap-3 text-sm" htmlFor="run-spend-cap">
        <span className="font-medium">Spending limit for one run (US dollars)</span>
        <input
          id="run-spend-cap"
          type="text"
          inputMode="decimal"
          className="w-24 rounded-md border bg-background px-2 py-1 text-sm"
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
        />
        {saving && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
      </label>
      <p className="mt-1 text-xs text-muted-foreground">
        0 means no limit. When a run has cost this much, it pauses with your progress saved; raise the
        limit and press Resume to carry on. Only costs charged to an API key count, so Claude Code,
        Codex and local runs never reach it. The call that crosses the line still finishes.
      </p>
    </div>
  )
}

/** The limit on a page of its own. */
export function SpendingCard() {
  const [limit, setLimit] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    apiJson<{ runSpendCapUsd?: number }>('/api/settings', { errorMode: 'json' })
      .then((body) => setLimit(typeof body.runSpendCapUsd === 'number' ? body.runSpendCapUsd : 0))
      .catch((err) => setError((err as Error).message))
  }, [])
  return (
    <Card>
      <CardContent className="p-2">
        {limit !== null && <RunSpendLimit limit={limit} />}
        {limit === null && (
          <p className="p-3 text-sm text-muted-foreground">
            {error ? `Couldn't read the spending limit: ${error}` : 'Reading the spending limit…'}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
