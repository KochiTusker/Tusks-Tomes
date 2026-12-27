// The AI that reads and writes the jokes for Campaign Wrapped, changed where it
// is used. Changing it spends nothing: the price beside each button follows.

import { useEffect, useId, useMemo, useState } from 'react'
import { openRoutingRow } from '@/features/pipeline'
import { availableModelsFor, getOpenRouterCatalogue, useAvailabilityCache, type CloudKeyOption, type OpenRouterModelInfo } from '@/features/providers'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import type { PhaseRouteEntry } from '@shared/engine/routing/routing'
import { useWrappedAi } from '../hooks/useWrappedAi'
import { suits } from '../lib/suits'

const SELECT = 'mt-1 block min-h-9 w-full rounded-md border border-border bg-background px-2 desk:min-h-11'
const [QUOTES, KEPT] = ['quotes', 'kept']

const entryOn = ({ provider, geminiTier }: CloudKeyOption, modelId?: string): PhaseRouteEntry => ({ target: 'cloud', cloudProvider: provider, ...(geminiTier && { geminiTier }), ...(modelId && { modelId }) })

export function WhichAi({ looks }: { looks: number }) {
  const { ai, choose } = useWrappedAi(looks)
  const on = !ai ? undefined : ai.entry ? ai.option && { option: ai.option, model: ai.entry.modelId ?? ai.usual } : ai.quotesOn
  const router = on?.option.provider === 'openrouter'
  const catalogue = useOpenRouterModels(router)
  const { trouble, better, offered } = useMemo(() => suits((router && on?.model) || '', catalogue), [router, on?.model, catalogue])
  if (!ai || (!ai.options.length && !ai.entry)) return null
  const { entry, options, option, quotes, usual } = ai
  // Picked in Settings, or on a key or plan that has gone since.
  const kept = entry && !option && (entry.target === 'local' ? `${entry.modelId}, on your own computer` : 'The one you chose, not connected now')
  const pick = (id: string) => {
    if (id === KEPT) return
    const to = options.find((o) => o.id === id)
    choose(to && entryOn(to))
  }
  return (
    <div className="space-y-2" data-which-ai>
      <label className="block text-sm">
        AI for Wrapped
        <select className={SELECT} value={option?.id ?? (kept ? KEPT : QUOTES)} onChange={(e) => pick(e.target.value)}>
          <option value={QUOTES}>Same as quotes{quotes && ` (${quotes})`}</option>
          {kept && <option value={KEPT}>{kept}</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      {option && entry?.target === 'cloud' && <ItsModel key={option.id} option={option} typed={offered} chosen={entry.modelId} usual={usual} onChoose={(model) => choose(entryOn(option, model))} />}
      {trouble && on && (
        <p role="status" className="text-sm [overflow-wrap:anywhere]">
          {trouble}
          {better.length > 0 && ' Better, by our tests:'}
          {better.map((m) => (
            <Button key={m} variant="link" size="sm" className="ml-1.5 h-auto p-0" onClick={() => choose(entryOn(on.option, m))}>
              {m}
            </Button>
          ))}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        It reads the sessions and can write the jokes. Your quotes stay with the AI that collects them.{' '}
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => openRoutingRow('wrapped-routing')}>
          Compare models in Settings
        </Button>
      </p>
    </div>
  )
}

/** None while they are looked up, or when they can't be. */
function useOpenRouterModels(wanted: boolean): OpenRouterModelInfo[] {
  const [models, setModels] = useState<OpenRouterModelInfo[]>([])
  useEffect(() => {
    if (!wanted) return
    let gone = false
    void getOpenRouterCatalogue().then((c) => !gone && setModels(c.models), () => {})
    return () => {
      gone = true
    }
  }, [wanted])
  return models
}

/** `typed`: what to offer where the model is typed. */
function ItsModel({ option, typed, chosen, usual, onChoose }: { option: CloudKeyOption; typed: string[]; chosen?: string; usual: string; onChoose: (model: string | undefined) => void }) {
  const { cache } = useAvailabilityCache()
  const list = useId()
  const [text, setText] = useState(chosen ?? usual)
  useEffect(() => setText(chosen ?? usual), [chosen, usual])
  // Hundreds, so that one is typed, and saved once the field is left.
  if (option.provider === 'openrouter') {
    const done = () => text.trim() && text.trim() !== (chosen ?? usual) && onChoose(text.trim())
    return (
      <label className="block text-sm">
        Model
        <Input list={list} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} />
        <datalist id={list}>{typed.map((m) => <option key={m} value={m} />)}</datalist>
      </label>
    )
  }
  const offered = availableModelsFor(option, cache).map((m) => m.id)
  return (
    <label className="block text-sm">
      Model
      <select className={SELECT} value={chosen ?? ''} onChange={(e) => onChoose(e.target.value || undefined)}>
        <option value="">The usual one{usual && ` (${usual})`}</option>
        {[...new Set([...(chosen ? [chosen] : []), ...offered])].map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
    </label>
  )
}
