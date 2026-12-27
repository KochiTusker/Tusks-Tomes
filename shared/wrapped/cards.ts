// The cards a campaign's tally has in it, in the order a story tells them.
// Code alone: every card goes back to lines, dice or sessions, and none says
// who is worst at anything. Which of them are shown, and in what words, is
// decided in tell.ts.

import type { CampaignTally, HeroTally, Highlight, Moment, MomentLine, TallySession } from '../contracts/campaignTally.js'
import type { HappenedRow } from '../contracts/foundMoments.js'
import type { CardBody, CardKind, CardRow, HeroCard, HeroTitle, MadeHumour, RowEvent, SaidLine, WrappedCard } from '../contracts/madeWrapped.js'
import { darkness, suits } from './humour.js'
import { isGrade } from './kinds.js'
import { hoursAndMinutes, plural, sessionName } from './say.js'
import type { WholeTally } from './tally.js'
import { isRude, neverShown, plainly, touches } from './tone.js'
import { rowsOf } from './rows.js'
import { tellsOf } from './telling.js'

/** From this many sessions on a habit can be told from an evening. */
export const MANY_SESSIONS = 20
const MAX_SPREAD = 12
const MAX_LINES = 8
const MAX_BEHIND = 6
/** On a card a line is read from across the room. */
const MAX_LINE = 240
const MAX_SAID = 140
/** What the user calls a counter, which stands in a headline. */
const MAX_COUNTER = 80

const sum = (numbers: readonly number[]) => numbers.reduce((n, x) => n + x, 0)
const most = <T>(items: readonly T[], of: (t: T) => number) => [...items].sort((a, b) => of(b) - of(a))
const clip = (text: string, to = MAX_LINE) => (text.length <= to ? text : `${text.slice(0, to).replace(/\s+\S*$/, '')}…`)

/** The lines around the one it is about, as many as a card holds. */
function shortened(lines: readonly MomentLine[]): MomentLine[] {
  const at = Math.max(0, lines.findIndex((l) => l.counted))
  const from = Math.max(0, Math.min(at - 3, lines.length - MAX_LINES))
  return lines.slice(from, from + MAX_LINES).map((l) => ({ ...l, text: clip(l.text) }))
}

/** A quote was kept for how it ends: the last thing a hero says in it. */
function withPunchline(lines: readonly MomentLine[]): MomentLine[] {
  const last = lines.map((l) => !!l.counted).lastIndexOf(true)
  return lines.map((l, i) => ({ ...l, counted: i === last }))
}

/** What was said after a laugh is the game going on. A laugh with nothing
 *  before it keeps what came next, or there is no exchange. */
function upToTheLaugh(lines: MomentLine[]): MomentLine[] {
  const at = lines.findIndex((l) => l.counted)
  return at > 0 ? lines.slice(0, at + 1) : lines
}

type Exchange = { kind: CardKind; session: string; lines: MomentLine[]; heroes: string[]; what?: string; score: number; dark: string | null }
type Draft = Omit<WrappedCard, 'id' | 'heroes' | 'behind'> & { heroes?: string[]; behind?: readonly { session: string; lines: MomentLine[] }[] }

const THE_GM = 'The GM'
/** What an AI finds about a hero, and could have wrong. */
const JUDGED: readonly CardKind[] = ['scene', 'argument', 'adopted', 'misname', 'odd_line', 'last_words']

const lineKey = (session: string, text: string) => `${session}\n${text}`
const speakers = (lines: readonly MomentLine[]) => [...new Set(lines.flatMap((l) => (l.voice.kind === 'hero' ? [l.voice.name] : [])))]

