// A made Wrapped, for the GM to look over: which cards the table sees, in what
// tone and words, and who is left out.

import { useRef, useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { HUMOUR_LEVELS, isEdgy, type HumourLevel } from '@shared/contracts/humourTaste'
import type { MadeWrapped } from '@shared/contracts/madeWrapped'
import { cardsToWord, lettersToWord } from '@shared/engine/pipeline/wordCards'
import { whyThisTone } from '@shared/wrapped/humour'
import { storyOf, tell } from '@shared/wrapped/tell'
import { useMade, type Made } from '../hooks/useMade'
import { plural } from '../lib/words'
import { CheckCard } from './CheckCard'
import { MakeVideo } from './MakeVideo'
import { PaidButton } from './PaidButton'
import { RefusedCards } from './RefusedCards'
import { WhichAi } from './WhichAi'
import { WrappedStory } from './WrappedStory'

const TONES: Record<HumourLevel, string> = {
  family: 'Leaves out the swearing, romance and gore Tomes knows of. Read the cards before children see them.',
  cheeky: 'Mild jokes, strong swear words starred out.',
  dark: 'Death, crime and terrible decisions, told with a straight face.',
  filthy: 'Crude and sweary, in full.',
}
const SECONDS_A_CARD = 12
const howLong = (cards: number) => {
  const minutes = Math.max(1, Math.round((cards * SECONDS_A_CARD) / 60))
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`
}

export function CheckWrapped({ id, looks, back }: { id: string; looks: number; back: () => void }) {
  const it = useMade(id)
  const [playing, setPlaying] = useState<'table' | 'gm' | null>(null)
  const [filming, setFilming] = useState(false)
  const { made, failed, change } = it
  const asking = useRef<HTMLDivElement>(null)
  const away = <Button variant="ghost" onClick={back}><ArrowLeft /> Back to the list</Button>
  if (!made) return <div className="space-y-3">{away}{failed ? <p role="alert" className="text-sm text-destructive">Couldn&apos;t open it: {failed}</p> : <p className="text-sm">Opening it…</p>}</div>

  const told = tell(made)
  const forTable = told.filter((t) => !t.card.gm)
  const asks = forTable.filter((t) => t.asks)
  const spare = forTable.filter((t) => !t.shown && !t.asks && !t.kept)
  const kept = forTable.filter((t) => t.kept)
  const mine = told.filter((t) => t.card.gm)
  const story = storyOf(told, playing === 'gm')
  const count = storyOf(told, false).length
  const title = `${made.campaign || 'Campaign Wrapped'}, ${made.covers.replace(/^S/, 's')}`
  const rows = (cards: typeof told) => cards.map((t) => <CheckCard key={t.card.id} told={t} change={change} />)
  return (
    <div className="space-y-5" data-check-wrapped>
      <div className="space-y-2">
        {away}
        <h3 className="text-xl font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">Your Wrapped is ready to look over. Nobody sees it until you show it, and it stays as it is when your sessions change.</p>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5 max-lg:order-2">
          {asks.length > 0 && <div ref={asking}><Group title={asks.length === 1 ? 'One card needs your yes' : `${asks.length} cards need your yes`}>{rows(asks)}</Group></div>}
          <Group title="What players will see" about={count ? 'Each card is something they said, did or rolled themselves.' : 'Nothing yet: tick at least one card.'}>{rows(forTable.filter((t) => t.shown))}</Group>
          {spare.length > 0 && <Group title="Spare cards" about="Good ones that would make it run long. Tick one to add it." folded>{rows(spare)}</Group>}
          {mine.length > 0 && (
            <Group title="Only you" about="These are never in what players see.">
              {rows(mine)}
              {mine.some((t) => t.shown) && <li className="py-3"><Button variant="outline" onClick={() => setPlaying('gm')}>See yours</Button></li>}
            </Group>
          )}
          {kept.length > 0 && <p className="text-sm text-muted-foreground">{whyNot(kept.filter((t) => t.kept === 'names').length, kept.filter((t) => t.kept === 'tone').length, kept.filter((t) => t.kept === 'never').length, made.tone)}</p>}
        </div>
        <aside className="min-w-0 space-y-5 max-lg:contents">
          <Box title={count ? `${plural(count, 'card')}, ${howLong(count)}` : 'No cards yet'}>
            <div className="flex flex-wrap gap-3">
              <Button disabled={!count} onClick={() => setPlaying('table')}>See it as they will</Button>
              <Button variant="outline" disabled={!count || it.wording} onClick={() => setFilming(true)}>Make a video</Button>
            </div>
            {/* On a wide screen it stands right beside this. */}
            {asks.length > 0 && <p className="text-sm lg:hidden">{asks.length === 1 ? 'One card is' : `${asks.length} cards are`} left out until you say yes. <button type="button" className="inline-flex items-center underline underline-offset-4 desk:min-h-11" onClick={() => asking.current?.scrollIntoView({ block: 'center' })}>{asks.length === 1 ? 'Look at it' : 'Look at them'}</button></p>}
            <p className="text-sm text-muted-foreground">Best played together at the table: it fills the screen. The video is for sharing afterwards, with your own song.</p>
          </Box>
          <Tone made={made} it={it} looks={looks} />
          {made.heroes.length > 0 && <LeaveOut made={made} change={change} />}
          <Box title="Never in it" last>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>Dice rolled by the GM</li>
              <li>A monster&apos;s hit points or armour</li>
              <li>Worst rolls, longest turns or who talks most</li>
              <li>Player names on your Speakers list</li>
              {made.never.length > 0 && <li>Your own: {made.never.join(', ')}</li>}
            </ul>
          </Box>
        </aside>
      </div>
      {playing && story.length > 0 && <WrappedStory title={title} cards={story} close={() => setPlaying(null)} />}
      {filming && <MakeVideo made={made} story={storyOf(told, false)} close={() => setFilming(false)} />}
    </div>
  )
}

function whyNot(names: number, tone: number, never: number, level: HumourLevel): string {
  const label = HUMOUR_LEVELS.find((l) => l.id === level)!.label
  return [
    names > 0 && `${plural(names, 'card')} left out, because ${names === 1 ? 'it names' : 'they name'} somebody you left out.`,
    tone > 0 && `${plural(tone, 'card')} left out, because ${tone === 1 ? "it isn't" : "they aren't"} ${label}.`,
    never > 0 && `${plural(never, 'card')} left out, because Tomes shows nothing sexual about a child or a teenager.`,
  ].filter(Boolean).join(' ')
}

const BOX = 'space-y-3 rounded-lg border border-border p-4'

function Group({ title, about, folded, children }: { title: string; about?: string; folded?: boolean; children: ReactNode }) {
  const inside = (
    <>
      {about && <p className="text-sm text-muted-foreground">{about}</p>}
      <ul className="divide-y divide-border">{children}</ul>
    </>
  )
  if (folded) return <details className={BOX}><summary className="cursor-pointer font-medium">{title}</summary><div className="mt-3 space-y-3">{inside}</div></details>
  return <section className={BOX} aria-label={title}><h4 className="font-medium">{title}</h4>{inside}</section>
}

/** `last`: below the cards where there is one column. */
const Box = ({ title, last, children }: { title: string; last?: boolean; children: ReactNode }) => (
  <section className={`${BOX} ${last ? 'max-lg:order-3' : 'max-lg:order-1'}`} aria-label={title}>
    <h4 className="font-medium">{title}</h4>
    {children}
  </section>
)

function Tone({ made, it: { change, word, wording, worded }, looks }: { made: MadeWrapped; it: Made; looks: number }) {
  const open = cardsToWord(made)
  const already = open.some((t) => t.by === 'ai')
  return (
    <Box title="Tone">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Tone">
        {HUMOUR_LEVELS.map(({ id, label }) => (
          <Button key={id} size="sm" variant={made.tone === id ? 'default' : 'outline'} aria-pressed={made.tone === id} disabled={wording} onClick={() => void change({ kind: 'tone', tone: id })}>{label}</Button>
        ))}
      </div>
      <p className="text-sm">{whyThisTone(made.humour)}</p>
      <p className="text-sm text-muted-foreground">
        {TONES[made.tone]} The tone changes the words and which cards go first, never what happened or the numbers.
        {isEdgy(made.tone) && ' The whole table will see it, so check they are happy with that.'}
      </p>
      {isEdgy(made.tone) && open.length > 0 && (
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm" data-adults-note>
          This is fiction, for adults. Until you ask your AI, the jokes are Tomes&apos; own. Your AI decides how far it goes, and some, Claude included, may refuse. You see every card before anyone else does.
        </p>
      )}
      {open.length > 0 && <WhichAi looks={looks} />}
      {open.length > 0 && (
        <PaidButton
          letters={lettersToWord(made)} work="wording" quiet starting={wording} looks={looks} start={word}
          said={already ? 'Ask for other jokes' : 'Let your AI write the jokes'}
        >
          {' '}It gets the words on these cards, and up to five spare moments to hear how your table jokes. Every number and name on them still comes from Tomes. If it refuses some, Tomes asks again in smaller parts, which adds a little.
        </PaidButton>
      )}
      <p role="status" className="text-sm">
        {wording && 'Your AI is writing. This can take a minute or two. If you leave, the words are here when you come back.'}
        {worded && (worded.worded === 0
          ? 'Your AI wrote nothing that Tomes could use, so the cards keep the words they had.'
          : `New words on ${worded.worded} of ${plural(worded.asked, 'card')}.${worded.worded < worded.asked ? ' The rest keep the words they had: your AI refused or skipped them, or wrote a fact of its own.' : ''}`)}
        {worded && worded.spentUsd >= 0.005 && ` It cost $${worded.spentUsd.toFixed(2)}.`}
      </p>
      <RefusedCards made={made} word={word} wording={wording} looks={looks} />
    </Box>
  )
}

function LeaveOut({ made, change }: { made: MadeWrapped; change: Made['change'] }) {
  return (
    <Box title="Leave someone out">
      <p className="text-sm text-muted-foreground">If a player would rather not be in it. Every card that names them goes too.</p>
      <ul className="space-y-1">
        {made.heroes.map((hero) => (
          <li key={hero}>
            <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm desk:min-h-11">
              <input type="checkbox" className="size-5" checked={made.out.includes(hero)} onChange={(e) => void change({ kind: 'out', hero, out: e.target.checked })} />
              Leave out {hero}
            </label>
          </li>
        ))}
      </ul>
    </Box>
  )
}
