// One campaign's sessions, added up.

import type {
  CampaignTally, CounterTally, DownMoment, DownPlace, HappenedTally, HeroTally, Highlight, Moment, MomentsTally, Presence, Quoted, ReadingTally, SessionFacts, TallyList, TallyRange, TallySession, Voice,
  WordCounter,
} from '../contracts/campaignTally.js'
import { MAX_MOMENTS } from '../contracts/campaignTally.js'
import type { FoundMoments } from '../contracts/foundMoments.js'
import type { RollNames, SessionRollsRecord } from '../contracts/sessionRolls.js'
import type { Speaker } from '../contracts/speakers.js'
import type { HeroRow } from './csv.js'
import { heroDice, type EveningDice } from './heroDice.js'
import { heardDowns } from './heardDowns.js'
import { foundDowns, foundIn, HAPPENED_ROWS, happenedIn, leftToFind, lookedFor, wantedOf, withoutHeroes } from './happened.js'
import { heroesOnly, type HeroesOnly } from './heroesOnly.js'
import { dmLabel, speakersAtTable } from '../rolls/names.js'
import { daysBetween, inRange, type PlayedSession } from './sessions.js'
import { heroQuotes, highlightsOf } from './quotes.js'
import { tableOf, turnsLeft, turnsOf, type Table, type Turn } from './voices.js'
import { laughsIn, otherEndings, saidIn, saysPhrase, takenOff } from './words.js'

/** Fewer words than this in a whole evening may be a hello from the sofa. */
const WAS_THERE_WORDS = 30
/** A phrase in fewer sessions than this is no running joke yet. */
const RUNNING = 3
const MAX_JOKES = 8

/** Who can be heard at a campaign's table goes by these. */
type AtTheTable = Pick<TallyInput, 'sessions' | 'evenings' | 'speakers' | 'names' | 'list'>

export type TallyInput = {
  campaign: string
  /** In order (playedSessions). */
  sessions: readonly PlayedSession[]
  evenings: readonly SessionRollsRecord[]
  speakers: readonly Speaker[]
  names: RollNames
  list: TallyList
  /** By chronicle id. */
  facts: ReadonlyMap<string, SessionFacts>
  /** What an AI found, by chronicle id. */
  found: ReadonlyMap<string, FoundMoments>
  range: TallyRange
  /** Files behind it that could not be read. */
  unread: number
  outOfReach: boolean
}

/** What the user corrected about a session, over all its copies: the newest
 *  answer stands. */
export function factsOf(copies: readonly string[], facts: ReadonlyMap<string, SessionFacts>): Omit<SessionFacts, 'version' | 'savedAt'> {
  const own = copies.flatMap((id) => facts.get(id) ?? []).sort((a, b) => a.savedAt.localeCompare(b.savedAt))
  return {
    removed: own.at(-1)?.removed ?? [],
    attendance: Object.assign({}, ...own.map((f) => f.attendance)),
    downs: Object.assign({}, ...own.map((f) => f.downs)),
    ...(own.some((f) => f.leftOut) && { leftOut: true as const }),
  }
}

const diceOf = (s: PlayedSession, evenings: readonly SessionRollsRecord[]) => evenings.filter((e) => e.chronicleIds.some((id) => s.copies.includes(id)))

export function tableFor({ sessions, evenings, speakers, names, list }: AtTheTable): { table: Table; labels: string[]; heroes: string[] } {
  const labels = new Set<string>()
  for (const s of sessions) for (const t of turnsOf(s)) if (t.speaker !== null) labels.add(t.speaker)
  for (const s of sessions) for (const e of diceOf(s, evenings)) for (const label of e.speakers) labels.add(label)
  const table = tableOf([...labels], speakers, names.dm, list.heroes)
  const heroes = new Set([...labels].map((label) => table.voiceOf(label)).flatMap((v) => (v.kind === 'hero' ? [v.name] : [])))
  return { table, labels: [...labels], heroes: [...heroes] }
}

/** `told`: the turns without what the user removed. */
type Evening = { session: PlayedSession; id: string; turns: Turn[]; told: Turn[]; dice: EveningDice[]; facts: ReturnType<typeof factsOf>; found: FoundMoments | null }

