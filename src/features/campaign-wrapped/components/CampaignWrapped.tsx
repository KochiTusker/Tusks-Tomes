// Campaign Wrapped: one list of what the campaign adds up to. Switched off in
// Settings it is not there at all.

import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { Input } from '@/platform/ui/input'
import type { CampaignTally, ListChange, TallyRange, TallySources, WordCounter } from '@shared/contracts/campaignTally'
import { useCampaignWrappedOn } from '../hooks/useCampaignWrappedOn'
import { useCampaignTally, type TallyActions } from '../hooks/useCampaignTally'
import { useReading } from '../hooks/useReading'
import { csvUrl } from '../lib/campaignWrappedClient'
import { inWords, plural, sessionName } from '../lib/words'
import { BuiltInRows } from './BuiltInRows'
import { AtAGlance, NotYet } from './AtAGlance'
import { CheckWrapped } from './CheckWrapped'
import { CounterRow } from './CounterRow'
import { LookInRecordings } from './LookInRecordings'
import { MakeWrapped } from './MakeWrapped'
import { RangePicker } from './RangePicker'
import { ThingsThatHappened } from './ThingsThatHappened'

const SELECT = 'min-w-0 max-w-full rounded-md border border-input bg-background px-2 py-1 text-sm desk:min-h-11'
const SOURCES: Record<TallySources, string> = { both: 'Transcripts and dice', transcripts: 'Transcripts only', dice: 'Dice from Foundry only' }

/** `looks`: how often the page was opened, each time counted afresh.
 *  `toQuestion`: goes up each time it was opened to answer one. */
export function CampaignWrapped({ looks = 0, toQuestion = 0 }: { looks?: number; toQuestion?: number }) {
  const on = useCampaignWrappedOn()
  const [range, setRange] = useState<TallyRange>({ kind: 'all' })
  const { campaigns, campaign, choose, tally, failed, again, actions } = useCampaignTally(on, range, looks)
  const reading = useReading(on, again, looks)
  /** The made one that is open. */
  const [made, setMade] = useState<string | null>(null)
  /** `before`: the count that was on the page as it was opened. The question
   *  is shown under the next one, once the page has gone to its top. */
  const opened = useRef<{ time: number; before: CampaignTally | null; shown: boolean }>({ time: 0, before: null, shown: true })
  useEffect(() => {
    if (toQuestion !== opened.current.time) opened.current = { time: toQuestion, before: tally, shown: false }
    if (opened.current.shown || !tally || tally === opened.current.before) return
    opened.current.shown = true
    document.getElementById('wrapped-happened')?.scrollIntoView()
  }, [toQuestion, tally])
  if (!on) return null
  if (made) {
    return (
      <Card data-campaign-wrapped>
        <CardContent className="pt-6">
          <CheckWrapped id={made} looks={looks} back={() => setMade(null)} />
        </CardContent>
      </Card>
    )
  }
  return (
    <Card data-campaign-wrapped>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Campaign Wrapped <ExperimentalChip />
        </CardTitle>
        <CardDescription>Everything Tomes keeps track of in a campaign, in one list. Open a row to see what is behind it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {failed && <p role="alert" className="text-sm text-destructive">Couldn&apos;t read your sessions: {failed}</p>}
        {campaigns?.length === 0 && <p className="text-sm">There are no saved sessions yet. Finish a chronicle, and it is counted here.</p>}
        {campaign !== undefined && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex min-w-0 items-center gap-2 text-sm">
              Campaign
              <select className={SELECT} value={campaign} onChange={(e) => choose(e.target.value)}>
                {campaigns!.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name || 'No campaign name'} ({plural(c.sessions, 'session')})
                  </option>
                ))}
              </select>
            </label>
            <RangePicker onRange={setRange} />
          </div>
        )}
        {tally && (
          <>
            {tally.leftOut.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Left out, because {range.kind === 'dates' ? 'nobody filled in the day they were played' : 'they have no session number or day'}:{' '}
                {inWords(tally.leftOut.map(sessionName))}.
              </p>
            )}
            {tally.unread > 0 && (
              <p role="alert" className="text-sm text-destructive">
                {plural(tally.unread, 'saved file')} couldn&apos;t be read, so anything {tally.unread === 1 ? 'it holds' : 'they hold'} for this campaign is missing here.
              </p>
            )}
            {tally.outOfReach && (
              <p role="alert" className="text-sm text-destructive">
                Some of your saved sessions are in a folder Tomes can&apos;t reach now. If any belong to this campaign, they are missing here.
              </p>
            )}
            <AtAGlance tally={tally} />
            <MakeWrapped key={tally.campaign} tally={tally} range={range} changeList={actions.changeList} open={setMade} />
            {tally.list.sources !== 'dice' && <AddCounter counters={tally.list.counters} changeList={actions.changeList} />}
            {tally.jokes.length > 0 && <Jokes tally={tally} changeList={actions.changeList} />}
            <ul className="rounded-lg border border-border">
              {tally.list.sources !== 'dice' && tally.list.counters.map((c) => <CounterRow key={c.id} counter={c} tally={tally} actions={actions} />)}
              <BuiltInRows tally={tally} actions={actions} />
            </ul>
            <OldWords tally={tally} look={actions.lookInRecordings} />
            {tally.list.sources !== 'dice' && <ThingsThatHappened tally={tally} actions={actions} reading={reading} looks={looks} />}
            <NotYet />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex min-w-0 items-center gap-2 text-sm">
                Where to look
                <select className={SELECT} value={tally.list.sources} onChange={(e) => void actions.changeList({ kind: 'sources', sources: e.target.value as TallySources })}>
                  {Object.entries(SOURCES).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <Button asChild variant="outline" size="sm">
                <a href={csvUrl(tally.campaign, range)} download={`${tally.campaign.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'campaign'} wrapped.csv`}>
                  <Download className="mr-1 h-3.5 w-3.5" /> Save as a spreadsheet
                </a>
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** Quotes around it are how people write "these exact words". */
const bare = (typed: string) => typed.trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()

const newCounter = (words: string): ListChange => ({ kind: 'counter', counter: { id: `c${Date.now().toString(36)}`, name: words, wordings: [words], hero: null } })

function AddCounter({ counters, changeList }: { counters: readonly WordCounter[]; changeList: TallyActions['changeList'] }) {
  const [typed, setTyped] = useState('')
  const words = bare(typed)
  const already = counters.some((c) => c.name.toLowerCase() === words.toLowerCase())
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!words || already) return
        void changeList(newCounter(words))
        setTyped('')
      }}
    >
      <label htmlFor="wrapped-add" className="block font-medium">
        Count something your table says
      </label>
      <div className="flex flex-wrap gap-2">
        <Input id="wrapped-add" className="min-w-48 flex-1" maxLength={200} placeholder="A word, a catchphrase, a running joke" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" disabled={!words || already}>
          Add to the list
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {already ? 'That is already on your list.' : 'Tomes looks for these words in every session, old ones too. It costs nothing. For something your table does, open it in the list and let an AI look for it happening.'}
      </p>
    </form>
  )
}