/** Everybody there, and everybody a card names, so that all can be left out. */
export const heroesOn = (cards: readonly WrappedCard[], tally: CampaignTally): string[] => [...new Set([...tally.heroes.map((h) => h.name), ...cards.flatMap(({ heroes, body }) => {
  const speaking = 'lines' in body ? body.lines.flatMap((l) => (l.voice.kind === 'hero' ? [l.voice.name] : [])) : []
  const listed = body.is === 'rows' ? [...body.rows.map((r) => r.name).filter((n) => n !== THE_GM), ...(body.events ?? []).flatMap(({ line }) => (line?.voice.kind === 'hero' ? [line.voice.name] : []))] : body.is === 'heroes' ? body.heroes.map((h) => h.hero) : []
  return [...heroes, ...speaking, ...listed]
})])]

export function wrappedCards({ tally, names, moments, quotes, highlights }: WholeTally, humour: MadeHumour): WrappedCard[] {
  // A player's name is their hero's by now, so a topic is looked for as both.
  const asTyped = tally.list.never ?? []
  const topics = [...new Set([...asTyped, ...asTyped.map(names.text)])]
  const flirts = new Set((moments.get('romance') ?? []).flatMap((m) => m.lines.map((l) => lineKey(m.session, l.text))))
  const fine = (m: { session?: string; lines: readonly MomentLine[]; text?: string; who?: readonly string[] }) => {
    // Who it is about says as much as what was said: a hero may be a child.
    const words = [m.text ?? '', ...m.lines.map((l) => l.text)].join('\n')
    const heroes = [...(m.who ?? []), ...m.lines.map((l) => l.voice.name)]
    // A topic is the start of a word, and a hero's name may begin like one.
    const isTopic = heroes.some((h) => topics.some((t) => [plainly(h), ...plainly(h).split(/[^\p{L}\p{N}]+/u)].some((part) => part && part.toLowerCase() === plainly(t).trim().toLowerCase())))
    return !isTopic && !touches(words, topics) && !neverShown([...heroes, words].join('\n'), m.lines.some((l) => flirts.has(lineKey(m.session ?? '', l.text))))
  }
  const found = (what: string) => (moments.get(what) ?? []).filter(fine)
  const name = new Map(tally.sessions.map((s) => [s.id, sessionName(s)]))
  const counted = `Counted in ${plural(tally.sessions.filter((s) => s.words !== 'none').length, 'transcript')}`
  const readIn = (what: string) => {
    const known = tally.happened.find((h) => h.id === what)?.known ?? 0
    return known < tally.sessions.length ? `From the ${plural(known, 'session')} an AI has read, checked against the transcript` : 'Found by an AI, checked against the transcript'
  }
  const dice = `From the dice in Foundry${tally.dice.sessions < tally.sessions.length ? `, in ${plural(tally.dice.sessions, 'session')}` : ''}`
  const allDice = !tally.dice.atLeast && tally.dice.toReview === 0

  const flirtsOrBleeds = new Set([...(moments.get('romance') ?? []), ...highlights.filter((h) => h.kind === 'gore')].flatMap((m) => m.lines.map((l) => lineKey(m.session, l.text))))

  // What the user calls a counter may be a player's name too.
  const counters = tally.list.counters.map((c) => ({ ...c, name: clip(names.text(c.name), MAX_COUNTER) })).filter((c) => !touches(c.name, topics) && !neverShown(c.name))
  const said = counters
    .filter((c) => c.id !== 'swearing' && !c.happens)
    .map((c) => ({ c, all: found(c.id) }))
    .filter(({ all }) => all.length > 1)
  const pick = exchangesToPick()
  const drafts: (Draft | null)[] = [
    opening(tally),
    guess(),
    exchange(pick.next('scene', 'laugh', 'jest'), 3),
    ...jokes(),
    ...own(),
    ...judged('crime', 'crime', 7, { ask: 'An AI found these. Are they fair?' }),
    lastWords(),
    exchange(pick.next('scene', 'jest', 'quote'), 9),
    ...judged('romance', 'romance', 10, { ask: 'An AI found these. Are they fair?' }),
    exchange(pick.next('argument'), 12),
    kills(),
    exchange(pick.next('adopted'), 14),
    exchange(pick.next('scene', 'laugh', 'jest', 'quote'), 13),
    swearing(),
    exchange(pick.next('misname'), 19),
    byHero('damage', (h) => h.dealt ?? 0, 11, dice, !allDice),
    exchange(pick.next('odd_line'), 20),
    ...Array.from({ length: MAX_SPREAD }, (_, i) => exchange(i % 2 ? pick.next('quote', 'jest', 'scene', 'laugh') : pick.forOtherTones('quote', 'jest', 'scene', 'laugh'), 18 + (i >> 1) * 3)),
    byHero('naturals', (h) => h.naturals?.twenties ?? 0, 21, dice, !allDice),
    quoted(),
    then(),
    attendance(),
    heroCards(),
    behindTheScreen(tally),
    promises(),
  ]
  return drafts.flatMap((d, i): WrappedCard[] => {
    if (!d || touches([d.what ?? '', tellsOf(d.kind)].join('\n'), topics)) return []
    const { heroes = [], behind = [], ...card } = d
    const itself = d.body.is === 'exchange' || d.body.is === 'said'
    const holds = (lines: ReadonlySet<string>) => itself && behind.some((b) => b.lines.some((l) => lines.has(lineKey(b.session, l.text))))
    return [{
      ...card, id: `${d.kind}-${i}`, heroes,
      ...(JUDGED.includes(d.kind) && heroes.length > 0 && { ask: 'An AI found this. Is it fair?' }),
      ...(holds(flirtsOrBleeds) && { notFamily: true as const }),
      ...(holds(flirts) && { flirts: true as const }),
      behind: behind.slice(-MAX_BEHIND).reverse().map((b) => ({ session: name.get(b.session) ?? '', lines: shortened(b.lines) })),
    }]
  })

  /** Whole exchanges, the best first: it is their kind of humour, the table
   *  laughed, Extras kept it too, and it is long enough to be one. No line is told twice, and the sessions
   *  and the kinds take turns. */
  function exchangesToPick() {
    const laughs = found('laughs')
    const loud = new Set(laughs.flatMap((m) => m.lines.filter((l) => l.counted).map((l) => lineKey(m.session, l.text))))
    const kept = new Set([...quotes, ...highlights].flatMap((q) => q.lines.map((l) => lineKey(q.session, l.text))))
    const of = (kind: CardKind, items: readonly { session: string; lines: MomentLine[]; who?: string[]; text?: string }[]): Exchange[] =>
      items.filter(fine).map(({ session, lines, who, text }) => {
        const has = (keys: Set<string>) => lines.some((l) => keys.has(lineKey(session, l.text)))
        const saved = kind === 'quote' || kind === 'jest'
        const words = [text ?? '', ...lines.map((l) => l.text)].join('\n')
        return {
          kind, session, lines, what: text, heroes: who ?? [], dark: humour.level === 'dark' ? darkness(words) : null,
          score: 2 * suits(words, humour) - (humour.level === 'family' && has(flirtsOrBleeds) ? 10 : 0) + (has(loud) ? 3 : 0) + (saved || has(kept) ? 2 : 0) + (lines.length > 2 && lines.length <= MAX_LINES ? 1 : 0),
        }
      })
    const happened = (kind: HappenedRow) => of(kind as CardKind, found(kind))
    const pool = [
      ...(['scene', 'argument', 'adopted', 'misname', 'odd_line'] as const).flatMap(happened),
      ...of('laugh', laughs.map((m) => ({ ...m, lines: upToTheLaugh(m.lines) }))),
      ...of('jest', highlights.filter((h) => h.kind === 'jest')),
      ...of('quote', quotes),
    ]
    const told = new Set<string>()
    const turns = new Map<string, number>()
    const seen = (what: string) => turns.get(what) ?? 0
    const worth = (e: Exchange) => e.score - 2 * seen(e.session) - seen(e.kind) - (e.dark ? 3 * seen(e.dark) : 0)
    const forFamily = (e: Exchange) => ![e.what ?? '', ...e.lines.map((l) => l.text)].some(isRude) && !e.lines.some((l) => flirtsOrBleeds.has(lineKey(e.session, l.text)))
    const starts = humour.level === 'family'
    const next = (kinds: readonly CardKind[], may: (e: Exchange) => boolean): Exchange | null => {
      const left = pool.filter((e) => kinds.includes(e.kind) && may(e) && !e.lines.some((l) => told.has(lineKey(e.session, l.text))))
      const best = left.reduce<Exchange | null>((a, b) => (a && worth(a) > worth(b) ? a : b), null)
      if (!best) return null
      pool.splice(pool.indexOf(best), 1)
      for (const l of best.lines) told.add(lineKey(best.session, l.text))
      for (const what of [best.session, best.kind, best.dark ?? '']) turns.set(what, seen(what) + 1)
      return best
    }
    return {
      next: (...kinds: CardKind[]) => next(kinds, () => true),
      /** So that a story is left when the user picks a tone at the other end:
       *  what the family may see, or what they may not. */
      forOtherTones: (...kinds: CardKind[]) => next(kinds, (e) => forFamily(e) !== starts) ?? next(kinds, () => true),
    }
  }

  function exchange(e: Exchange | null, rank: number): Draft | null {
    if (!e) return null
    const lines = shortened(e.kind === 'quote' ? withPunchline(e.lines) : e.lines)
    return {
      kind: e.kind, rank, what: e.what && clip(e.what, MAX_SAID), heroes: e.heroes, body: { is: 'exchange', lines },
      source: `${name.get(e.session)}${e.kind === 'quote' || e.kind === 'jest' ? ', kept with its quotes' : ''}`,
      behind: e.lines.length ? [e] : [],
    }
  }

  function inOrder(of: readonly { session: string }[]): { name: string; count: number }[] {
    return tally.sessions.map((s) => ({ name: name.get(s.id)!, count: of.filter((m) => m.session === s.id).length }))
  }

  function jokes(): Draft[] {
    return most(said, ({ all }) => new Set(all.map((m) => m.session)).size * 1000 + all.length).slice(0, 3).map(({ c, all }, i) => ({
      kind: 'joke', rank: i ? 22 + i : 4, what: c.name, heroes: c.hero ? [c.hero] : [], source: counted, behind: all,
      body: { is: 'pegs', sessions: inOrder(all) },
    }))
  }

  function guess(): Draft | null {
    const choices = most(said.filter(({ c }) => !c.hero).map(({ c, all }) => ({ what: c.name, sessions: new Set(all.map((m) => m.session)).size })), (c) => c.sessions).slice(0, 3)
    if (tally.sessions.length < MANY_SESSIONS || choices.length < 3 || choices[0].sessions === choices[1].sessions) return null
    return { kind: 'guess', rank: 8.5, source: counted, body: { is: 'guess', choices, sessions: tally.sessions.length } }
  }

  /** By who did it. One thing that two heroes did is in both their rows. */
  function byWho(all: readonly Moment[], worked = false): CardBody & { is: 'rows' } {
    const events = all.map((m): RowEvent => {
      const line = m.lines.find((l) => l.counted)
      return {
        who: m.who ?? [], worked: m.result === 'worked', ...(isGrade(m.result) && { grade: m.result }), ...(line && { line: { ...line, text: clip(line.text, MAX_SAID) } }),
        ...(m.lines.some((l) => flirtsOrBleeds.has(lineKey(m.session, l.text))) && { notFamily: true as const }),
      }
    })
    return { is: 'rows', rows: rowsOf(events, worked), events }
  }

  function judged(kind: 'own' | 'crime' | 'romance', id: string, rank: number, more: Pick<Draft, 'what' | 'ask'>): Draft[] {
    const all = found(id)
    const body = byWho(all, kind === 'romance')
    return body.rows.length ? [{ kind, rank, source: readIn(id), behind: all, body, ...more }] : []
  }

  function own(): Draft[] {
    return counters.filter((c) => c.happens).flatMap((c, i) => judged('own', c.id, 7 + i / 10, { what: c.name, ask: 'An AI counted this. Did it get it right?' }))
  }

  /** The line, and what was said after it. */
  function lastWords(): Draft | null {
    const all = found('last_words').flatMap((m) => {
      const at = m.lines.findIndex((l) => l.counted)
      const after = m.lines.slice(at + 1)
      return at >= 0 && after.length ? [{ m, line: m.lines[at], then: after.at(-1)!, apart: after.length }] : []
    })
    const best = all.find(({ line }) => line.text.length <= MAX_SAID) ?? all[0]
    if (!best) return null
    const { m, line, then, apart } = best
    const session = name.get(m.session)!
    return {
      kind: 'last_words', rank: 6, heroes: m.who, source: readIn('last_words'), behind: [m],
      body: { is: 'said', lines: [
        { when: session, voice: line.voice, text: clip(line.text, MAX_SAID) },
        { when: apart === 1 ? 'The very next line' : `${plural(apart, 'line')} later`, voice: then.voice, text: clip(then.text, MAX_SAID) },
      ] },
    }
  }

  /** From the gory moments Extras kept, else each hero's biggest turn. */
  function kills(): Draft | null {
    const gory = highlights.filter((h) => h.kind === 'gore' && fine(h))
    const turns = most(tally.heroes.filter((h) => h.best), (h) => h.best!.amount)
    const [kind, nominees, source, behind]: ['kill' | 'best_turn', { name: string; what: string }[], string, Highlight[]] = gory.length > 1
      ? ['kill', spread(gory, 3).map((h) => ({ name: clip(h.text, MAX_SAID), what: name.get(h.session)! })), 'From the gory moments kept with your sessions', gory.filter((h) => h.lines.length)]
      : ['best_turn', turns.slice(0, 3).map((h) => ({ name: h.name, what: `${plural(h.best!.amount, 'damage', 'damage')} in one turn, ${lower(name.get(h.best!.session)!)}` })), dice, []]
    return nominees.length > 1 ? { kind, rank: 5, source, behind, body: { is: 'vote', nominees } } : null
  }

  function swearing(): Draft | null {
    const all = found('swearing')
    const voices = [...new Set(all.flatMap((m) => (m.voice.kind === 'hero' ? [m.voice.name] : m.voice.kind === 'gm' ? [THE_GM] : [])))]
    const rows = most(voices.map((n) => ({ name: n, count: all.filter((m) => (m.voice.kind === 'gm' ? THE_GM : m.voice.kind === 'hero' ? m.voice.name : '') === n).length })), (r) => r.count)
    return rows.length ? { kind: 'swearing', rank: 8, source: `${counted}, by who said it`, behind: all, body: { is: 'rows', rows }, atLeast: true } : null
  }

  function byHero(kind: 'damage' | 'naturals', of: (h: HeroTally) => number, rank: number, source: string, atLeast: boolean): Draft | null {
    const rows = most(tally.heroes.map((h) => ({ name: h.name, count: of(h) })).filter((r) => r.count > 0), (r) => r.count)
    return rows.length > 1 ? { kind, rank, source, body: { is: 'rows', rows }, ...(atLeast && { atLeast }) } : null
  }

  function quoted(): Draft | null {
    const rows = tally.quotes.byHero.map(({ hero, count }) => ({ name: hero, count }))
    return rows.length > 1 ? { kind: 'quoted', rank: 17, source: 'Who is in the quotes kept with your sessions. One quote can have several people in it', body: { is: 'rows', rows } } : null
  }

  /** What a hero said, on its own: short enough to stand alone, and for anyone. */
  function linesBy(hero: string): { session: string; text: string }[] {
    return quotes.filter(fine).flatMap((q) => {
      const own = q.lines.filter((l) => l.voice.kind === 'hero' && l.voice.name === hero && !l.how && l.text.length <= MAX_SAID && !flirtsOrBleeds.has(lineKey(q.session, l.text)))
      return own.length ? [{ session: q.session, text: most(own, (l) => l.text.length)[0].text }] : []
    })
  }

  function then(): Draft | null {
    const third = tally.sessions.length / 3
    const at = new Map(tally.sessions.map((s, i) => [s.id, i]))
    if (tally.sessions.length < MANY_SESSIONS) return null
    for (const { hero } of tally.quotes.byHero) {
      const all = linesBy(hero)
      const [first, last] = [all[0], all.at(-1)]
      if (!first || !last || at.get(first.session)! >= third || at.get(last.session)! < 2 * third) continue
      const line = (l: typeof first): SaidLine => ({ when: name.get(l.session)!, voice: { kind: 'hero', name: hero }, text: l.text })
      return { kind: 'then', rank: 16, heroes: [hero], source: 'From the quotes kept with your sessions', body: { is: 'said', lines: [line(first), line(last)] } }
    }
    return null
  }

  function presence(h: HeroTally): CardRow {
    const known = h.attendance.filter((a) => a.state === 'here' || a.state === 'away')
    return { name: h.name, count: known.filter((a) => a.state === 'here').length, of: known.length }
  }

  function attendance(): Draft | null {
    const rows = most(tally.heroes.map(presence).filter((r) => r.count > 0), (r) => r.count)
    return tally.sessions.length > 1 && rows.length > 1 ? { kind: 'attendance', rank: 17.5, source: 'By who spoke in each transcript, since their first session', body: { is: 'rows', rows } } : null
  }

  /** Everybody gets a title for what they did more of than anyone else. */
  function heroCards(): Draft | null {
    const joke = (h: HeroTally) => most(said.map(({ c, all }) => ({ what: c.name, count: all.filter((m) => m.voice.kind === 'hero' && m.voice.name === h.name).length })), (j) => j.count)[0]
    const quotesOf = (h: HeroTally) => tally.quotes.byHero.find((q) => q.hero === h.name)?.count ?? 0
    const titles: [HeroTitle, (h: HeroTally) => number][] = [
      ['hitter', (h) => h.dealt ?? 0],
      ['medic', (h) => h.healed ?? 0],
      ['lucky', (h) => h.naturals?.twenties ?? 0],
      ['quotable', quotesOf],
      ['joke', (h) => joke(h)?.count ?? 0],
      ['there', (h) => presence(h).count],
    ]
    const title = new Map<string, HeroTitle>()
    for (const [called, of] of titles) {
      const [first, second] = most(tally.heroes, of)
      if (first && of(first) > 0 && of(first) > (second ? of(second) : 0) && !title.has(first.name)) title.set(first.name, called)
    }
    const heroes = tally.heroes.flatMap((h): HeroCard[] => {
      const { count, of } = presence(h)
      const j = joke(h)
      const facts = [
        h.dealt && `Dealt ${allDice ? '' : 'at least '}${plural(h.dealt, 'damage', 'damage')}${h.best ? `, ${h.best.amount} of it in one turn` : ''}`,
        h.healed && `Healing dice that came to ${h.healed.toLocaleString('en-GB')}`,
        h.naturals?.twenties && `Rolled ${allDice ? '' : 'at least '}${plural(h.naturals.twenties, 'natural 20')}`,
        quotesOf(h) && `In ${quotesOf(h)} of the ${plural(tally.quotes.total, 'quote')} kept`,
        j?.count && `Said “${j.what}” ${plural(j.count, 'time')}`,
        count && of! > 1 && `Turned up to ${count} of ${of} sessions`,
      ].filter((f): f is string => !!f).slice(0, 3)
      return facts.length ? [{ hero: h.name, title: title.get(h.name) ?? 'horse', facts, quote: most(linesBy(h.name), (l) => l.text.length)[0]?.text ?? null }] : []
    }).filter((h) => fine({ lines: [], text: [h.hero, h.quote ?? '', ...h.facts].join('\n') }))
    return heroes.length ? { kind: 'heroes', rank: 2, source: `Counted from ${tally.heroes.some((h) => h.dealt || h.healed || h.naturals) ? 'the dice and ' : ''}the transcripts`, body: { is: 'heroes', heroes } } : null
  }

  function promises(): Draft | null {
    const all = found('promise')
    const lines = all.slice(-4).reverse().flatMap((m): SaidLine[] => {
      const line = m.lines.find((l) => l.counted)
      return line ? [{ when: name.get(m.session)!, voice: line.voice, text: clip(line.text, MAX_SAID) }] : []
    })
    return lines.length ? { kind: 'gm_promises', gm: true, rank: 0, source: readIn('promise'), behind: all, body: { is: 'said', lines, total: all.length } } : null
  }
}