const sum = (numbers: readonly number[]) => numbers.reduce((n, x) => n + x, 0)
const wordCount = (text: string) => text.match(/\S+/g)?.length ?? 0

/** The tally, and what only the spreadsheet needs beside it: every moment, by
 *  the id of its row. */
export type WholeTally = { tally: CampaignTally; names: HeroesOnly; moments: Map<string, Moment[]>; quotes: Quoted[]; highlights: Highlight[]; numbers: HeroRow[] }

export function campaignTally(input: TallyInput): WholeTally {
  const { campaign, list, facts } = input
  const on = (id: string) => !list.off.includes(id)
  const useWords = list.sources !== 'dice'
  const useDice = list.sources !== 'transcripts'

  const all = input.sessions
  const ofSession = (s: PlayedSession) => diceOf(s, input.evenings)
  const { table, heroes: known } = tableFor(input)

  const { taken, leftOut } = inRange(all, input.range)
  const about = (s: PlayedSession): TallySession => ({
    id: s.copies[0],
    sessionNumber: s.sessionNumber,
    ...(s.playedOn && { playedOn: s.playedOn }),
    minutes: s.playedMinutes ?? s.recordedMinutes ?? null,
    recorded: !s.playedMinutes && !!s.recordedMinutes,
    words: s.words,
    dice: ofSession(s).length > 0,
  })
  let unread = input.unread
  /** One file that can't be read is said, and doesn't stop the rest. */
  const readable = (read: () => EveningDice): EveningDice[] => {
    try {
      return [read()]
    } catch {
      unread += 1
      return []
    }
  }
  const gone = new Set((list.notHeroes ?? []).filter((name) => !known.includes(name)))
  const evenings = taken.map((session): Evening => ({
    session,
    id: session.copies[0],
    turns: turnsOf(session),
    told: turnsLeft(session),
    dice: useDice ? ofSession(session).flatMap((e) => readable(() => heroDice(e, input.names, table))) : [],
    facts: factsOf(session.copies, facts),
    found: useWords ? withoutHeroes(foundIn(session, input.found), gone) : null,
  }))

  // A hero's first evening may lie before the range: attendance counts from it.
  const heard = new Map(all.map((s) => [s, wordsByVoice(turnsOf(s), table)]))
  const firstOf = new Map<string, number>()
  all.forEach((s, i) => {
    const corrected = factsOf(s.copies, facts).attendance
    const there = [...heard.get(s)!.heroes.keys(), ...Object.keys(corrected).filter((h) => corrected[h] && !gone.has(h))]
    for (const hero of there) if (!firstOf.has(hero)) firstOf.set(hero, i)
  })
  for (const e of evenings) for (const d of e.dice) for (const hero of [...d.dealt.keys(), ...d.taken.keys()]) if (!firstOf.has(hero)) firstOf.set(hero, all.indexOf(e.session))

  const unlisted = useWords ? [...new Set(evenings.flatMap((e) => e.turns.flatMap((t) => (table.voiceOf(t.speaker).kind === 'unlisted' ? [t.speaker!] : []))))].sort() : []
  const only = heroesOnly(table, unlisted)

  const names = [...firstOf].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([hero]) => hero)
  const downs = on('downs') ? evenings.flatMap((e) => downsOf(e, table, names, useWords)).map(only.lines) : []

  const talk = useWords && on('talk')
  const heroes = names.map((name): HeroTally => {
    const dice = evenings.flatMap((e) => e.dice)
    const rolled = dice.filter((d) => d.dealtKnown.has(name))
    const kept = dice.filter((d) => d.takenKnown.has(name))
    const both = rolled.filter((d) => kept.includes(d))
    const dealtIn = (d: EveningDice) => d.dealt.get(name) ?? 0
    const takenIn = (d: EveningDice) => d.taken.get(name) ?? 0
    const bestTurns = evenings.flatMap((e) => e.dice.flatMap((d) => (d.best.get(name) ? [{ session: e.id, amount: d.best.get(name)! }] : [])))
    const d20s = dice.flatMap((d) => d.naturals.get(name) ?? [])
    const counted = (place: DownPlace) => downs.filter((d) => !d.check && d.voice.name === name && d.place === place).length
    const show = on('damage')
    return {
      name,
      attendance:
        useWords && on('attendance')
          ? evenings.filter((e) => all.indexOf(e.session) >= firstOf.get(name)!).map((e) => {
              const byHand = Object.hasOwn(e.facts.attendance, name)
              return { session: e.id, byHand, state: byHand ? (e.facts.attendance[name] ? 'here' : 'away') : presence(e, heard.get(e.session)!.heroes.get(name) ?? 0) }
            })
          : [],
      dealt: show && rolled.length ? sum(rolled.map(dealtIn)) : null,
      taken: show && kept.length ? sum(kept.map(takenIn)) : null,
      net: show && both.length ? sum(both.map((d) => dealtIn(d) - takenIn(d))) : null,
      best: show ? (bestTurns.sort((a, b) => b.amount - a.amount)[0] ?? null) : null,
      healed: show && rolled.length ? sum(rolled.map((d) => d.healed.get(name) ?? 0)) : null,
      naturals: on('naturals') && d20s.length ? { twenties: sum(d20s.map((d) => d.twenties)), ones: sum(d20s.map((d) => d.ones)), rolled: sum(d20s.map((d) => d.rolled)) } : null,
      words: talk ? sum(taken.map((s) => heard.get(s)!.heroes.get(name) ?? 0)) : 0,
      downs: { fight: counted('fight'), outside: counted('outside'), unclear: counted('unclear') },
    }
  }).filter((h) => h.attendance.length > 0 || h.dealt || h.taken || h.healed || h.naturals || h.words || downs.some((d) => d.voice.name === h.name))

  const sessions = taken.map(about)
  const timed = on('hours') ? sessions.flatMap(({ id, minutes }) => (minutes ? [{ session: id, minutes }] : [])) : []
  const quotes = useWords && on('quotes') ? taken.flatMap((s) => heroQuotes(s, table)).map(only.lines) : []
  const highlights = useWords && on('highlights') ? taken.flatMap((s) => highlightsOf(s, table)).map((h) => ({ ...only.lines(h), text: only.text(h.text) })) : []
  const counters = useWords ? list.counters.filter((c) => on(c.id) && !c.happens) : []
  const rows = useWords ? [...HAPPENED_ROWS, ...list.counters.flatMap((c) => (c.happens ? [c.id] : []))].filter(on) : []
  const momentsBy = (of: (e: Evening) => Moment[]) =>
    evenings.flatMap((e) => of(e).filter((m) => !takenOff(m.id, e.facts.removed))).map((m) => ({ ...only.lines({ ...m, lines: m.lines.filter((l) => l.text) }), voice: only.voice(m.voice) }))
  // One the user removed most of is not told by the lines beside it. A laugh is
  // at its last two lines, whatever was said before them: often the joke is one
  // line and the next is somebody's answer.
  const stillTold = (m: Moment) => m.lines.filter((l) => l.text).length * 2 > m.lines.length
  const moments = new Map([
    ...counters.map((c) => [c.id, momentsBy((e) => saidIn(c, e.told, table, e.id))] as const),
    ...rows.map((what) => [what, momentsBy((e) => (lookedFor(what, e.found) ? happenedIn(what, e.told, e.found!, table, e.id).filter(stillTold) : []))] as const),
    ['laughs', useWords && on('laughs') ? momentsBy((e) => laughsIn(e.told, table, e.id).filter((m) => m.lines.slice(-2).every((l) => l.text))) : []] as const,
  ])
  const fromDice = (row: string, what: HeroRow['what'], of: (d: EveningDice) => Iterable<[string, number]>) =>
    on(row) ? evenings.flatMap((e) => e.dice.flatMap((d) => [...of(d)].map(([hero, amount]): HeroRow => ({ session: e.id, hero, what, amount, from: 'Foundry' })))) : []
  const said = talk ? evenings.flatMap((e) => [...heard.get(e.session)!.heroes].map(([hero, amount]): HeroRow => ({ session: e.id, hero, what: 'Words said', amount, from: 'transcript' }))) : []
  const withDice = (has: (d: EveningDice) => boolean) => evenings.filter((e) => e.dice.some(has)).length
  return {
    names: only,
    moments,
    quotes,
    highlights,
    numbers: [
      ...said,
      ...fromDice('damage', 'Damage dealt', (d) => d.dealt),
      ...fromDice('damage', 'Damage taken', (d) => d.taken),
      ...fromDice('damage', 'Healing rolled', (d) => d.healed),
      ...fromDice('naturals', 'Natural 20s', (d) => [...d.naturals].map(([hero, n]) => [hero, n.twenties])),
      ...fromDice('naturals', 'Natural 1s', (d) => [...d.naturals].map(([hero, n]) => [hero, n.ones])),
    ],
    tally: {
      campaign,
      list,
      sessions,
      leftOut: leftOut.map(about),
      heroes,
      hours: {
        minutes: sum(timed.map((s) => s.minutes)),
        known: timed.length,
        longest: [...timed].sort((a, b) => b.minutes - a.minutes)[0] ?? null,
      },
      gaps: on('gaps') ? daysBetween(taken) : [],
      quotes: { total: quotes.length, byHero: mostQuoted(quotes), quoted: quotes.slice(-MAX_MOMENTS).reverse() },
      gmWords: talk ? sum(taken.map((s) => heard.get(s)!.gm)) : 0,
      highlights: {
        jests: highlights.filter((h) => h.kind === 'jest').length,
        gore: highlights.filter((h) => h.kind === 'gore').length,
        shown: highlights.slice(-MAX_MOMENTS).reverse(),
      },
      downs,
      counters: counters.map((c): CounterTally => ({ id: c.id, ...addedUp(moments.get(c.id)!), alsoHeard: otherEndings(c, evenings.map((e) => e.told)) })),
      laughs: { ...addedUp(moments.get('laughs')!), known: useWords ? evenings.filter((e) => e.turns.some((t) => t.laughs)).length : 0 },
      happened: rows.map((id): HappenedTally => ({ id, ...addedUp(moments.get(id)!), known: evenings.filter((e) => lookedFor(id, e.found)).length, results: resultsOf(moments.get(id)!) })),
      reading: readingOf(evenings, list, input.found, known.length > 0 ? null : heardIn(all, table)),
      jokes: useWords ? runningJokes(evenings, list).filter((j) => only.text(j.phrase) === j.phrase) : [],
      unread,
      outOfReach: input.outOfReach,
      unlisted,
      dice: { toReview: sum(evenings.flatMap((e) => e.dice.map((d) => d.toReview))), atLeast: withDice((d) => d.atLeast) > 0, sessions: withDice(() => true), faces: withDice((d) => d.naturals.size > 0), downs: withDice((d) => d.downsKnown) },
    },
  }
}

