// Which cards a campaign's tally makes, and how they are told.
import { describe, expect, it } from 'vitest'
import { HUMOUR_LEVELS } from '../contracts/humourTaste.js'
import type { CrimeGrade } from '../contracts/foundMoments.js'
import type { MadeWrapped, WrappedCard } from '../contracts/madeWrapped.js'
import { wrappedCards } from './cards.js'
import { inventedTally, inventedWrapped, type Has } from './invented.fixture.js'
import { rowsOf } from './rows.js'
import { exampleOf, asTemplate, cardsFor, filled, namesAny, storyOf, tell } from './tell.js'
import { inTone, isRude } from './tone.js'

const PLAIN = inventedWrapped(1).humour
const TONES = HUMOUR_LEVELS.map((l) => l.id)
const story = (made: MadeWrapped, forGm = false) => storyOf(tell(made), forGm)
const kinds = (cards: readonly { card: WrappedCard }[]) => cards.map((t) => t.card.kind)
/** Everything on the cards somebody sees. */
const seen = (made: MadeWrapped) => story(made).map(({ card, kicker, headline, under, body }) => JSON.stringify([kicker, headline, under, body, card.source])).join('\n')
const yesToAll = (made: MadeWrapped): MadeWrapped => ({ ...made, show: Object.fromEntries(made.cards.map((c) => [c.id, true])) })

describe('how many cards', () => {
  it.each([[1, 6], [2, 9], [9, 9], [19, 9], [20, 15], [100, 15]])('of %i sessions tells %i at most, those that wait for a yes among them', (sessions, most) => {
    const told = tell(inventedWrapped(sessions))
    const waiting = told.filter((t) => t.asks && !t.card.gm).length
    expect(cardsFor(sessions)).toBe(most)
    expect(storyOf(told, false).length + waiting).toBeLessThanOrEqual(most)
    expect(storyOf(told, false).length + waiting).toBeGreaterThanOrEqual(most - 1)
    expect(kinds(storyOf(told, false)).at(0)).toBe('open')
    expect(kinds(storyOf(told, false)).at(-1)).toBe('heroes')
  })

  it.each<[string, Has]>([['no dice', { dice: false }], ['nothing read by an AI', { read: false }], ['a transcript and nothing else', { dice: false, read: false, extras: false }]])('makes a story with %s, and no empty card', (_, has) => {
    for (const sessions of [1, 10, 40]) {
      const told = tell(inventedWrapped(sessions, has))
      expect(storyOf(told, false).length).toBeGreaterThan(2)
      for (const t of told) {
        expect(t.headline).not.toBe('')
        expect(t.headline + t.under).not.toMatch(/[{}]|undefined|NaN/)
      }
    }
  })

  it('gives no card for what is not known', () => {
    const without = kinds(tell(inventedWrapped(30, { dice: false, read: false })))
    for (const kind of ['damage', 'naturals', 'crime', 'romance', 'gm_promises', 'last_words'] as const) expect(without).not.toContain(kind)
  })

  it('compares then with now, and asks what is said most, only over many sessions', () => {
    expect(kinds(tell(inventedWrapped(10)))).not.toContain('then')
    expect(kinds(tell(inventedWrapped(40)))).toContain('then')
  })

  it('tells no line twice, and takes the exchanges from different sessions', () => {
    const cards = wrappedCards(inventedTally(40), PLAIN).filter((c) => c.body.is === 'exchange')
    const lines = cards.flatMap((c) => (c.body.is === 'exchange' ? c.body.lines.map((l) => l.text) : []))
    expect(new Set(lines).size).toBe(lines.length)
    expect(new Set(cards.map((c) => c.source.split(',')[0])).size).toBeGreaterThan(cards.length / 2)
  })
})

