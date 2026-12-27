// The rows Tomes knows by itself: who turned up, hours, the days between, who
// talked most, quotes, jests and gore, laughs, damage, natural 20s, times down.

import { useState } from 'react'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import type { BuiltInRow, CampaignTally, DownPlace, HeroTally, Highlight, TallySession } from '@shared/contracts/campaignTally'
import type { TallyActions } from '../hooks/useCampaignTally'
import { hoursAndMinutes, inWords, plural, sessionName, voiceName } from '../lib/words'
import { plainName } from '@shared/rolls/names'
import { LookInRecordings } from './LookInRecordings'
import { MomentCard } from './MomentCard'
import { MomentList } from './MomentList'
import { TallyRow } from './TallyRow'

type Props = { tally: CampaignTally; actions: TallyActions }

export function BuiltInRows({ tally, actions }: Props) {
  const { list, sessions } = tally
  const sessionOf = new Map(sessions.map((s) => [s.id, s]))
  const row = (id: BuiltInRow) => ({
    id,
    on: !list.off.includes(id),
    onSwitch: (on: boolean) => void actions.changeList({ kind: 'track', id, on }),
  })
  return (
    <>
      {list.sources !== 'dice' && (
        <TallyRow {...row('attendance')} title="Who turned up" {...attendanceInShort(tally)}>
          <Attendance tally={tally} actions={actions} sessionOf={sessionOf} />
        </TallyRow>
      )}
      <TallyRow {...row('hours')} title="Hours played and longest night" {...hoursInShort(tally, sessionOf)}>
        <Hours tally={tally} look={actions.lookInRecordings} />
      </TallyRow>
      <TallyRow {...row('gaps')} title="Time between sessions" {...gapsInShort(tally, sessionOf)}>
        <Gaps tally={tally} sessionOf={sessionOf} />
      </TallyRow>
      {list.sources !== 'dice' && (
        <TallyRow {...row('talk')} title="Who talked the most" {...talkInShort(tally)}>
          <Talk tally={tally} />
        </TallyRow>
      )}
      {list.sources !== 'dice' && (
        <TallyRow {...row('quotes')} title="Most quoted" {...quotesInShort(tally)}>
          <Quotes tally={tally} sessionOf={sessionOf} />
        </TallyRow>
      )}
      {list.sources !== 'dice' && (
        <TallyRow {...row('highlights')} title="Jests and best kills" {...highlightsInShort(tally)}>
          <Highlights tally={tally} sessionOf={sessionOf} />
        </TallyRow>
      )}
      {list.sources !== 'dice' && (
        <TallyRow {...row('laughs')} title="Laughs round the table" {...laughsInShort(tally)}>
          <Laughs tally={tally} actions={actions} />
        </TallyRow>
      )}
      {list.sources !== 'transcripts' && (
        <TallyRow {...row('damage')} title="Damage dealt and taken" {...damageInShort(tally)}>
          <Damage tally={tally} sessionOf={sessionOf} />
        </TallyRow>
      )}
      {list.sources !== 'transcripts' && (
        <TallyRow {...row('naturals')} title="Natural 20s and natural 1s" {...naturalsInShort(tally)}>
          <Naturals tally={tally} />
        </TallyRow>
      )}
      <TallyRow {...row('downs')} title="Times each hero went down" {...downsInShort(tally)}>
        <Downs tally={tally} actions={actions} sessionOf={sessionOf} />
      </TallyRow>
    </>
  )
}

const NOTHING = { total: '–' }
const NEEDS_DICE = 'Needs dice from Foundry'
const DICE_LATER = 'The Foundry module that saves it is planned for Tomes 3.1.'
type SessionOf = ReadonlyMap<string, TallySession>

const wasThere = (h: HeroTally) => h.attendance.filter((a) => a.state === 'here').length
const known = (h: HeroTally) => h.attendance.filter((a) => a.state !== 'unknown').length

/** Voices were heard, but Tomes can't tell yet which of them are heroes. */
const nobodyNamed = ({ heroes, unlisted }: CampaignTally) => unlisted.length > 0 && !heroes.some((h) => known(h) > 0)
const NAME_FIRST = { ...NOTHING, detail: 'Say who the voices are first, under Who turned up' }

