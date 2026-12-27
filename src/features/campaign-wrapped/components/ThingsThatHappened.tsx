// What an AI can find in the sessions: the button that has it read them, with
// what that costs, and a row for each kind of thing once any has been read.

import { Button } from '@/platform/ui/button'
import { modelReplacedWords } from '@/platform/hooks/useModelReplacedToast'
import type { CampaignTally } from '@shared/contracts/campaignTally'
import type { ReadingState } from '@shared/contracts/foundMoments'
import { HAPPENED_ROWS } from '@shared/wrapped/happened'
import type { TallyActions } from '../hooks/useCampaignTally'
import type { Reading } from '../hooks/useReading'
import { named, plural } from '../lib/words'
import { KindRow } from './HappenedRow'
import { HeroesQuestion } from './HeroesQuestion'
import { ReadEachSession } from './ReadEachSession'
import { PaidButton } from './PaidButton'
import { AnotherAi } from './AnotherAi'
import { WhichAi } from './WhichAi'

export function ThingsThatHappened({ tally, actions, reading, looks }: { tally: CampaignTally; actions: TallyActions; reading: Reading; looks: number }) {
  const { read, declined, toRead, noHeroes, heard } = tally.reading
  return (
    <section className="space-y-3" aria-labelledby="wrapped-happened" data-wrapped-happened>
      <h3 id="wrapped-happened" className="font-medium">Things that happened</h3>
      <p className="text-sm text-muted-foreground">
        An AI can read these sessions and point at the funniest scenes, crimes, romances, promises, last words and more. Tomes checks
        each one against the transcript, and adds them up itself. You can make a Wrapped without this: it adds cards.
      </p>
      {noHeroes && <HeroesQuestion heard={heard} onSave={(heroes) => actions.changeList({ kind: 'heroes', heroes })} />}
      <WhichAi looks={looks} />
      <ReadEachSession looks={looks} inWrapped />
      <ReadingButton tally={tally} reading={reading} looks={looks} />
      {(read > 0 || declined.length > 0) && toRead.length === 0 && !reading.busy && <p className="text-sm">Every session here with a transcript has been read.</p>}
      {read > 0 && (
        <ul className="rounded-lg border border-border">
          {HAPPENED_ROWS.map((kind) => <KindRow key={kind} kind={kind} tally={tally} actions={actions} />)}
        </ul>
      )}
    </section>
  )
}

const lettersOf = (sessions: readonly { letters: number }[]) => sessions.reduce((n, s) => n + s.letters, 0)
const idsOf = (sessions: readonly { session: string }[]) => sessions.map((s) => s.session)

function ReadingButton({ tally, reading, looks }: { tally: CampaignTally; reading: Reading; looks: number }) {
  const { campaign } = tally
  const { read, declined, noHeroes } = tally.reading
  // What the user kept the AI away from goes to it only at a press of its own.
  const toRead = tally.reading.toRead.filter((s) => !s.leftOut)
  const kept = tally.reading.toRead.filter((s) => s.leftOut)
  if (reading.busy) return <UnderWay state={reading.state!} here={reading.state!.campaign === campaign} stop={reading.stop} />
  const again = toRead.filter((s) => s.again).length
  const last = reading.state?.campaign === campaign ? reading.state : null
  return (
    <>
      {last?.state === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          The reading stopped: {last.message} What was read before that is kept.
        </p>
      )}
      {last?.replaced && <p className="text-sm">{modelReplacedWords(last.replaced)}</p>}
      {last?.state === 'stopped' && toRead.length > 0 && <p className="text-sm">You stopped the reading. What was read before that is kept.</p>}
      {toRead.length > 0 && (
        <PaidButton letters={lettersOf(toRead)} work="reading" said={`Read ${plural(toRead.length, 'session')}`} starting={reading.starting} looks={looks} start={() => reading.start(campaign, idsOf(toRead))}>
          {!noHeroes && ' Each is read once, unless you add something to look for.'}
          {` ${named(tally, toRead)}.`}
          {again > 0 && ` ${plural(again, 'session')} ${again === 1 ? 'was' : 'were'} read before, but ${again === 1 ? 'its' : 'their'} words have changed since.`}
        </PaidButton>
      )}
      {kept.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">You kept the AI away from {named(tally, kept)}. The free counts still include {kept.length === 1 ? 'it' : 'them'}.</p>
          <PaidButton letters={lettersOf(kept)} work="reading" said={`Read ${named(tally, kept).toLowerCase()} ${read + toRead.length > 0 ? 'too' : 'after all'}`} quiet starting={reading.starting} looks={looks} start={() => reading.start(campaign, idsOf(kept))} />
        </div>
      )}
      {declined.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">
            The AI declined to read {plural(declined.length, 'session')}{declined.some((s) => !s.whole) && ', or a part of one'}, or gave no answer Tomes could use, so things may be missing there.
          </p>
          <PaidButton letters={lettersOf(declined)} work="reading" said={`Try ${declined.length === 1 ? 'it' : 'them'} again`} quiet starting={reading.starting} looks={looks} start={() => reading.start(campaign, idsOf(declined), true)} />
          <AnotherAi letters={lettersOf(declined)} work="reading" one={declined.length === 1} said={`Ask it to read ${declined.length === 1 ? 'it' : 'them'}`} starting={reading.starting} looks={looks} start={(other) => reading.start(campaign, idsOf(declined), true, other)} />
        </div>
      )}
    </>
  )
}

function UnderWay({ state: { state, sessions, parts, campaign, spentUsd, replaced }, here, stop }: { state: ReadingState; here: boolean; stop: () => Promise<void> }) {
  const share = (sessions.done + (parts ? parts.done / parts.total : 0)) / sessions.total
  return (
    <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
      <p className="font-medium" role="status">
        {state === 'waiting' ? 'Waiting for your chronicle to be written first' : state === 'starting' ? 'Starting to read a session' : `Reading session ${Math.min(sessions.done + 1, sessions.total)} of ${sessions.total}`}
        {!here && ` of ${campaign || 'another campaign'}`}
      </p>
      {replaced && <p>{modelReplacedWords(replaced)}</p>}
      <div role="progressbar" aria-label="How far the reading is" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * share)} className="h-2 overflow-hidden rounded-sm bg-muted">
        <div className="h-full bg-primary" style={{ width: `${100 * share}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-muted-foreground">
        <span className="min-w-52 flex-1">
          You can leave this page or close it, and it goes on. Each session counts as soon as it is read.{spentUsd >= 0.005 && ` So far $${spentUsd.toFixed(2)}.`}
        </span>
        <Button size="sm" variant="outline" onClick={() => void stop()}>
          Stop
        </Button>
      </div>
    </div>
  )
}