describe('what a card says', () => {
  it('adds up as the page does', () => {
    const { tally } = inventedTally(12)
    const told = tell(inventedWrapped(12))
    const card = (kind: string) => told.find((t) => t.card.kind === kind)!
    expect(card('joke')).toMatchObject({ headline: '“Goose”, 72 times', under: '12 sessions out of 12.' })
    expect(tally.counters.find((c) => c.id === 'j3')!.total).toBe(72)
    expect(card('romance').headline).toBe('12 tries. 3 worked.')
    expect(card('naturals').headline).toBe('8 natural 20s')
    expect(card('damage').headline).toBe(`${tally.heroes.reduce((n, h) => n + (h.dealt ?? 0), 0)} damage`)
  })

  it('counts what happened once, however many heroes did it, and all the promises', () => {
    const whole = inventedTally(12)
    whole.moments.set('crime', whole.moments.get('crime')!.map((m, i) => (i ? m : { ...m, who: ['PC-Alpha', 'PC-Beta', 'PC-Gamma'] })))
    const made = { ...inventedWrapped(12), cards: wrappedCards(whole, PLAIN) }
    const crimes = (out: string[]) => tell({ ...made, out }).find((t) => t.card.kind === 'crime')!.headline
    expect([crimes([]), crimes(['PC-Gamma']), crimes(['PC-Alpha'])]).toEqual(['12 crimes', '12 crimes', '1 crime'])
    expect(tell(made).find((t) => t.card.kind === 'gm_promises')!.headline).toBe('12 promises, out loud')
  })

  it('names the dice as a source only where there were any', () => {
    const source = (whole: ReturnType<typeof inventedTally>) => wrappedCards(whole, PLAIN).find((c) => c.kind === 'heroes')!.source
    expect(source(inventedTally(12))).toBe('Counted from the dice and the transcripts')
    const whole = inventedTally(12)
    whole.tally.heroes = whole.tally.heroes.map((h) => ({ ...h, dealt: null, taken: null, net: null, best: null, healed: null, naturals: null }))
    expect(source(whole)).toBe('Counted from the transcripts')
  })

  it('says how bad the worst of each hero was, in words for the tone, and nothing where no crime was graded', () => {
    const whole = inventedTally(12)
    const crimes = whole.moments.get('crime')!
    whole.moments.set('crime', crimes.map((m, i) => ({ ...m, who: i < 6 ? ['PC-Alpha'] : i < 11 ? ['PC-Beta'] : ['PC-Gamma'], result: (i < 6 ? ['petty', 'hanging', 'serious'][i % 3] : i < 11 ? 'war' : undefined) })))
    const card = wrappedCards(whole, PLAIN).find((c) => c.kind === 'crime')!
    expect(card.body).toMatchObject({ rows: [{ name: 'PC-Alpha', count: 6, gravest: 'hanging' }, { name: 'PC-Beta', count: 5, gravest: 'war' }, { name: 'PC-Gamma', count: 1 }] })
    expect(card.body.is === 'rows' && card.body.rows[2]).not.toHaveProperty('gravest')
    const without = tell({ ...inventedWrapped(12), cards: [card], dropped: { [card.id]: [1, 4] } })[0].body
    expect(without).toMatchObject({ rows: [{ name: 'PC-Beta', gravest: 'war' }, { name: 'PC-Alpha', count: 4, gravest: 'serious' }, { name: 'PC-Gamma' }] })
    const called = (tone: 'dark' | 'family') => tell({ ...inventedWrapped(12), cards: [card], tone })[0].graded('war')
    expect([called('dark'), called('family')]).toEqual(['war crime', 'grounded forever'])
    const never = tell({ ...inventedWrapped(12), cards: [card], never: ['war'] })[0]
    expect([never.graded('war'), never.graded('petty')]).toEqual([null, 'petty'])
  })

  it("has nobody's own name in what a counter is called", () => {
    const list = { counters: [{ id: 'j1', name: 'Classic Player 1', wordings: ['goose'], hero: null }] }
    expect(tell(inventedWrapped(12, { list })).find((t) => t.card.kind === 'joke')!.headline).toBe('“Classic PC-Alpha”, 72 times')
  })

  it('asks nothing when the answer cannot be told', () => {
    const made = inventedWrapped(30)
    const guess = { ...made.cards[0], id: 'guess-1', kind: 'guess' as const, body: { is: 'guess' as const, sessions: 30, choices: [{ what: 'Damn it', sessions: 30 }, { what: 'Goose', sessions: 20 }, { what: 'Plan B', sessions: 10 }] } }
    const told = (tone: MadeWrapped['tone']) => tell({ ...made, tone, cards: [guess] })[0].kept
    expect([told('cheeky'), told('family')]).toEqual([null, 'tone'])
  })

  it('has nothing in the quiz that only one hero says, as they may be left out', () => {
    const counters = ['goose', 'not the lantern', 'plan b'].map((word, i) => ({ id: `q${i}`, name: word, wordings: [word], hero: null as string | null }))
    const quiz = (of: typeof counters) => inventedWrapped(30, { list: { counters: of } }).cards.find((c) => c.kind === 'guess')?.body
    const all = quiz(counters)
    expect(all?.is === 'guess' && all.choices.map((c) => c.what)).toContain('goose')
    // Two are too few to ask about.
    expect(quiz(counters.map((c, i) => (i ? c : { ...c, hero: 'PC-Beta' })))).toBeUndefined()
  })

  it('puts the end of a quote in large, which is what it was kept for', () => {
    const quote = tell(inventedWrapped(6)).find((t) => t.card.kind === 'quote' && t.body.is === 'exchange' && t.body.lines.length > 1)!
    expect(quote.headline).toMatch(/^“The goose pulled its weight/)
    expect(quote.body.is === 'exchange' && quote.body.lines.map((l) => l.counted)).toEqual([false, true])
  })

  it('never puts what a player narrated in quote marks, or shows it as what the hero said', () => {
    const whole = inventedTally(24)
    const line = 'I kick the harbour door off its hinges, one more time than was needed.'
    const quotes = whole.quotes.map((q) => ({ ...q, lines: q.lines.map((l) => ({ ...l, text: line, counted: false, how: 'narrated' as const })) }))
    const cards = wrappedCards({ ...whole, quotes }, PLAIN)
    expect(cards.some((c) => c.kind === 'quote')).toBe(true)
    for (const { card, body, headline, under } of tell({ ...inventedWrapped(24), cards })) {
      expect(headline + under).not.toContain('I kick the harbour door')
      if (card.kind === 'quote' && body.is === 'exchange') expect(body.lines.every((l) => l.how === 'narrated')).toBe(true)
      if (body.is === 'heroes') expect(body.heroes.map((h) => h.quote)).not.toContain(line)
    }
  })

  it('counts what people did, never how much was said', () => {
    const opening = tell(inventedWrapped(24)).find((t) => t.card.kind === 'open')!
    expect(opening.body.is === 'numbers' && opening.body.numbers.map((n) => n.label)).toEqual(['sessions', 'hours played', 'damage dealt', 'natural 20s'])
    expect(seen(yesToAll(inventedWrapped(24)))).not.toMatch(/words? said|worth keeping/)
    expect(kinds(story(yesToAll(inventedWrapped(24))))).toEqual(expect.arrayContaining(['attendance', 'quoted']))
  })

  it('claims no total and no first place that a hero left out would change', () => {
    const made = inventedWrapped(12)
    const damage = made.cards.find((c) => c.kind === 'damage')!
    damage.body = { is: 'rows', rows: [{ name: 'PC-Alpha', count: 500 }, { name: 'PC-Beta', count: 300 }, { name: 'PC-Gamma', count: 100 }] }
    const without = (out: string[]) => tell({ ...made, out }).find((t) => t.card.kind === 'damage')!
    expect(without([])).toMatchObject({ headline: '900 damage', under: expect.stringContaining('The most: PC-Alpha') })
    expect(without(['PC-Alpha']).headline).toBe('400 damage between them')
    expect(without(['PC-Alpha']).under).not.toMatch(/PC-|The most/)
    expect(without(['PC-Gamma']).under).toContain('The most: PC-Alpha')
  })

  it('finds a hero to leave out whose whole name is a short word', () => {
    expect([namesAny('Ask Al about it', ['Al']), namesAny('Van sings', ['Van']), namesAny('all of them', ['Al'])]).toEqual([true, true, false])
  })

  it('teases no GM as a hero, and says so little of a card nobody spoke on', () => {
    const made = inventedWrapped(12)
    const card = made.cards.find((c) => c.kind === 'adopted')!
    const line = (kind: 'gm' | 'hero', name: string, how?: 'narrated') => ({ voice: { kind, name }, text: 'Can we keep it?', counted: true, ...(how && { how }) })
    const told = (lines: ReturnType<typeof line>[]) => tell({ ...made, cards: made.cards.map((c) => (c === card ? { ...c, what: undefined, body: { is: 'exchange' as const, lines } } : c)) }).find((t) => t.card.id === card.id)!
    expect(told([line('gm', 'GM')]).under).toBe('The GM')
    expect(told([line('hero', 'PC-Alpha', 'narrated')])).toMatchObject({ headline: 'One for this table', under: '' })
  })

  it('ends a laugh on the line they laughed at', () => {
    const laughs = tell(inventedWrapped(12)).filter((t) => t.card.kind === 'laugh')
    expect(laughs.length).toBeGreaterThan(0)
    for (const { body } of laughs) expect(body.is === 'exchange' && [body.lines.length > 1, body.lines.at(-1)!.counted]).toEqual([true, true])
  })

  it('calls nobody dead for having had a big turn', () => {
    const cards = kinds(tell(inventedWrapped(12, { extras: false, taste: { level: 'dark', ideas: ['gallows-humour'] } })))
    expect([cards.includes('best_turn'), cards.includes('kill')]).toEqual([true, false])
  })

  it('names a record only when it is one', () => {
    const pegs = (counts: number[]) => {
      const made = inventedWrapped(4)
      const joke = made.cards.find((c) => c.kind === 'joke')!
      return tell({ ...made, cards: [{ ...joke, body: { is: 'pegs', sessions: counts.map((count, i) => ({ name: `Session ${i + 1}`, count })) } }] })[0].under
    }
    expect(pegs([1, 3, 1, 0])).toBe('3 sessions out of 4. The record is 3 times, in session 2.')
    expect(pegs([2, 2, 1, 0])).toBe('3 sessions out of 4.')
  })

  it('never gives away the dice of the GM, a monster or a player', () => {
    const text = JSON.stringify(inventedWrapped(30))
    expect(text).not.toMatch(/Monster-One|Player \d|worst|natural 1\b/i)
  })

  it('says at least of what may be missing some', () => {
    expect(tell(inventedWrapped(3)).find((t) => t.card.kind === 'swearing')!.headline).toBe('3 swears, at least')
  })

  it('leaves alone what the table asked never to be joked about', () => {
    const made = inventedWrapped(30, { list: { never: ['goose', 'smuggler'] } })
    expect(JSON.stringify(made.cards)).not.toMatch(/goose|smuggler/i)
    expect(story(made).length).toBeGreaterThan(5)
  })
})

