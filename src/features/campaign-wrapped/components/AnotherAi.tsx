// What the user's AI declined, sent to another of their AIs at a press, with
// what that costs beside it. Tomes never goes to another by itself.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { fetchConfiguredCloudKeyOptions, getOpenRouterCatalogue, isTextPipelineModel, type CloudKeyOption } from '@/features/providers'
import { autoResolveSession, sessionOn, wrappedSession } from '@/features/routing'
import { Input } from '@/platform/ui/input'
import type { OtherAi } from '@shared/contracts/madeWrapped'
import type { PaidWork } from '../lib/readingCost'
import { PaidButton } from './PaidButton'

/** `one`: it is about one thing, not several. */
export function AnotherAi({ letters, work, one, said, start, starting = false, looks, children }: {
  letters: number
  work: PaidWork
  one: boolean
  said: string
  start: (other: OtherAi) => Promise<void>
  starting?: boolean
  looks: number
  children?: ReactNode
}) {
  const [options, setOptions] = useState<CloudKeyOption[] | null>(null)
  const [id, setId] = useState('')
  useEffect(() => {
    let gone = false
    void Promise.all([fetchConfiguredCloudKeyOptions(), wrappedSession().then((own) => own ?? autoResolveSession({ dryRun: true })).catch(() => null)]).then(([all, session]) => {
      if (gone) return
      const now = session?.phases.phase4.cloudProvider
      // The one that refused is no use, unless it is a way to many models.
      const others = all.filter((o) => o.provider !== now || o.provider === 'openrouter')
      setOptions(others)
      setId((before) => (others.some((o) => o.id === before) ? before : (others[0]?.id ?? '')))
    }, () => !gone && setOptions([]))
    return () => {
      gone = true
    }
  }, [looks])
  const option = options?.find((o) => o.id === id)
  const { model, models, setModel } = useModel(option)
  const other = useMemo<OtherAi | undefined>(
    () => option && { provider: option.provider, ...(option.geminiTier && { geminiTier: option.geminiTier }), ...(option.provider === 'openrouter' && model.trim() && { model: model.trim() }) },
    [option, model],
  )
  if (!options) return null
  if (!other) return <p className="text-sm text-muted-foreground">To try {one ? 'it' : 'them'} with another AI, connect one in Settings.</p>
  return (
    <div className="space-y-3">
      <label className="block text-sm">
        Try {one ? 'it' : 'them'} with
        <select className="mt-1 block min-h-9 w-full rounded-md border border-border bg-background px-2 desk:min-h-11" value={id} onChange={(e) => setId(e.target.value)}>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
      {option?.provider === 'openrouter' && (
        <label className="block text-sm">
          Model
          <Input list="wrapped-models" value={model} onChange={(e) => setModel(e.target.value)} />
          <datalist id="wrapped-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
      )}
      <PaidButton letters={letters} work={work} quiet starting={starting} looks={looks} other={other} said={said} start={() => start(other)}>
        {children}
      </PaidButton>
    </div>
  )
}

/** The OpenRouter model: the one in Settings until the user picks another. */
function useModel(option: CloudKeyOption | undefined) {
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const router = option?.provider === 'openrouter'
  useEffect(() => {
    if (!router) return
    let gone = false
    void sessionOn({ provider: 'openrouter' }).then((s) => !gone && setModel((before) => before || s.phases.phase4.model), () => {})
    void getOpenRouterCatalogue().then((c) => !gone && setModels(c.models.filter(isTextPipelineModel).map((m) => m.id)), () => {})
    return () => {
      gone = true
    }
  }, [router])
  return { model, models, setModel }
}
