// Something the user wants counted, in their own words.

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import type { CampaignTally, WordCounter } from '@shared/contracts/campaignTally'
import type { TallyActions } from '../hooks/useCampaignTally'
import { inWords, plural, sessionName, voiceName } from '../lib/words'
import { Happened, happenedInShort } from './HappenedRow'
import { MomentList } from './MomentList'
import { TallyRow } from './TallyRow'

type Props = { counter: WordCounter; tally: CampaignTally; actions: TallyActions }

export function CounterRow({ counter, tally, actions }: Props) {
  const Behind = counter.happens ? HappeningCounter : WordsCounter
  return (
    <TallyRow
      id={counter.id}
      title={counter.name}
      {...(counter.happens ? happenedInShort(counter.id, tally) : heardInShort(counter, tally))}
      on={!tally.list.off.includes(counter.id)}
      onSwitch={(on) => void actions.changeList({ kind: 'track', id: counter.id, on })}
    >
      <Behind counter={counter} tally={tally} actions={actions} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void actions.changeList({ kind: 'happens', id: counter.id, on: !counter.happens })}>
          {counter.happens ? 'Count the words instead' : 'Look for it happening instead'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void actions.changeList({ kind: 'remove', id: counter.id })}>
          Remove from the list
        </Button>
      </div>
    </TallyRow>
  )
}

/** Something an AI looks for by what it means. */
const HappeningCounter = ({ counter, tally, actions }: Props) => (
  <>
    <Happened id={counter.id} tally={tally} actions={actions} />
    <p className="text-sm text-muted-foreground">An AI looks for this happening whenever sessions are read, below under Things that happened.</p>
  </>
)

function heardInShort(counter: WordCounter, tally: CampaignTally) {
  const found = tally.counters.find((c) => c.id === counter.id)
  if (!found?.total) return { total: plural(0, 'time'), detail: 'Not heard in these sessions' }
  const latest = tally.sessions.find((s) => s.id === found.moments[0].session)
  return { total: plural(found.total, 'time'), detail: `Mostly ${voiceName(found.byVoice[0].voice)}. Latest: ${sessionName(latest).toLowerCase()}` }
}

function WordsCounter({ counter, tally, actions }: Props) {
  const [another, setAnother] = useState('')
  const found = tally.counters.find((c) => c.id === counter.id)
  const addWording = (wording: string) => {
    if (wording.trim() && !counter.wordings.includes(wording.trim())) void actions.changeList({ kind: 'wording', id: counter.id, wording: wording.trim(), on: true })
  }
  return (
    <>
      {found && found.total > 0 && <p className="text-sm">{inWords(found.byVoice.map((b) => `${voiceName(b.voice)} ${b.count}`))}</p>}
      <MomentList found={found} sessions={tally.sessions} actions={actions} />
      <div className="space-y-2 text-sm">
        <p className="font-medium">Words that count</p>
        <ul className="flex flex-wrap gap-2">
          {counter.wordings.map((w) => (
            <li key={w} className="flex items-center gap-1 rounded-md border border-input px-2 py-1">
              {w}
              {counter.wordings.length > 1 && (
                <button type="button" className="p-1" aria-label={`Stop counting “${w}”`} onClick={() => void actions.changeList({ kind: 'wording', id: counter.id, wording: w, on: false })}>
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
          {found?.alsoHeard.map((a) => (
            <li key={a.wording}>
              <Button size="sm" variant="outline" onClick={() => addWording(a.wording)}>
                <Plus className="mr-1 h-3.5 w-3.5" /> {a.wording} (heard {plural(a.count, 'time')})
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex max-w-md gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            addWording(another)
            setAnother('')
          }}
        >
          <Input aria-label="Another way your table says it" placeholder="Another way your table says it" maxLength={200} value={another} onChange={(e) => setAnother(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={!another.trim()}>
            Add
          </Button>
        </form>
        <label className="flex flex-wrap items-center gap-2">
          Said by
          <select
            className="rounded-md border border-input bg-background px-2 py-1 desk:min-h-11"
            value={counter.hero ?? ''}
            onChange={(e) => void actions.changeList({ kind: 'saidBy', id: counter.id, hero: e.target.value || null })}
          >
            <option value="">anyone</option>
            {[...new Set([...tally.heroes.map((h) => h.name), ...(counter.hero ? [counter.hero] : [])])].map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </label>
      </div>
    </>
  )
}