describe('the tone', () => {
  it('changes words and never a fact', () => {
    const facts = TONES.map((tone) => tell(yesToAll(inventedWrapped(30, {}, { tone }))).map(({ card, filler }) => [card.id, Object.values(filler).join().replace(/\W/g, '').length, card.body.is]))
    for (const other of facts.slice(1)) expect(other).toEqual(facts[0])
  })

  it('is clean when it is for the family, whatever was ticked', () => {
    const family = yesToAll(inventedWrapped(30, {}, { tone: 'family' }))
    expect(seen(family)).not.toMatch(/damn|bloody hell|d\*|\d worked/i)
    for (const kind of ['swearing', 'romance', 'kill'] as const) expect(kinds(story(family))).not.toContain(kind)
    expect(seen({ ...family, tone: 'dark' })).toMatch(/damn/)
  })

  it('keeps flirting and gore from the family, also where they are a quote or a laugh', () => {
    const whole = inventedTally(6)
    whole.moments.set('romance', whole.moments.get('laughs')!.map((m) => ({ ...m, who: ['PC-Beta'], result: 'failed' })))
    const told = tell({ ...inventedWrapped(6), tone: 'family', cards: wrappedCards(whole, PLAIN) }).filter((t) => t.card.kind === 'laugh')
    expect(told.length).toBeGreaterThan(0)
    expect(told.every((t) => t.kept === 'tone')).toBe(true)
  })

  it('stars the strong words in Cheeky alone', () => {
    const strong = ['f', 'uck'].join('')
    expect(inTone(`Oh ${strong}, damn`, 'cheeky')).toBe('Oh f***, damn')
    expect(inTone(`Oh ${strong}`, 'filthy')).toBe(`Oh ${strong}`)
    expect(inTone(`cluster${strong}s`, 'cheeky')).toBe('c***********')
    expect(['goddammit', 'dumbass', 'pricks'].every(isRude)).toBe(true)
    expect([isRude('The grass is classic'), isRude('Damn it'), isRude('the cockpit and the assassin')]).toEqual([false, true, false])
  })
})