const lower = (session: string) => session.replace(/^(Session|A) /, (w) => w.toLowerCase())

/** Of so many, some that lie evenly apart, the last one among them. */
const spread = <T>(items: readonly T[], count: number): T[] =>
  items.length <= count ? [...items] : Array.from({ length: count }, (_, i) => items[Math.round(((i + 1) * items.length) / count) - 1])

/** Only numbers that say something about the people: how much was said does not. */
function opening({ sessions, hours, heroes, dice }: CampaignTally): Draft {
  const atLeast = dice.atLeast || dice.toReview > 0 ? ', at least' : ''
  const of = (count: number, one: string, many: string) => ({ label: count === 1 ? one : many, count })
  const numbers: CardBody & { is: 'numbers' } = {
    is: 'numbers',
    numbers: [
      of(sessions.length, 'session', 'sessions'),
      of(Math.round(hours.minutes / 60), 'hour played', 'hours played'),
      { label: `damage dealt${atLeast}`, count: sum(heroes.map((h) => h.dealt ?? 0)) },
      of(sum(heroes.map((h) => h.naturals?.twenties ?? 0)), `natural 20${atLeast}`, `natural 20s${atLeast}`),
    ].filter((n) => n.count > 0),
  }
  const partly = [hours.known > 0 && hours.known < sessions.length && `hours of ${hours.known}`, dice.sessions > 0 && dice.sessions < sessions.length && `dice of ${dice.sessions}`].filter(Boolean)
  return { kind: 'open', rank: 1, source: partly.length ? `Added up from your sessions: ${partly.join(', ')} of the ${sessions.length}` : 'Added up from your saved sessions', body: numbers }
}

