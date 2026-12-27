// A made Wrapped as it is told: which cards, with what on them, in which words.
//
// The words are templates, Tomes' own, the user's or an AI's, and every name,
// number and quoted line in them is a {placeholder} filled in here from what
// the card shows. So nobody's wording can change a fact, and leaving a hero
// out or changing the tone needs nothing worked out again.

import type { MomentLine } from '../contracts/campaignTally.js'
import type { CrimeGrade } from '../contracts/foundMoments.js'
import type { HumourLevel } from '../contracts/humourTaste.js'
import type { CardBody, CardKind, CardRow, CardWords, HeroCard, HeroTitle, MadeWrapped, RowEvent, SaidLine, WrappedCard } from '../contracts/madeWrapped.js'
import { ALSO_WORDS } from '../speakers/label.js'
import { rankIn } from './humour.js'
import { FAMILY_GRADES, GRADE_NAMES } from './kinds.js'
import { rowsOf } from './rows.js'
import { inWords, plural } from './say.js'
import { MANY_SESSIONS } from './cards.js'
import { tellingOf, titleOf, type OwnTelling } from './telling.js'
import { escaped, inTone, isRude, neverShown, plainly, touches } from './tone.js'

/** How many cards tell this many sessions without running long. */
export const cardsFor = (sessions: number) => (sessions === 1 ? 6 : sessions < MANY_SESSIONS ? 9 : 15)

type Filler = Partial<Record<'line' | 'who' | 'what' | 'count' | 'top' | 'topCount' | 'record' | 'recordIn' | 'sessions' | 'worked', string>>
const COUNTED: Partial<Record<CardKind, [one: string, many: string]>> = {
  joke: ['time', 'times'], own: ['time', 'times'], crime: ['crime', 'crimes'], romance: ['try', 'tries'], swearing: ['swear', 'swears'], damage: ['damage', 'damage'], naturals: ['natural 20', 'natural 20s'],
  quoted: ['quote', 'quotes'], gm_promises: ['promise', 'promises'], gm_year: ['evening', 'evenings'],
}
/** Not in Family-friendly, whatever is in it. */
const NOT_FAMILY: readonly CardKind[] = ['swearing', 'romance', 'kill']

/** Why a card can't be shown, whatever the user ticked. */
export type Kept = 'names' | 'tone' | 'never'
export type Told = {
  card: WrappedCard
  body: CardBody
  /** What a hero is called on it. */
  titled: (hero: HeroCard) => string
  /** What a crime this bad is called on it. Null: nobody is to joke about that. */
  graded: (grade: CrimeGrade) => string | null
  kicker: string
  headline: string
  under: string
  /** Tomes' words for it, whoever's are shown. */
  own: CardWords
  /** Whose words those are. */
  by: 'tomes' | 'ai' | 'you'
  kept: Kept | null
  shown: boolean
  /** It would be shown, and waits for the user's yes. */
  asks: boolean
  filler: Filler
  /** What the user can keep or drop on its own. */
  pieces: Piece[]
}
/** `last`: without it there is no card, so it stays. */
export type Piece = { at: number; who: string; text: string; on: boolean; last: boolean }

const NO_NAME = /^(?:the|of|and|a|an|de|del|della|der|den|di|du|da|la|le|el|al|van|von|sir|lady|lord|dame|mr|mrs|dr)$/i

/** What a hero may be called by: the parts that are a name in any spelling, and
 *  those that are short, or a word as well, and so need a capital. */