describe('leaving a hero out', () => {
  it.each(TONES)('names them on no card, in %s', (tone) => {
    for (const hero of ['PC-Alpha', 'PC-Beta', 'PC-Gamma']) {
      const made = yesToAll(inventedWrapped(30, {}, { tone, out: [hero] }))
      expect(seen(made)).not.toContain(hero)
      expect(story(made).length).toBeGreaterThan(4)
    }
  })

  it('takes only their row from a list, and adds up the rest', () => {
    const damage = (out: string[]) => tell(inventedWrapped(12, {}, { out })).find((t) => t.card.kind === 'damage')!
    expect(damage([]).headline).toBe('462 damage')
    expect(damage(['PC-Alpha'])).toMatchObject({ headline: '144 damage', under: '', kept: null })
  })

  it('knows them by any part of their name, but not by a word that is one', () => {
    expect(namesAny('Well done, Longshadow.', ['Test-Alpha Longshadow'])).toBe(true)
    expect(namesAny('well done, longshadow.', ['Test-Alpha Longshadow'])).toBe(true)
    expect(namesAny('I hope so.', ['Hope'])).toBe(false)
    expect(namesAny('Ask Hope.', ['Hope'])).toBe(true)
    expect(namesAny('The harbour', ['The Harbinger'])).toBe(false)
  })

  it.each<[string, string, string[], boolean]>([
    ['O’Brien laughed', "O'Brien", [], true],
    ['Well, Grix.', 'grix the small', [], true],
    ['So said Jo.', 'Jo Smith', [], true],
    ['Ask Anna.', 'Anna-Lena', [], true],
    ['Elodie!', 'Élodie', [], true],
    ['Ask Red.', 'Tomas "Red" Vale', [], true],
    ['A red door', 'Tomas "Red" Vale', [], false],
    ['A bold plan', 'Test-Alpha the Bold', [], false],
    ['The night', 'The Grey', [], false],
    ['Test-Beta Vale hits', 'Test-Alpha Vale', ['Test-Beta Vale'], false],
    ['Vale hits', 'Test-Alpha Vale', ['Test-Beta Vale'], true],
    ['Jo Smith', 'Jo', ['Jo Smith'], false],
  ])('in “%s” finds %s, beside %j: %s', (text, hero, others, found) => {
    expect(namesAny(text, [hero], others)).toBe(found)
  })

  it('takes nothing from a hero with the same surname', () => {
    const made = inventedWrapped(30)
    const vale = JSON.parse(JSON.stringify(made).replaceAll('PC-Alpha', 'Test-Alpha Vale').replaceAll('PC-Beta', 'Test-Beta Vale')) as MadeWrapped
    const text = seen(yesToAll({ ...vale, out: ['Test-Alpha Vale'] }))
    expect(text).not.toContain('Test-Alpha')
    expect(text).toContain('Test-Beta Vale')
    expect(tell({ ...vale, out: ['Test-Alpha Vale'] }).find((t) => t.card.kind === 'attendance')!.body).toMatchObject({ rows: [{ name: 'Test-Beta Vale' }, { name: 'PC-Gamma' }] })
  })

  it('can leave out everybody a card names, also when the page no longer counts them', () => {
    const { heroes, cards } = inventedWrapped(12, { dice: false, read: false, list: { off: ['attendance', 'talk'] } })
    expect(JSON.stringify(cards)).toContain('PC-Beta')
    expect(heroes).toEqual(expect.arrayContaining(['PC-Alpha', 'PC-Beta', 'PC-Gamma']))
  })

  it('leaves nobody a card when everybody is out, but the numbers', () => {
    const made = inventedWrapped(30, {}, { out: ['PC-Alpha', 'PC-Beta', 'PC-Gamma'] })
    expect(kinds(story(made))).not.toContain('heroes')
    expect(seen(made)).not.toMatch(/PC-/)
  })
})