function attendanceInShort(tally: CampaignTally) {
  const { heroes, unlisted } = tally
  if (nobodyNamed(tally)) return { total: 'Start here', detail: `Tomes heard ${plural(unlisted.length, 'voice')}. Say which hero ${unlisted.length === 1 ? 'it is' : 'each one is'}, and it can count them` }
  const seen = heroes.filter((h) => known(h) > 0)
  if (!seen.length) return { ...NOTHING, detail: 'No heroes heard in these transcripts' }
  const always = seen.filter((h) => wasThere(h) === known(h)).map((h) => h.name)
  // Who said very little may well have been there.
  const missed = seen.every((h) => h.attendance.some((a) => a.state === 'away'))
  return { total: always.length ? `${always.length} never missed` : 'See who', detail: always.length ? inWords(always) : missed ? 'Everyone missed at least one' : 'Some said too little for Tomes to be sure' }
}

const NEXT = { here: false, away: true, ask: true, unknown: true } as const
const STATE = { here: 'there', away: 'not there', ask: 'said very little, so maybe there', unknown: 'not known' } as const

function Attendance({ tally, actions, sessionOf }: Props & { sessionOf: SessionOf }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Taken from who spoke in each transcript. If one is wrong, press it to change it. A question mark means they said very little, or the
        transcript has no names.
      </p>
      {tally.heroes.filter((h) => h.attendance.length > 0).map((h) => (
        <div key={h.name}>
          <p className="text-sm">
            <strong>{h.name}</strong>{' '}
            <span className="text-muted-foreground">
              {wasThere(h)} of {known(h)}
              {h.attendance.length < tally.sessions.length && `, since ${sessionName(sessionOf.get(h.attendance[0].session)).toLowerCase()}`}
            </span>
            <NotAHero hero={h.name} tally={tally} actions={actions} />
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {h.attendance.map((a) => {
              const s = sessionOf.get(a.session)
              return (
                <button
                  key={a.session}
                  type="button"
                  aria-label={`${h.name}, ${sessionName(s)}: ${STATE[a.state]}. Press to change`}
                  title={`${sessionName(s)}: ${STATE[a.state]}`}
                  className={`h-9 min-w-9 rounded-full border px-1 text-xs desk:h-11 desk:min-w-11 ${a.state === 'here' ? 'border-primary bg-primary text-primary-foreground' : 'border-input text-muted-foreground'}`}
                  onClick={() =>
                    void actions.changeSession(
                      a.session,
                      { kind: 'attendance', hero: h.name, there: NEXT[a.state] },
                      { said: `${h.name}: ${NEXT[a.state] ? 'there' : 'not there'} in ${sessionName(s).toLowerCase()}.`, undo: { kind: 'attendance', hero: h.name, there: a.byHand ? a.state === 'here' : null } },
                    )
                  }
                >
                  {s?.sessionNumber || '–'}
                  {(a.state === 'ask' || a.state === 'unknown') && '?'}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {tally.unlisted.length > 0 && (
        <div className="space-y-2 text-sm">
          <p>These voices aren&apos;t in your Speakers list, so Tomes doesn&apos;t count them. If one is a hero, say which:</p>
          <ul className="space-y-1">
            {tally.unlisted.map((name, i) => (
              <NameVoice key={name} number={i + 1} voice={name} onName={(hero) => void actions.changeList({ kind: 'heroes', heroes: { [name]: hero } })} />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

/** For one the user said was a hero: its voices go back to those Tomes asks about. */
function NotAHero({ hero, tally: { list }, actions }: Props & { hero: string }) {
  const voices = Object.keys(list.heroes).filter((voice) => plainName(list.heroes[voice]) === plainName(hero))
  if (!voices.length) return null
  return (
    <Button size="sm" variant="outline" aria-label={`${hero} is not a hero`} onClick={() => void actions.changeList({ kind: 'heroes', heroes: Object.fromEntries(voices.map((voice) => [voice, null])) })}>
      Not a hero
    </Button>
  )
}

/** The hero's name is asked for, because the voice may carry a player's. */
function NameVoice({ number, voice, onName }: { number: number; voice: string; onName: (hero: string) => void }) {
  const [hero, setHero] = useState('')
  return (
    <li>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          onName(hero.trim())
        }}
      >
        Unlisted speaker {number}: {voice}
        <Input aria-label={`The hero ${voice} plays`} placeholder="Hero's name" className="w-44" maxLength={200} value={hero} onChange={(e) => setHero(e.target.value)} />
        <Button type="submit" size="sm" variant="outline" disabled={!hero.trim()}>
          Save
        </Button>
      </form>
    </li>
  )
}

function hoursInShort({ hours }: CampaignTally, sessionOf: SessionOf) {
  if (!hours.longest) return { ...NOTHING, detail: 'No session says how long it was yet' }
  return { total: plural(Math.round(hours.minutes / 60), 'hour'), detail: `Longest: ${hoursAndMinutes(hours.longest.minutes)}, ${sessionName(sessionOf.get(hours.longest.session)).toLowerCase()}` }
}

function Hours({ tally: { sessions, hours }, look }: { tally: CampaignTally; look: TallyActions['lookInRecordings'] }) {
  const missing = sessions.length - hours.known
  return (
    <>
      <ul className="space-y-2">
        {sessions.filter((s) => s.minutes).map((s) => (
          <li key={s.id} className="text-sm">
            <span className="flex justify-between gap-3">
              {sessionName(s)} <span><strong>{hoursAndMinutes(s.minutes!)}</strong>{s.recorded && ' recorded'}</span>
            </span>
            <span aria-hidden className="mt-1 block h-2 rounded-sm bg-primary" style={{ width: `${(100 * s.minutes!) / hours.longest!.minutes}%` }} />
          </li>
        ))}
      </ul>
      {sessions.some((s) => s.minutes && s.recorded) && (
        <p className="text-sm text-muted-foreground">
          Recorded is up to the last word, without the breaks between the parts of a recording. You can fill in the real length on the saved session.
        </p>
      )}
      {missing > 0 && (
        <>
          <p className="text-sm text-muted-foreground">
            {plural(missing, 'session')} {missing === 1 ? "doesn't" : "don't"} say how long {missing === 1 ? 'it was' : 'they were'}. Tomes can look for {missing === 1 ? 'it' : 'them'} in your recordings, or you can fill it in on the saved session.
          </p>
          <LookInRecordings look={look} />
        </>
      )}
    </>
  )
}

const days = (n: number) => (n === 0 ? 'Same day' : plural(n, 'day'))

function gapsInShort({ gaps }: CampaignTally, sessionOf: SessionOf) {
  if (!gaps.length) return { ...NOTHING, detail: 'Needs the day of two sessions in a row' }
  const inOrder = [...gaps].sort((a, b) => a.days - b.days)
  const longest = inOrder.at(-1)!
  return { total: `Usually ${days(inOrder[Math.floor((gaps.length - 1) / 2)].days).toLowerCase()}`, detail: `Longest wait: ${days(longest.days).toLowerCase()}, before ${sessionName(sessionOf.get(longest.session)).toLowerCase()}` }
}

function Gaps({ tally: { gaps, sessions }, sessionOf }: { tally: CampaignTally; sessionOf: SessionOf }) {
  const missing = sessions.filter((s) => !s.playedOn).length
  return (
    <>
      <ul className="space-y-1 text-sm">
        {gaps.map((g) => (
          <li key={g.session} className="flex justify-between gap-3">
            <span>Before {sessionName(sessionOf.get(g.session)).toLowerCase()}</span> <strong>{days(g.days)}</strong>
          </li>
        ))}
      </ul>
      {missing > 0 && (
        <p className="text-sm text-muted-foreground">
          {plural(missing, 'session')} {missing === 1 ? "doesn't" : "don't"} say what day {missing === 1 ? 'it was' : 'they were'} played. You can fill that in on the saved session.
        </p>
      )}
    </>
  )
}

const talkers = ({ heroes, gmWords }: CampaignTally) =>
  [...heroes.map((h) => ({ name: h.name, words: h.words, dm: false })), { name: 'DM', words: gmWords, dm: true }].filter((v) => v.words > 0).sort((a, b) => b.words - a.words)

function talkInShort(tally: CampaignTally) {
  const voices = talkers(tally)
  const hero = voices.find((v) => !v.dm)
  if (!hero && nobodyNamed(tally)) return NAME_FIRST
  if (!hero) return { ...NOTHING, detail: 'No heroes heard in these transcripts' }
  const as = voices.filter((v) => !v.dm && v.words === hero.words).map((v) => v.name)
  return { total: inWords(as), detail: `${hero.words.toLocaleString()} words${as.length > 1 ? ' each' : ''}, more than any other hero` }
}

function Talk({ tally }: { tally: CampaignTally }) {
  const voices = talkers(tally)
  const all = voices.reduce((n, v) => n + v.words, 0)
  return (
    <>
      <ul className="space-y-2">
        {voices.map((v) => (
          <li key={v.name} className="text-sm">
            <span className="flex justify-between gap-3">
              {v.name}{' '}
              <span>
                <strong>{Math.round((100 * v.words) / all)}%</strong> {v.words.toLocaleString()} words
              </span>
            </span>
            <span aria-hidden className="mt-1 block h-2 rounded-sm bg-primary" style={{ width: `${(100 * v.words) / voices[0].words}%` }} />
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">Every word in the transcripts, in character or not. Voices that aren&apos;t in your Speakers list are left out.</p>
    </>
  )
}

const FIRST = 10
const KINDS = { jest: 'jests', gore: 'gory moments' } as const

function highlightsInShort({ highlights: { jests, gore } }: CampaignTally) {
  if (jests + gore === 0) return { ...NOTHING, detail: 'No jests or gore saved in the Extras of these sessions' }
  return { total: String(jests + gore), detail: `${plural(jests, 'jest')} and ${plural(gore, 'gory moment')}` }
}

function Highlights({ tally: { highlights }, sessionOf }: { tally: CampaignTally; sessionOf: SessionOf }) {
  const [kind, setKind] = useState<Highlight['kind']>(highlights.jests ? 'jest' : 'gore')
  const [all, setAll] = useState(false)
  const shown = highlights.shown.filter((h) => h.kind === kind)
  return (
    <>
      <p className="text-sm text-muted-foreground">From each session&apos;s Extras. Gory moments are where your best kill nominees are.</p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(KINDS) as Highlight['kind'][]).map((k) => (
          <Button key={k} size="sm" variant={k === kind ? 'default' : 'outline'} aria-pressed={k === kind} onClick={() => setKind(k)}>
            Show {KINDS[k]}
          </Button>
        ))}
      </div>
      <ul className="space-y-2">
        {shown.slice(0, all ? undefined : FIRST).map((h, i) => (
          <MomentCard key={i} about={h.text} moment={h} session={sessionOf.get(h.session)} />
        ))}
      </ul>
      {shown.length === 0 && <p className="text-sm">None in these sessions.</p>}
      {shown.length > FIRST && !all && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Show {shown.length < highlights[kind === 'jest' ? 'jests' : 'gore'] ? `the latest ${shown.length}` : `all ${shown.length}`}
        </Button>
      )}
    </>
  )
}

function laughsInShort({ laughs, sessions }: CampaignTally) {
  if (!laughs.known) return { ...NOTHING, detail: 'Needs Listen for laughter, in Settings' }
  const where = laughs.known < sessions.length ? `. Heard in ${laughs.known} of ${plural(sessions.length, 'session')}` : ''
  return { total: plural(laughs.total, 'time'), detail: `${laughs.byVoice[0] ? `Most often after ${voiceName(laughs.byVoice[0].voice)} spoke` : 'None left on the list'}${where}` }
}

function Laughs({ tally: { laughs, sessions }, actions }: Props) {
  if (!laughs.known) {
    return (
      <p className="text-sm">
        Switch on Listen for laughter in Settings, and Tomes marks where the whole table laughs in the recordings you turn into text from then on. Sessions
        from before that are not known.
      </p>
    )
  }
  return (
    <>
      {laughs.byVoice.length > 0 && <p className="text-sm">Laughed at right after they spoke: {inWords(laughs.byVoice.map((b) => `${voiceName(b.voice)} ${b.count}`))}.</p>}
      <p className="text-sm text-muted-foreground">
        Two or more people laughing together, heard by a small model on your own computer. It misses quiet laughs, so take it as a guess.
      </p>
      <MomentList found={laughs} sessions={sessions} actions={actions} />
    </>
  )
}

function quotesInShort(tally: CampaignTally) {
  const { byHero } = tally.quotes
  if (!byHero.length && nobodyNamed(tally)) return NAME_FIRST
  if (!byHero.length) return { ...NOTHING, detail: 'No quotes saved in the Extras of these sessions' }
  const most = byHero.filter((h) => h.count === byHero[0].count).map((h) => h.hero)
  return { total: inWords(most), detail: `${plural(byHero[0].count, 'quote')}${most.length > 1 ? ' each' : ''}` }
}

function Quotes({ tally: { quotes }, sessionOf }: { tally: CampaignTally; sessionOf: SessionOf }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">From the quotes saved in each session&apos;s Extras. An exchange counts once for every hero who speaks in it.</p>
      <ul className="space-y-1 text-sm">
        {quotes.byHero.map((h) => (
          <li key={h.hero} className="flex justify-between gap-3">
            {h.hero} <strong>{h.count}</strong>
          </li>
        ))}
      </ul>
      <ul className="space-y-2">
        {quotes.quoted.map((q, i) => <MomentCard key={i} moment={q} session={sessionOf.get(q.session)} />)}
      </ul>
    </>
  )
}

function damageInShort({ heroes }: CampaignTally) {
  const dealt = heroes.filter((h) => h.dealt).sort((a, b) => b.dealt! - a.dealt!)
  if (!dealt.length) return { ...NOTHING, detail: NEEDS_DICE }
  const net = heroes.filter((h) => h.net !== null).sort((a, b) => b.net! - a.net!)[0]
  return { total: dealt[0].dealt!.toLocaleString(), detail: `${dealt[0].name} dealt the most.${net ? ` Best net score: ${net.name}` : ''}` }
}

const orNotKnown = (n: number | null) => n?.toLocaleString() ?? 'not known'

function Damage({ tally: { heroes, dice }, sessionOf }: { tally: CampaignTally; sessionOf: SessionOf }) {
  const shown = heroes.filter((h) => h.dealt !== null || h.taken !== null).sort((a, b) => (b.dealt ?? -1) - (a.dealt ?? -1))
  if (!shown.length) return <p className="text-sm">Add the dice file from Foundry to a saved session, and it is counted here. {DICE_LATER}</p>
  const best = heroes.flatMap((h) => (h.best ? [{ ...h.best, name: h.name }] : [])).sort((a, b) => b.amount - a.amount)[0]
  const healers = heroes.filter((h) => h.healed).sort((a, b) => b.healed! - a.healed!)
  const cell = 'border-b border-border py-2 pr-2 text-right'
  return (
    <>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground">
            {['Hero', 'Dealt', 'Taken', 'Net'].map((t) => <th key={t} scope="col" className={`${cell} font-medium first:text-left`}>{t}</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((h) => (
            <tr key={h.name}>
              <th scope="row" className={`${cell} !text-left font-normal`}>{h.name}</th>
              <td className={cell}>{orNotKnown(h.dealt)}</td>
              <td className={cell}>{orNotKnown(h.taken)}</td>
              <td className={`${cell} font-semibold`}>{h.net !== null && h.net > 0 && '+'}{orNotKnown(h.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {best && <p className="text-sm">Biggest turn: <strong>{best.name}, {best.amount.toLocaleString()}</strong>, in {sessionName(sessionOf.get(best.session)).toLowerCase()}.</p>}
      {healers.length > 0 && <p className="text-sm">Healing rolled: {inWords(healers.map((h) => `${h.name} ${h.healed!.toLocaleString()}`))}.</p>}
      <p className="text-sm text-muted-foreground">
        Dealt is what the dice that counted add up to; a spell that hit several creatures counts once. Net is dealt minus taken, for the sessions
        where Foundry kept the hit points.
        {dice.toReview > 0 && ` ${plural(dice.toReview, 'turn')} still to check in the Dice tab ${dice.toReview === 1 ? 'is' : 'are'} not in these numbers.`}
        {shown.length < heroes.length && ' A hero who is missing here has no name from Foundry matched to them; the Dice tab of a session shows the names.'}
        {dice.atLeast && ' Some rolls or hit points were not recorded, so the real numbers may be higher.'}
      </p>
    </>
  )
}

const NO_FACES = "The dice from Foundry don't say which number a d20 showed"

function naturalsInShort({ heroes, dice }: CampaignTally) {
  const known = heroes.flatMap((h) => (h.naturals ? [{ name: h.name, ...h.naturals }] : []))
  if (!known.length) return { ...NOTHING, detail: dice.sessions > 0 ? NO_FACES : NEEDS_DICE }
  const twenties = known.reduce((n, h) => n + h.twenties, 0)
  const most = [...known].sort((a, b) => b.twenties - a.twenties)[0]
  const worst = [...known].sort((a, b) => b.ones - a.ones)[0]
  const said = [most.twenties > 0 && `Most 20s: ${most.name}`, worst.ones > 0 && `Most 1s: ${worst.name}`].filter(Boolean).join('. ')
  const ones = known.reduce((n, h) => n + h.ones, 0)
  return { total: String(twenties), detail: `${plural(twenties, 'natural 20')} and ${plural(ones, 'natural 1')}${said && `. ${said}`}` }
}

function Naturals({ tally: { heroes, sessions, dice } }: { tally: CampaignTally }) {
  const known = heroes.flatMap((h) => (h.naturals ? [{ name: h.name, ...h.naturals }] : [])).sort((a, b) => b.twenties - a.twenties)
  if (!known.length) return <p className="text-sm">{dice.sessions > 0 ? `${NO_FACES}.` : `Add the dice file from Foundry to a saved session, and they are counted here. ${DICE_LATER}`}</p>
  return (
    <>
      <ul className="space-y-1 text-sm">
        {known.map((h) => (
          <li key={h.name}>
            <strong>{h.name}</strong>: {plural(h.twenties, 'natural 20')} and {plural(h.ones, 'natural 1')} in {plural(h.rolled, 'roll')} of a d20
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        The d20s heroes rolled in Foundry, not only in fights. With advantage or disadvantage, the die that was kept.
        {dice.faces < sessions.length && ` Known for ${dice.faces} of ${plural(sessions.length, 'session')}.`}
        {dice.atLeast && ' Some rolls were not recorded, so the real numbers may be higher.'}
      </p>
    </>
  )
}

const PLACES: Record<DownPlace, string> = { fight: 'in a fight', outside: 'outside a fight', unclear: 'not clear where' }
const timesDown = (h: HeroTally) => h.downs.fight + h.downs.outside + h.downs.unclear

function downsInShort({ heroes, downs, sessions, list, dice, reading }: CampaignTally) {
  const most = [...heroes].sort((a, b) => timesDown(b) - timesDown(a))[0]
  const check = downs.filter((d) => d.check).length
  const all = heroes.reduce((n, h) => n + timesDown(h), 0)
  const said = [all > 0 && `${most.name} most often`, check > 0 && `${check} to check`].filter(Boolean).join('. ')
  // Nothing heard is not the same as nobody going down.
  if (all === 0 && dice.downs === 0) {
    const why = dice.sessions > 0 ? 'The dice from Foundry have no hit points or death saves of the heroes' : list.sources === 'dice' ? NEEDS_DICE : reading.read > 0 ? `None found in the ${plural(reading.read, 'session')} an AI has read` : `${NEEDS_DICE}, or an AI to read the session`
    return { ...NOTHING, detail: said || (list.sources === 'transcripts' ? 'Not heard in the transcripts' : why) }
  }
  const where = dice.downs < sessions.length ? ` in the ${plural(dice.downs, 'session')} with hit points or death saves` : ''
  return { total: String(all), detail: said || `Nobody went down${where}` }
}

function Downs({ tally, actions, sessionOf }: Props & { sessionOf: SessionOf }) {
  const heroes = tally.heroes.filter((h) => timesDown(h) > 0)
  const first = tally.downs.filter((d) => d.check)
  const answer = (d: (typeof tally.downs)[number], place: DownPlace | 'no', label: string) => (
    <Button
      size="sm"
      variant={d.byHand && d.place === place ? 'default' : 'outline'}
      onClick={() =>
        void actions.changeSession(d.session, { kind: 'down', id: d.id, place }, { said: `Saved for ${d.voice.name}.`, undo: { kind: 'down', id: d.id, place: d.byHand ? d.place : null } })
      }
    >
      {label}
    </Button>
  )
  return (
    <>
      {heroes.length > 0 && (
        <ul className="space-y-1 text-sm">
          {heroes.map((h) => (
            <li key={h.name}>
              <strong>{h.name}</strong>: {inWords((Object.keys(PLACES) as DownPlace[]).filter((p) => h.downs[p]).map((p) => `${h.downs[p]} ${PLACES[p]}`))}
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-2">
        {[...first, ...tally.downs.filter((d) => !d.check)].map((d) => (
          <MomentCard key={`${d.session}${d.id}`} moment={d} session={sessionOf.get(d.session)}>
            <span className="self-center text-foreground">
              {d.check ? `Did ${d.voice.name} go down?` : `${d.voice.name} went down, ${PLACES[d.place]}`}
              {!d.byHand && d.from === 'words' && ' Heard, not in the dice.'}
            </span>
            {answer(d, 'fight', 'In a fight')}
            {answer(d, 'outside', 'Outside one')}
            {answer(d, 'no', "Didn't happen")}
          </MomentCard>
        ))}
      </ul>
      {tally.list.sources !== 'transcripts' && !tally.sessions.some((s) => s.dice) && <p className="text-sm text-muted-foreground">With dice from Foundry, Tomes counts these by itself.</p>}
    </>
  )
}