function calledBy(hero: string): { any: string[]; capital: string[] } {
  const word = (part: string) => part.length < 4 || ALSO_WORDS.has(part.toLowerCase()) || !/^\p{Lu}/u.test(part) || hero.includes(`the ${part}`)
  const parts = [...new Set([hero, ...hero.split(/[\s"“”()-]+/)])].filter((p) => p.length > 1 && (p === hero || !NO_NAME.test(p)))
  const words = parts.filter(word).flatMap((p) => [p[0].toUpperCase() + p.slice(1), p.toUpperCase(), ...(p === hero && /\s/.test(p) ? [p] : [])])
  return { any: parts.filter((p) => !word(p)), capital: [...new Set(words)] }
}

/** Whether any of these heroes is named in it, by any part of their name. A
 *  part that is short, or a word as well, is only a name with a capital.
 *  `others`: heroes who may be named, also where they share a part. */
export function namesAny(text: string, out: readonly string[], others: readonly string[] = []): boolean {
  if (!out.length) return false
  const whole = (names: readonly string[], flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, flags)
  const leftOut = out.map((h) => plainly(h).trim())
  // Longest first, and never one that is part of a name that is left out.
  const allowed = others.map((h) => plainly(h).trim()).filter((h) => h && !leftOut.some((o) => o.includes(h))).sort((a, b) => b.length - a.length)
  const said = allowed.length ? plainly(text).replace(whole(allowed, 'giu'), ' ') : plainly(text)
  return leftOut.map(calledBy).some(({ any, capital }) => (any.length > 0 && whole(any, 'iu').test(said)) || (capital.length > 0 && whole(capital, 'u').test(said)))
}

/** The answer comes first, and without it there is nothing to guess. */
function guessing(body: CardBody & { is: 'guess' }, may: (what: string) => boolean): (CardBody & { is: 'guess' }) | null {
  const choices = body.choices.filter((c) => may(c.what))
  return choices.length > 1 && choices[0] === body.choices[0] ? { ...body, choices } : null
}

/** Without the heroes left out: a list loses their row, the rest goes whole. */
function without(body: CardBody, out: readonly string[], others: readonly string[]): CardBody | null {
  if (!out.length) return body
  const clean = (...texts: string[]) => !namesAny(texts.join('\n'), out, others)
  const stays = (hero: string) => !out.includes(hero)
  switch (body.is) {
    case 'numbers':
    case 'pegs':
      return body
    case 'rows': {
      const rows = body.rows.filter((r) => stays(r.name))
      // What somebody else did too still happened.
      const events = body.events?.map(({ line, ...e }) => ({ ...e, who: e.who.filter(stays), ...(line && stays(line.voice.name) && clean(line.text) && { line }) })).filter((e, i) => e.who.length || !body.events![i].who.length)
      return rows.length ? { ...body, rows, ...(events && { events }) } : null
    }
    case 'exchange':
    case 'said':
      return body.lines.every((l) => stays(l.voice.name) && clean(l.text)) ? body : null
    case 'guess': {
      return guessing(body, (what) => clean(what))
    }
    case 'vote': {
      const nominees = body.nominees.filter((n) => clean(n.name, n.what))
      return nominees.length > 1 ? { ...body, nominees } : null
    }
    case 'heroes': {
      const heroes = body.heroes.filter((h) => stays(h.hero)).map((h) => ({ ...h, facts: h.facts.filter((f) => clean(f)), quote: h.quote && clean(h.quote) ? h.quote : null }))
      return heroes.length ? { ...body, heroes } : null
    }
  }
}

/** With every text in it as the tone has it. Null: it isn't fit for the tone. */
function toned(body: CardBody, tone: HumourLevel): CardBody | null {
  const family = tone === 'family'
  const as = (text: string) => inTone(text, tone)
  const fit = (texts: readonly string[]) => !family || !texts.some(isRude)
  switch (body.is) {
    case 'numbers':
    case 'pegs':
      return body
    case 'rows':
      return { ...body, ...(body.events && { events: body.events.map(({ line, ...e }) => ({ ...e, ...(line && fit([line.text]) && !(family && (e.notFamily || e.grade === 'hanging' || e.grade === 'war')) && { line: { ...line, text: as(line.text) } }) })) }) }
    case 'exchange':
      return fit(body.lines.map((l) => l.text)) ? { ...body, lines: body.lines.map((l) => ({ ...l, text: as(l.text) })) } : null
    case 'said':
      return fit(body.lines.map((l) => l.text)) ? { ...body, lines: body.lines.map((l): SaidLine => ({ ...l, text: as(l.text) })) } : null
    case 'guess': {
      const left = guessing(body, (what) => fit([what]))
      return left && { ...left, choices: left.choices.map((c) => ({ ...c, what: as(c.what) })) }
    }
    case 'vote':
      return { ...body, nominees: body.nominees.map((n) => ({ ...n, name: as(n.name) })) }
    case 'heroes':
      return {
        ...body,
        heroes: body.heroes.map((h) => ({ ...h, facts: h.facts.filter((f) => fit([f])).map(as), quote: h.quote !== null && fit([h.quote]) ? as(h.quote) : null })).filter((h) => h.facts.length),
      }
  }
}

const quoted = (text: string) => `“${text.replace(/^["“”]+|["“”]+$/g, '')}”`
const MAX_LINE = 120
const short = (text: string) => (text.length <= MAX_LINE ? text : `${text.slice(0, MAX_LINE).replace(/\s+\S*$/, '')}…`)
const speaker = ({ kind, name }: SaidLine['voice']) => (kind === 'gm' ? 'The GM' : kind === 'hero' ? name : '')

const leadersOf = (rows: readonly CardRow[]) => rows.filter((r) => r.count === rows[0]?.count).map((r) => r.name)
/** Everybody who shares first place, unless that is everybody. */
function top(rows: readonly CardRow[]): string | undefined {
  const first = rows.filter((r) => r.count === rows[0]?.count)
  return first.length < rows.length ? inWords(first.map((r) => r.name)) : undefined
}

/** What the placeholders stand for on this card. */
function fillerOf({ kind, what, atLeast }: WrappedCard, whole: CardBody, body: CardBody, covers: string, tone: HumourLevel): Filler {
  const count = (n: number, whose = '') => `${plural(n, ...(COUNTED[kind] ?? ['time', 'times']))}${whose}${atLeast ? ', at least' : ''}`
  const filler: Filler = {}
  if (kind === 'open') filler.what = covers
  else if (what !== undefined) filler.what = kind === 'joke' ? quoted(inTone(what, tone)) : inTone(what, tone).replace(/(?<!\.)\.$/, '')
  if (body.is === 'rows') {
    const total = body.events?.length ?? body.rows.reduce((n, r) => n + r.count, 0)
    const worked = body.events?.filter((e) => e.worked).length
    const all = whole.is === 'rows' ? whole.rows : body.rows
    // Without somebody it is no longer the table's, nor is the next one first.
    const missing = !body.events && all.length > body.rows.length && body.rows.length > 1
    if (kind !== 'attendance') filler.count = count(total, missing ? ' between them' : '')
    filler.top = body.rows.length > 1 && leadersOf(all).every((n) => body.rows.some((r) => r.name === n)) ? top(body.rows) : undefined
    if (kind === 'quoted' && filler.top) filler.topCount = `${count(body.rows[0].count)}${body.rows[1].count === body.rows[0].count ? ' each' : ''}`
    if (kind === 'romance') filler.worked = worked ? `${worked} worked` : 'None worked, as far as anyone heard'
  }
  if (body.is === 'exchange') {
    // What was narrated is nobody's words to quote.
    const said = body.lines.filter((l) => l.how !== 'narrated')
    const line = said.find((l) => l.counted) ?? said[0]
    if (line) Object.assign(filler, { line: quoted(short(line.text)), who: speaker(line.voice) || undefined })
  }
  if (body.is === 'pegs') {
    const said = body.sessions.filter((s) => s.count > 0)
    const record = said.reduce((a, b) => (b.count > a.count ? b : a))
    filler.count = count(said.reduce((n, s) => n + s.count, 0))
    if (said.length > 1) filler.sessions = `${said.length} sessions out of ${body.sessions.length}`
    if (said.length > 1 && said.filter((s) => s.count === record.count).length === 1) {
      Object.assign(filler, { record: count(record.count), recordIn: record.name.replace(/^(Session|A) /, (w) => w.toLowerCase()) })
    }
  }
  if (body.is === 'said' && kind === 'gm_promises') filler.count = count(body.total ?? body.lines.length)
  if (body.is === 'said' && kind === 'then') filler.who = body.lines[0].voice.name
  if (body.is === 'heroes' && body.heroes.length === 1) filler.who = body.heroes[0].hero
  if (body.is === 'numbers' && kind === 'gm_year') filler.count = count(body.numbers[0].count)
  return Object.fromEntries(Object.entries(filler).filter(([, v]) => v !== undefined))
}

const PLACE = /\{(\w+)\}/g
/** Null when something it needs isn't known on this card. */
export function filled(template: string, filler: Filler): string | null {
  let known = true
  const text = template.replace(PLACE, (_, key: keyof Filler) => {
    known &&= filler[key] !== undefined
    return filler[key] ?? ''
  })
  return known ? text : null
}

/** What the user typed, with the facts in it back as placeholders, so that they
 *  follow when somebody is left out. */
export function asTemplate(typed: string, filler: Filler): string {
  const bare = typed.replace(/[{}]/g, '')
  const facts = Object.entries(filler).filter(([, fact]) => fact).sort(([, a], [, b]) => b.length - a.length)
  if (!facts.length) return bare
  const any = new RegExp(`(?<![\\p{L}\\p{N}])(?:${facts.map(([, fact]) => escaped(fact)).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
  return bare.replace(any, (found) => `{${facts.find(([, fact]) => fact === found)![0]}}`)
}

/** Tomes' own words, without the sentences that need what this card lacks. */
function ownWords({ headline, under }: OwnTelling, filler: Filler, otherwise: string): CardWords {
  const known = (text: string) => filled(text, filler) !== null
  return {
    headline: known(headline) ? headline : filler.what ? '{what}' : otherwise,
    under: under.split(/(?<=\.) /).filter(known).join(' '),
  }
}

/** With only what the user kept, and what there is to choose from: nothing of a
 *  hero who is left out. */
function chosen(body: CardBody, dropped: readonly number[], tone: HumourLevel, others: readonly string[], named: (text: string) => boolean): { body: CardBody; pieces: Piece[] } {
  const on = (at: number) => !dropped.includes(at)
  const choice = (all: Omit<Piece, 'on' | 'last'>[], least: number): Piece[] => {
    const few = all.filter((p) => on(p.at)).length <= least
    return all.length > least ? all.map((p) => ({ ...p, text: inTone(p.text, tone), on: on(p.at), last: on(p.at) && few })) : []
  }
  switch (body.is) {
    case 'exchange':
      return { body: { ...body, lines: body.lines.filter((_, at) => on(at)) }, pieces: choice(body.lines.map((l, at) => ({ at, who: speaker(l.voice), text: l.text })), 1) }
    case 'rows': {
      if (!body.events) return { body, pieces: [] }
      const events = body.events.filter((_, at) => on(at))
      const rows = events.length < body.events.length ? rowsOf(events, body.rows.some((r) => r.of !== undefined)) : body.rows
      return {
        body: { ...body, rows, events },
        pieces: choice(body.events.flatMap(({ who, line }, at) => (line && who.length && [...who, line.voice.name].every((n) => !named(n)) && !named(line.text) ? [{ at, who: speaker(line.voice), text: line.text }] : [])), 1),
      }
    }
    case 'vote':
      return {
        body: { ...body, nominees: body.nominees.filter((_, at) => on(at)) },
        pieces: choice(body.nominees.map((n, at) => ({ at, who: '', text: n.name })).filter((p) => !named(p.text)), 2),
      }
    case 'heroes':
      return {
        body: { ...body, heroes: body.heroes.map((h, at) => (on(at) ? h : { ...h, quote: null })) },
        pieces: choice(body.heroes.flatMap((h, at) => (h.quote !== null && others.includes(h.hero) && !named(h.quote) ? [{ at, who: h.hero, text: h.quote }] : [])), 0),
      }
    default:
      return { body, pieces: [] }
  }
}

/** The one that is shown, of what a card counts: there is most to the longest. */
export const exampleOf = (events: readonly RowEvent[] = []): MomentLine | null =>
  events.reduce<MomentLine | null>((best, { line }) => (line && line.text.length > (best?.text.length ?? 0) ? line : best), null)

/** Every word on it as it was said, whatever was dropped, starred or left out since. */
function saidOn(body: CardBody): string[] {
  switch (body.is) {
    case 'exchange':
    case 'said':
      return body.lines.flatMap((l) => [l.voice.name, l.text])
    case 'rows':
      return body.rows.map((r) => r.name)
    case 'guess':
      return body.choices.map((c) => c.what)
    case 'vote':
      return body.nominees.map((n) => n.name)
    default:
      return []
  }
}

/** What no tone shows (tone.ts), on the card or in the words somebody puts on it. */
export function neverOn(card: WrappedCard, words = ''): boolean {
  const own = words.replace(/\{\w+\}/g, '')
  const all = [card.what ?? '', ...card.heroes, ...saidOn(card.body), own].join('\n')
  const flirts = card.kind === 'romance' || card.flirts
  // Each hero on their own: together they say nothing of one another.
  const heroes = card.body.is === 'heroes' ? card.body.heroes : []
  // Each thing that was counted too: only one of them is shown.
  const events = card.body.is === 'rows' ? (card.body.events ?? []) : []
  return neverShown(all, flirts) || events.some(({ who, line }) => line && neverShown([card.what ?? '', ...who, line.voice.name, line.text, own].join('\n'), flirts)) || heroes.some((h) => neverShown([h.hero, h.quote ?? '', ...h.facts, own].join('\n')))
}

/** Everybody with this title, those left out too, so nobody's changes when one is. */
const sharing = (body: CardBody, title: HeroTitle) => (body.is === 'heroes' ? body.heroes.filter((h) => h.title === title).map((h) => h.hero) : [])

/** Every card there is, in order, with what becomes of it. */
export function tell(made: MadeWrapped): Told[] {
  const { cards, tone, out, show, words, covers } = made
  const humour = { ...made.humour, level: tone }
  const sofar = new Map<CardKind, number>()
  const others = made.heroes.filter((h) => !out.includes(h))
  const named = (text: string) => namesAny(text, out, others)
  const all = cards.map((card): Omit<Told, 'shown' | 'asks'> & { fits: boolean } => {
    const nth = sofar.get(card.kind) ?? 0
    sofar.set(card.kind, nth + 1)
    const telling = tellingOf(card.kind, nth, tone, humour, made.never)
    const { body: left, pieces } = chosen(card.body, made.dropped?.[card.id] ?? [], tone, others, named)
    const of = without(left, out, others)
    // The most of one is no contest.
    const alone = card.kind === 'quoted' && of?.is === 'rows' && (of.rows.length < 2 || (card.body.is === 'rows' && leadersOf(card.body.rows).some((h) => out.includes(h))))
    const gone = of === null || alone || card.heroes.some((h) => out.includes(h)) || named(card.what ?? '')
    const body = toned(of ?? left, tone)
    const unfit = !body || (tone === 'family' && (NOT_FAMILY.includes(card.kind) || card.notFamily || isRude(card.what ?? '')))
    const filler = fillerOf(card, left, body ?? of ?? left, covers, tone)
    // Only a hero can be teased as one, and only for what they did themselves.
    const theirs = filler.who && filler.who !== 'The GM' && (card.kind !== 'adopted' || card.heroes.includes(filler.who))
    const own = ownWords(card.kind === 'heroes' && filler.who ? { ...telling, headline: '{who}', under: '' } : theirs ? telling : { ...telling, under: telling.under.replace(/^\{who\},.*$/, '{who}') }, filler, body?.is === 'rows' ? 'Too close to call' : 'One for this table')
    const changed = words[tone]?.[card.id]
    const usable = changed && filled(changed.headline, filler) !== null && filled(changed.under, filler) !== null && !neverOn(card, `${changed.headline}\n${changed.under}`) ? changed : null
    const { headline, under } = usable ?? own
    const text = { headline: filled(headline, filler)!, under: filled(under, filler)! }
    const never = neverOn(card)
    return {
      card, titled: ({ hero, title }) => titleOf(title, Math.max(0, sharing(card.body, title).indexOf(hero)), tone, made.never), graded: (grade) => ([GRADE_NAMES, FAMILY_GRADES].some((names) => touches(names[grade], made.never)) ? null : (tone === 'family' ? FAMILY_GRADES : GRADE_NAMES)[grade]), kicker: telling.kicker, ...text, own, body: body ?? of ?? left, filler, pieces,
      by: usable?.by ?? 'tomes',
      fits: !unfit && !never,
      kept: never ? 'never' : gone || named(`${text.headline}\n${text.under}`) ? 'names' : unfit ? 'tone' : null,
    }
  })
  // Tomes picks as many as tell it well; the user takes out and adds. Nothing
  // moves up into the gap of a card or a hero taken out, or a card nobody looked
  // at could end up in the story. Another tone is another pick.
  const first = new Set(all.filter((t) => t.fits && !t.card.gm).sort((a, b) => rankIn(a.card, humour) - rankIn(b.card, humour)).slice(0, cardsFor(made.sessions.length)).map((t) => t.card.id))
  return all.map(({ fits: _, ...t }) => {
    const { id, gm, ask } = t.card
    const goesIn = !t.kept && (show[id] ?? (gm || first.has(id)))
    const asks = goesIn && !!ask && show[id] === undefined
    return { ...t, asks, shown: goesIn && !asks }
  })
}

/** What is played: to the table, or to the GM alone. */
export const storyOf = (told: readonly Told[], forGm: boolean) => told.filter((t) => t.shown && !!t.card.gm === forGm)
