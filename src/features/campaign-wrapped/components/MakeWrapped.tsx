// Making a Wrapped of the sessions the page adds up, and opening one that was
// made before.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import { HumourTasteLine } from '@/features/pipeline'
import type { CampaignTally, TallyRange } from '@shared/contracts/campaignTally'
import type { MadeSummary } from '@shared/contracts/madeWrapped'
import type { TallyActions } from '../hooks/useCampaignTally'
import { deleteMade, listMade, makeWrapped } from '../lib/campaignWrappedClient'
import { plural, whichUnread } from '../lib/words'

/** To the minute, or several of one day look the same. */
const day = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function MakeWrapped({ tally, range, changeList, open }: { tally: CampaignTally; range: TallyRange; changeList: TallyActions['changeList']; open: (id: string) => void }) {
  const { campaign, sessions, reading, list } = tally
  const [before, setBefore] = useState<MadeSummary[]>([])
  const [busy, setBusy] = useState(false)
  // Pressing the button leaves the box too, and what was typed counts.
  const saving = useRef(Promise.resolve(true))
  const taste = useRef(Promise.resolve())
  const tasteSaving = useCallback((saved: Promise<void>) => { taste.current = saved }, [])
  useEffect(() => {
    let gone = false
    listMade(campaign).then((made) => !gone && setBefore(made), () => {})
    return () => {
      gone = true
    }
  }, [campaign])
  const make = async () => {
    setBusy(true)
    try {
      await taste.current
      const saved = await saving.current
      saving.current = Promise.resolve(true)
      // Not saved, and the box says again what counts: look at that first.
      if (!saved) return setBusy(false)
      open((await makeWrapped({ campaign, range })).id)
    } catch (err) {
      toast.error(`Couldn't make it: ${(err as Error).message}`)
      setBusy(false)
    }
  }
  const remove = async ({ id, covers, madeAt }: MadeSummary) => {
    if (!window.confirm(`Delete the Wrapped of ${covers} that you made on ${day(madeAt)}? Your sessions are not touched. This can't be undone.`)) return
    try {
      await deleteMade(id)
      setBefore((all) => all.filter((m) => m.id !== id))
    } catch (err) {
      toast.error(`Couldn't delete it: ${(err as Error).message}`)
    }
  }
  const unread = reading.toRead.length
  return (
    <section className="space-y-3 rounded-lg border border-border p-4" aria-labelledby="wrapped-make" data-wrapped-make>
      <h3 id="wrapped-make" className="font-medium">Your Wrapped</h3>
      <p className="text-sm text-muted-foreground">
        Cards to flick through with your table, made of the sessions chosen above. You can make one now: it needs no AI and costs nothing, and you check every card first.
      </p>
      <HumourTasteLine onSaving={tasteSaving} />
      <Never topics={list.never ?? []} save={(topics) => { saving.current = changeList({ kind: 'never', topics }) }} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={busy || !sessions.length} onClick={() => void make()}>{busy ? 'Making it…' : `Make a Wrapped of ${plural(sessions.length, 'session')}`}</Button>
        {unread > 0 && list.sources !== 'dice' && (
          <p className="min-w-52 flex-1 text-sm text-muted-foreground">
            No AI has read {sessions.length === 1 ? 'this session' : unread === sessions.length ? 'these sessions' : `${unread} of these`} yet{unread < sessions.length && `: ${whichUnread(tally)}`}{unread === sessions.length && '.'} That is optional: with {unread === 1 ? 'it' : 'them'} read there can also be cards for crimes, romances, promises and the funniest scenes. See Things that happened.
          </p>
        )}
      </div>
      {before.length > 0 && (
        <div className="space-y-2 text-sm">
          <p className="font-medium">Made before</p>
          <ul className="space-y-1">
            {before.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-40 flex-1">{m.covers}, made on {day(m.madeAt)}</span>
                <Button size="sm" variant="outline" aria-label={`Open ${m.covers}, made on ${day(m.madeAt)}`} onClick={() => open(m.id)}>Open</Button>
                <Button size="sm" variant="ghost" aria-label={`Delete ${m.covers}, made on ${day(m.madeAt)}`} onClick={() => void remove(m)}>Delete</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Saved on leaving the box, for this campaign. */
function Never({ topics, save }: { topics: string[]; save: (topics: string[]) => void }) {
  const saved = topics.join(', ')
  const [typed, setTyped] = useState(saved)
  const [was, setWas] = useState(saved)
  if (was !== saved) {
    setWas(saved)
    setTyped(saved)
  }
  const leave = () => {
    const next = [...new Set(typed.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))]
    if (next.join(', ') !== saved) save(next)
  }
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">Never joke about</span>
      <Input value={typed} maxLength={1000} placeholder="spider, shipwreck" onChange={(e) => setTyped(e.target.value)} onBlur={leave} onKeyDown={(e) => e.key === 'Enter' && leave()} />
      <span className="block text-muted-foreground">Words with commas between them. A card with one of them in it is not made.</span>
    </label>
  )
}