describe('who decides', () => {
  it('waits for a yes to what an AI judged', () => {
    for (const kind of ['argument', 'adopted', 'romance', 'own'] as const) expect(tell(inventedWrapped(30)).find((t) => t.card.kind === kind)).toMatchObject({ shown: false, card: { ask: expect.any(String) } })
    const made = inventedWrapped(30)
    const crime = tell(made).find((t) => t.card.kind === 'crime')!
    expect([crime.asks, crime.shown]).toEqual([true, false])
    const answered = (on: boolean) => tell({ ...made, show: { [crime.card.id]: on } }).find((t) => t.card.id === crime.card.id)!
    expect([answered(true).shown, answered(false).shown, answered(false).asks]).toEqual([true, false, false])
  })

  it('keeps what is for the GM out of what the table sees', () => {
    const made = yesToAll(inventedWrapped(30))
    expect(kinds(story(made)).some((k) => k.startsWith('gm_'))).toBe(false)
    expect(kinds(story(made, true))).toEqual(['gm_year', 'gm_promises'])
  })

  it('puts nothing in the place of a card that is taken out, and adds a spare one that is ticked', () => {
    const made = inventedWrapped(30)
    const [, second] = story(made)
    const less = { ...made, show: { [second.card.id]: false } }
    expect(kinds(story(less))).toEqual(kinds(story(made)).filter((_, i) => i !== 1))
    // Nor in that of one who is left out.
    const ids = (m: MadeWrapped) => story(m).map((t) => t.card.id)
    for (const tone of TONES) for (const hero of made.heroes) expect(ids({ ...made, tone, out: [hero] }).filter((id) => !ids({ ...made, tone }).includes(id))).toEqual([])
    const spare = tell(made).find((t) => !t.shown && !t.asks && !t.kept)!
    expect(kinds(story({ ...made, show: { [spare.card.id]: true } }))).toContain(spare.card.kind)
  })
})