function wordsByVoice(turns: readonly Turn[], table: Table): { heroes: Map<string, number>; gm: number } {
  const words = new Map<string, number>()
  let gm = 0
  for (const t of turns) {
    const voice = table.voiceOf(t.speaker)
    if (voice.kind === 'hero') words.set(voice.name, (words.get(voice.name) ?? 0) + wordCount(t.text))
    if (voice.kind === 'gm') gm += wordCount(t.text)
  }
  return { heroes: words, gm }
}

function presence(e: Evening, words: number): Presence {
  if (words >= WAS_THERE_WORDS) return 'here'
  if (words > 0) return 'ask'
  // Without names in it, a transcript says nothing about who was there.
  return e.turns.some((t) => t.speaker !== null) ? 'away' : 'unknown'
}

const countedLine = (d: DownMoment) => d.lines.find((l) => l.counted)?.text
const sameDown = (a: DownMoment, b: DownMoment) =>
  a.voice.name === b.voice.name && a.id !== b.id && (b.lines.some((l) => l.text === countedLine(a)) || a.lines.some((l) => l.text === countedLine(b)))

function downsOf(e: Evening, table: Table, heroes: readonly string[], useWords: boolean): DownMoment[] {
  const dice = e.dice.flatMap((d) => d.downs).map((d): DownMoment => ({
    id: d.id, session: e.id, voice: { kind: 'hero', name: d.hero }, lines: [], from: 'dice', place: d.place, check: d.check, byHand: false,
  }))
  const inDice = new Set(dice.map((d) => d.voice.name))
  const heard = useWords ? heardDowns(e.turns, table, e.id, heroes, inDice) : []
  const answered = heard.filter((d) => e.facts.downs[d.id])
  // What the user said about a heard one stands, though an AI points at the line beside it.
  const found = lookedFor('down', e.found) ? foundDowns(e.turns, e.found!, table, e.id).filter((d) => !inDice.has(d.voice.name) && !answered.some((a) => sameDown(a, d))) : []
  const words = [...found, ...heard.filter((d) => answered.includes(d) ? !found.some((f) => f.id === d.id) : !found.some((f) => f.voice.name === d.voice.name))]
  return [...dice, ...words].flatMap((d) => {
    const answer = e.facts.downs[d.id]
    if (!answer) return [d]
    return answer === 'no' ? [] : [{ ...d, place: answer, check: false, byHand: true }]
  })
}