function behindTheScreen({ hours, sessions }: CampaignTally): Draft | null {
  if (!hours.longest) return null
  const longest = sessions.find((s) => s.id === hours.longest!.session)
  return {
    kind: 'gm_year', gm: true, rank: 0, what: hoursAndMinutes(hours.longest.minutes),
    source: `From how long ${hours.known === 1 ? 'the session' : `${hours.known} sessions`} ran${longest && hours.known > 1 ? `. The longest was ${lower(sessionName(longest))}` : ''}`,
    body: { is: 'numbers', numbers: [{ label: hours.known === 1 ? 'evening' : 'evenings', count: hours.known }, { label: Math.round(hours.minutes / 60) === 1 ? 'hour' : 'hours', count: Math.round(hours.minutes / 60) }] },
  }
}

/** "Sessions 1 to 12", as far as their numbers say so. */
export function coverOf(sessions: readonly TallySession[]): string {
  const [first, last] = [sessions[0], sessions.at(-1)]
  if (!first || !last) return ''
  if (first === last) return sessionName(first)
  const unbroken = sessions.every((s, i) => s.sessionNumber === first.sessionNumber + i)
  return unbroken && first.sessionNumber > 0 ? `Sessions ${first.sessionNumber} to ${last.sessionNumber}` : plural(sessions.length, 'session')
}