describe('what is on a card', () => {
  const whole = yesToAll(inventedWrapped(24))
  const cardOf = (made: MadeWrapped, is: string) => tell(made).find((t) => t.body.is === is && t.pieces.length > 1)!
  const without = (made: MadeWrapped, is: string, ...at: number[]): MadeWrapped => ({ ...made, dropped: { [cardOf(made, is).card.id]: at } })

  it('loses a line of an exchange that was dropped, also from what is quoted in large and what an AI gets', () => {
    const before = cardOf(whole, 'exchange')
    const { id } = before.card
    const gone = before.card.body.is === 'exchange' ? before.card.body.lines.findIndex((l) => l.counted) : -1
    const after = tell(without(whole, 'exchange', gone)).find((t) => t.card.id === id)!
    expect(after.shown).toBe(true)
    expect(after.pieces.map((p) => p.on)).toEqual(before.pieces.map((p) => p.at !== gone))
    expect(JSON.stringify([after.body, after.filler, after.headline, after.under])).not.toContain(before.pieces[gone].text)
  })

  it('keeps its last line, and two to vote for', () => {
    const lines = cardOf(whole, 'exchange').pieces.length
    const one = cardOf(without(whole, 'exchange', ...Array.from({ length: lines - 1 }, (_, i) => i)), 'exchange')
    expect(one.pieces.filter((p) => p.last).map((p) => p.at)).toEqual([lines - 1])
    const vote = cardOf(without(whole, 'vote', 0), 'vote')
    expect(vote.body.is === 'vote' && vote.body.nominees).toHaveLength(2)
    expect(vote.pieces.map((p) => p.last)).toEqual([false, true, true])
  })

  it("loses a hero's quote and nothing else of theirs, and offers none of a hero who is left out", () => {
    const { pieces } = cardOf(whole, 'heroes')
    const heroes = (made: MadeWrapped) => tell(made).flatMap((t) => (t.body.is === 'heroes' ? t.body.heroes : []))
    expect(heroes(without(whole, 'heroes', pieces[0].at))).toEqual(heroes(whole).map((h) => (h.hero === pieces[0].who ? { ...h, quote: null } : h)))
    expect(cardOf({ ...whole, out: [pieces[0].who] }, 'heroes').pieces.map((p) => p.who)).not.toContain(pieces[0].who)
  })
})