function mostQuoted(quotes: readonly Quoted[]): CampaignTally['quotes']['byHero'] {
  const counts = new Map<string, number>()
  for (const hero of quotes.flatMap((q) => q.heroes)) counts.set(hero, (counts.get(hero) ?? 0) + 1)
  return [...counts].map(([hero, count]) => ({ hero, count })).sort((a, b) => b.count - a.count || a.hero.localeCompare(b.hero))
}

const voiceKey = (v: Voice) => `${v.kind}:${v.name}`

function addedUp(moments: readonly Moment[]): MomentsTally {
  const byVoice = new Map<string, { voice: Voice; count: number }>()
  for (const { voice, who } of moments) {
    for (const v of who?.map((name): Voice => ({ kind: 'hero', name })) ?? [voice]) byVoice.set(voiceKey(v), { voice: v, count: (byVoice.get(voiceKey(v))?.count ?? 0) + 1 })
  }
  return { total: moments.length, byVoice: [...byVoice.values()].sort((a, b) => b.count - a.count), moments: moments.slice(-MAX_MOMENTS).reverse() }
}

function resultsOf(moments: readonly Moment[]): HappenedTally['results'] {
  const counts = new Map<string, number>()
  for (const { result } of moments) if (result) counts.set(result, (counts.get(result) ?? 0) + 1)
  return [...counts].map(([result, count]) => ({ result, count })).sort((a, b) => b.count - a.count)
}