/** Phrases an AI took for a running joke, said in several sessions. */
function Jokes({ tally: { jokes }, changeList }: { tally: CampaignTally; changeList: TallyActions['changeList'] }) {
  return (
    <div className="space-y-2 text-sm" data-wrapped-jokes>
      <p className="font-medium">Are these running jokes of yours?</p>
      <ul className="space-y-2">
        {jokes.map(({ phrase, sessions }) => (
          <li key={phrase} className="flex flex-wrap items-center gap-2">
            <span>“{phrase}”, said in {plural(sessions, 'session')}</span>
            <Button size="sm" variant="outline" aria-label={`Count “${phrase}”`} onClick={() => void changeList(newCounter(phrase))}>
              Count it
            </Button>
            <Button size="sm" variant="ghost" aria-label={`“${phrase}” is not a joke`} onClick={() => void changeList({ kind: 'notJoke', phrase })}>
              Not a joke
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function OldWords({ tally, look }: { tally: CampaignTally; look: TallyActions['lookInRecordings'] }) {
  const corrected = tally.sessions.filter((s) => s.words === 'corrected').length
  const none = tally.sessions.filter((s) => s.words === 'none').length
  if (tally.list.sources === 'dice' || corrected + none === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
      <p className="min-w-60 flex-1">
        {corrected > 0 && `${plural(corrected, 'older session')} only ${corrected === 1 ? 'has' : 'have'} the transcript with its names corrected, so a joke name may be missing there. `}
        {none > 0 && `${plural(none, 'session')} ${none === 1 ? 'has' : 'have'} no transcript.`}
      </p>
      {corrected > 0 && <LookInRecordings look={look} />}
    </div>
  )
}