describe('a card that counts what they did', () => {
  const whole = yesToAll(inventedWrapped(12))
  const crime = (made: MadeWrapped) => tell(made).find((t) => t.card.kind === 'crime')!
  const { id } = crime(whole).card
  const example = (made: MadeWrapped) => {
    const { body } = crime(made)
    return body.is === 'rows' ? exampleOf(body.events) : null
  }

  it('shows one of them as it was said, and loses each on its own', () => {
    expect(example(whole)!.text).toMatch(/^I pick the padlock of crate \d+\.$/)
    const less = { ...whole, dropped: { [id]: [0, 1, 2] } }
    expect(crime(less).headline).toBe('9 crimes')
    expect(crime(less).body).toMatchObject({ rows: [{ name: 'PC-Alpha', count: 9 }] })
    expect(crime({ ...whole, dropped: { [id]: Array.from({ length: 11 }, (_, i) => i) } }).pieces.filter((p) => p.last)).toHaveLength(1)
  })

  /** The card with these on it instead, each by its hero. */
  const counting = (...said: { who: string[]; text: string; notFamily?: true; grade?: CrimeGrade }[]): MadeWrapped => ({
    ...whole,
    cards: whole.cards.map((c) => (c.id === id && c.body.is === 'rows' ? { ...c, body: { is: 'rows' as const, rows: rowsOf(said.map((s) => ({ ...s, worked: false })), false), events: said.map(({ text, ...s }) => ({ ...s, worked: false, line: { voice: { kind: 'hero' as const, name: s.who[0] ?? 'PC-Alpha' }, text, counted: true } })) } } : c)),
  })

  it('reads each of them on its own for what is never shown', () => {
    expect(crime(counting({ who: ['PC-Alpha'], text: 'I rob the orphans.' }, { who: ['PC-Beta'], text: 'I steal his clothes while he is naked.' })).kept).toBeNull()
    expect(crime(counting({ who: ['PC-Alpha'], text: 'I rob the orphans.' }, { who: ['PC-Beta'], text: 'I steal from the naked orphan.' })).kept).toBe('never')
  })

  it('has somebody on it whatever is dropped, and leads with who did most of what is left', () => {
    const nobodys = counting({ who: ['PC-Beta'], text: 'One.' }, { who: [], text: 'Two.' })
    expect(crime(nobodys).pieces).toEqual([])
    const [a, b] = [{ who: ['PC-Alpha'], text: 'Mine.' }, { who: ['PC-Beta'], text: 'Ours.' }]
    const lead = (dropped: number[], out: string[] = []) => crime({ ...counting(a, a, a, b, b, { who: ['PC-Gamma'], text: 'Theirs.' }), out, dropped: { [id]: dropped } }).filler.top
    expect([lead([]), lead([0, 1, 2]), lead([0, 1], ['PC-Beta'])]).toEqual(['PC-Alpha', 'PC-Beta', undefined])
  })

  it('keeps a gory or a romantic line from the family', () => {
    const made = counting({ who: ['PC-Alpha'], text: 'I open his throat.', notFamily: true })
    expect([example(made)?.text, example({ ...made, tone: 'family' })]).toEqual(['I open his throat.', null])
  })

  it('keeps what was said at the two worst grades of crime from the family, and no other', () => {
    const shown = (grade: CrimeGrade) => example({ ...counting({ who: ['PC-Alpha'], text: 'The barn is lit.', grade }), tone: 'family' })?.text
    expect([shown('petty'), shown('serious'), shown('hanging'), shown('war')]).toEqual(['The barn is lit.', 'The barn is lit.', undefined, undefined])
  })

  it('shows and offers no line that names somebody left out, or that the tone leaves out', () => {
    const said = (text: string, who = ['PC-Alpha']): MadeWrapped => ({ ...whole, cards: whole.cards.map((c) => (c.id === id && c.body.is === 'rows' ? { ...c, body: { ...c.body, rows: [{ name: 'PC-Alpha', count: 1 }], events: [{ who, worked: false, line: { voice: { kind: 'hero', name: 'PC-Alpha' }, text, counted: true } }] } } : c)) })
    const rob = said('I rob PC-Beta.')
    expect(example(rob)!.text).toBe('I rob PC-Beta.')
    expect(example({ ...rob, out: ['PC-Beta'] })).toBeNull()
    expect(example({ ...said('I steal the fucking boat.'), tone: 'family' })).toBeNull()
    expect(example({ ...said('I steal the fucking boat.'), tone: 'cheeky' })!.text).toBe('I steal the f****** boat.')
    expect(crime(said('The child is naked.')).kept).toBe('never')
  })
})