/** Everyone the Speakers list doesn't know, but for the DM. */
function heardIn(sessions: readonly PlayedSession[], table: Table): string[] {
  const words = new Map<string, number>()
  for (const { speaker, text } of sessions.flatMap(turnsOf)) {
    if (table.voiceOf(speaker).kind === 'unlisted' && !dmLabel(speakersAtTable([{ speaker }], []), undefined)) words.set(speaker!, (words.get(speaker!) ?? 0) + wordCount(text))
  }
  return [...words].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

function readingOf(evenings: readonly Evening[], list: TallyList, found: ReadonlyMap<string, FoundMoments>, heard: string[] | null): ReadingTally {
  const anyHeroes = heard === null
  const wanted = wantedOf(list, anyHeroes)
  const readable = evenings.filter((e) => e.turns.length > 0)
  return {
    read: readable.filter((e) => wanted.some((w) => lookedFor(w, e.found))).length,
    toRead: readable
      .filter((e) => leftToFind(wanted, e.found).open.length > 0)
      .map((e) => ({ session: e.id, letters: e.session.transcript.length, again: !e.found && e.session.copies.some((id) => found.has(id)), leftOut: !!e.facts.leftOut })),
    declined: readable
      .filter((e) => leftToFind(wanted, e.found).declined.length > 0)
      .map((e) => ({ session: e.id, letters: e.session.transcript.length, whole: !wanted.some((w) => lookedFor(w, e.found)) })),
    noHeroes: !anyHeroes && readable.length > 0,
    heard: heard ?? [],
  }
}

/** A session's AI only hears a phrase once; code looks in how many it is said. */
function runningJokes(evenings: readonly Evening[], list: TallyList): CampaignTally['jokes'] {
  const known = new Set([...(list.notJokes ?? []), ...list.counters.flatMap((c) => [c.name, ...c.wordings])].map((p) => p.toLowerCase()))
  const phrases = new Map(evenings.flatMap((e) => e.found?.phrases ?? []).map((p) => [p.toLowerCase(), p]))
  return [...phrases]
    .filter(([key]) => !known.has(key))
    .map(([, phrase]) => ({ phrase, sessions: evenings.filter((e) => saysPhrase(e.told, phrase)).length }))
    .filter((j) => j.sessions >= RUNNING)
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, MAX_JOKES)
}