describe("the user's own words", () => {
  it('follow the numbers in them when somebody is left out', () => {
    const made = inventedWrapped(12)
    const damage = tell(made).find((t) => t.card.kind === 'damage')!
    const headline = asTemplate('462 damage. {Really}.', damage.filler)
    expect(headline).toBe('{count}. Really.')
    expect(asTemplate('All hail Al, count 3 times', { top: 'Al', what: 'count', count: '3 times' })).toBe('All hail {top}, {what} {count}')
    const words = { cheeky: { [damage.card.id]: { headline, under: '', by: 'you' as const } } }
    const told = (more: Partial<MadeWrapped>) => tell({ ...made, words, ...more }).find((t) => t.card.id === damage.card.id)!
    expect(told({})).toMatchObject({ headline: '462 damage. Really.', by: 'you' })
    expect(told({ out: ['PC-Alpha'] }).headline).toBe('144 damage. Really.')
    expect(told({ tone: 'dark' }).by).toBe('tomes')
  })

  it("give way to Tomes' own when a fact in them is gone", () => {
    const made = inventedWrapped(12)
    const damage = tell(made).find((t) => t.card.kind === 'damage')!
    const words = { cheeky: { [damage.card.id]: { headline: '{top} did it', under: '', by: 'you' as const } } }
    expect(tell({ ...made, words, out: ['PC-Alpha'] }).find((t) => t.card.id === damage.card.id)).toMatchObject({ by: 'tomes', headline: '144 damage' })
    expect(filled('{nothing}', {})).toBeNull()
  })
})
