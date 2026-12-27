// What the user decides about each quote, and what every file makes of it.
import { turnsOf } from './quotes.js'
import { describe, expect, it } from 'vitest'
import { buildMarkdown } from './chronicleMarkdown.js'
import { quoteSets, shownFirst } from './mainQuotes.js'
import { asOneQuote, asTold, changeLines, choose, countChoices, finishChoosing, joinQuotes, linesBack, openAgain, quoteId, splitQuote } from './quoteChoices.js'
import { appendNovelQuotes } from './quotes.js'
import { quotesInTableOrder } from './quoteOrder.js'
import { readable, readyToShare } from './readyToShare.js'
import { combineExtras } from './reforge.js'
import { hasMore } from './removedEntries.js'
import type { ExtrasOutput, Quote, QuoteChoice } from './types.js'

const names = ['One.', 'Two.', 'Three.', 'Four.']
const extras: ExtrasOutput = {
  jests: ['A jest.'],
  gore: [],
  quotes: names.map((line, i): Quote => ({ speaker: 'PC-Alpha (Player 1)', line, kind: 'funny', ...(i > 1 ? { more: true } : { joke: 'Counting' }) })),
}
const id = (line: string) => quoteId(extras.quotes.find((q) => q.line === line)!)
const all = names.map(id)
const decide = (of: ExtrasOutput, marks: Record<string, QuoteChoice>) => Object.entries(marks).reduce((e, [line, choice]) => choose(e, id(line), choice), of)
const text = (e: ExtrasOutput) => buildMarkdown({ campaign: 'Campaign-Alpha', sessionNumber: 1, chronicle: 'x', extras: e, condensed: null })

describe('choosing quotes', () => {
  it('changes no file until the user is through', () => {
    const some = decide(extras, { 'One.': 'out', 'Three.': 'favourite' })
    expect(countChoices(some.quotes)).toEqual({ favourite: 1, like: 0, out: 1, open: 2 })
    expect(text(some)).toBe(text(extras))
  })

  it('then keeps the favourites first and the liked after them, each in the order it was said, and nothing else', () => {
    const done = finishChoosing(decide(extras, { 'One.': 'like', 'Two.': 'favourite', 'Four.': 'favourite' }), all)
    expect(shownFirst(done).map((q) => q.line)).toEqual(['Two.', 'Four.', 'One.'])
    expect(quoteSets(done)).toMatchObject({ jokes: [], more: [], parts: [{ name: 'Favourites' }, { name: 'More quotes' }] })
    const written = text(done)
    expect(written).toMatch(/## Quotes\n\n### Favourites\n[^]*Two\.[^]*Four\.[^]*### More quotes\n[^]*One\./)
    expect(written).not.toMatch(/Three\.|Counting|More from this session/)
    expect(done.quotes).toHaveLength(4)
  })

  it('has no headings for one kind only, and no quotes part when all are left out', () => {
    expect(text(finishChoosing(decide(extras, { 'One.': 'like' }), all))).not.toMatch(/Favourites|More quotes/)
    expect(text(finishChoosing(extras, all))).not.toContain('## Quotes')
  })

  it('can be taken up again where the rest was left out in one go', () => {
    const some = decide(extras, { 'One.': 'like' })
    const rest = ['Two.', 'Three.', 'Four.'].map(id)
    expect(openAgain(finishChoosing(some, rest), rest)).toEqual(some)
    // One decided since stays, and so does a session gone through before.
    const since = choose(finishChoosing(some, rest), rest[0], 'favourite')
    expect(countChoices(openAgain(since, rest).quotes)).toEqual({ favourite: 1, like: 1, out: 0, open: 2 })
    expect(openAgain(since, rest, true).chosen).toBe(true)
    // Two of them joined since are open again too.
    const pair = asOneQuote(some.quotes[1], some.quotes[2], [...turnsOf(some.quotes[1]), ...turnsOf(some.quotes[2])])
    const joined = joinQuotes(finishChoosing(some, rest), pair)
    expect(countChoices(openAgain(joined, rest).quotes)).toMatchObject({ out: 0, open: 2 })
  })

  it('leaves nothing out that the user has not seen', () => {
    expect(countChoices(finishChoosing(extras, all.slice(0, 3)).quotes)).toEqual({ favourite: 0, like: 0, out: 3, open: 1 })
  })

  it('opens a session whose marks were changed by hand to something Tomes cannot read', () => {
    const odd = { ...extras, quotes: [{ ...extras.quotes[0], choice: 'favorite', was: {} }, { ...extras.quotes[1], choice: 'like', was: 'x' }, null] } as unknown as ExtrasOutput
    const { extras: read } = readable({ extras: odd })
    expect(countChoices(read!.quotes)).toEqual({ favourite: 0, like: 1, out: 0, open: 1 })
    expect(() => readyToShare({ chronicle: '', extras: read, condensed: null }, { playerNames: false })).not.toThrow()
    expect(() => hasMore(odd, extras)).not.toThrow()
  })

  it('outlives changes made elsewhere', () => {
    const done = finishChoosing(decide(extras, { 'One.': 'like' }), all)
    // A page that has not heard of the choices yet has nothing newer to say.
    expect(hasMore(extras, done)).toBe(false)
    expect(combineExtras({ jests: ['B.'], gore: [], quotes: [] }, done, ['jests'])).toMatchObject({ chosen: true, quotes: done.quotes })
    expect(combineExtras({ jests: [], gore: [], quotes: extras.quotes }, done, ['quotes'])).toEqual(extras.quotes.length ? { jests: ['A jest.'], gore: [], quotes: extras.quotes } : null)
  })

  it('is not undone by a fuller copy of the quote found later, nor by a neighbour', () => {
    const [one] = decide({ ...extras, quotes: [{ speaker: 'PC-Alpha', line: 'Is it a goose?' }] }, {}).quotes
    const liked: Quote = { ...one, choice: 'like' }
    const fuller: Quote = { speaker: 'PC-Alpha & PC-Beta', line: 'x', exchange: [{ speaker: 'PC-Alpha', line: 'Is it a goose?' }, { speaker: 'PC-Beta', line: 'It is.' }] }
    expect(appendNovelQuotes([liked], [fuller])).toEqual([liked])
    const source = '[PC-Alpha] Is it a goose?\n[PC-Beta] It is.\n'
    const next: Quote = { speaker: 'PC-Beta', line: 'It is.' }
    expect(quotesInTableOrder([liked, next], source)).toEqual([liked, next])
    expect(quotesInTableOrder([one, next], source)).toHaveLength(1)
  })
})

describe('changing the lines of a quote', () => {
  const turns = [{ speaker: 'PC-Beta (Player 2)', line: 'Ready?' }, { speaker: 'PC-Alpha (Player 1)', line: 'One!', said: 'One.' }]
  const liked = decide(extras, { 'One.': 'like' })
  const changed = changeLines(liked, id('One.'), turns)

  it('keeps what was decided, and knows the quote by what it was', () => {
    expect(changed.quotes[0]).toMatchObject({ choice: 'like', exchange: turns, joke: 'Counting', speaker: 'PC-Beta (Player 2) & PC-Alpha (Player 1)' })
    expect(quoteId(changed.quotes[0])).toBe(id('One.'))
    const twice = changeLines(changed, id('One.'), [turns[1]])
    expect(twice.quotes[0]).toMatchObject({ line: 'One!', said: 'One.', was: extras.quotes[0] })
    expect(twice.quotes[0].exchange).toBeUndefined()
    expect(changeLines(twice, id('One.'), null)).toEqual(liked)
  })

  it('names no player, also in what it was', () => {
    const { extras: shared } = readyToShare({ chronicle: '', extras: changed, condensed: null }, { playerNames: false })
    expect(JSON.stringify(shared!.quotes)).not.toContain('Player')
    expect(Object.keys(asTold(shared!.quotes[0]))).not.toContain('was')
    expect(JSON.stringify(asTold(shared!.quotes[0]))).not.toContain('said')
  })
})

describe('two quotes joined', () => {
  const [a, b, c] = extras.quotes
  const lines = (...of: Quote[]) => of.map(({ speaker, line }, i) => ({ speaker, line, ...(i && { gap: true as const }) }))
  const one = asOneQuote(a, b, lines(a, b))
  const joined = joinQuotes(extras, one)
  const id = quoteId(one)
  const marked = (first?: QuoteChoice, second?: QuoteChoice) => choose(choose(extras, all[0], first), all[1], second)
  const pair = (e: ExtrasOutput) => joinQuotes(e, asOneQuote(e.quotes[0], e.quotes[1], lines(a, b)))

  it('are one, however often the change is made', () => {
    expect(joined.quotes).toHaveLength(3)
    expect(joined.quotes[0].exchange).toHaveLength(2)
    expect(joinQuotes(joined, one)).toBe(joined)
    // With another between them by now, they are left alone.
    const apart = { ...extras, quotes: [a, c, b] }
    expect(joinQuotes(apart, one)).toBe(apart)
  })

  it('split again as they were, or both with what was decided since', () => {
    expect(splitQuote(joined, id)).toEqual(extras)
    expect(splitQuote(splitQuote(joined, id), id)).toEqual(extras)
    expect(splitQuote(choose(joined, id, 'like'), id).quotes.map((q) => q.choice)).toEqual(['like', 'like', undefined, undefined])
  })

  it.each([
    ['like', 'out', 'like'],
    ['out', 'favourite', 'favourite'],
    [undefined, 'favourite', 'favourite'],
    ['out', undefined, undefined],
    ['out', 'out', 'out'],
  ] as const)('keep the better of two choices (%s, %s: %s), and each its own when split', (first, second, both) => {
    const before = marked(first, second)
    expect(pair(before).quotes[0].choice).toBe(both)
    expect(splitQuote(pair(before), id)).toEqual(before)
  })

  it('split one at a time where three were joined', () => {
    const three = joinQuotes(joined, asOneQuote(joined.quotes[0], c, lines(a, b, c)))
    expect(three.quotes).toHaveLength(2)
    const back = splitQuote(three, quoteId(three.quotes[0]))
    expect(back).toEqual(joined)
    expect(splitQuote(back, quoteId(three.quotes[0]))).toEqual(joined)
  })

  it('leave another quote that says the same alone', () => {
    const twice = pair({ ...extras, quotes: [a, b, a] })
    expect(choose(twice, id, 'out').quotes.map((q) => q.choice)).toEqual(['out', undefined])
  })

  it('are in every file as one, without how they were joined or who plays whom', () => {
    const done = finishChoosing(choose(joined, id, 'favourite'), all)
    expect(text(done).match(/One\./g)).toHaveLength(1)
    expect(asTold(done.quotes[0])).not.toHaveProperty('pieces')
    expect(JSON.stringify(readyToShare({ chronicle: '', extras: joined, condensed: null }, { playerNames: false, transcript: '[PC-Alpha (Player 1)] One.' }))).not.toContain('Player 1')
  })

  it('stay one when Repair finds a piece again, and the saved copy has nothing more', () => {
    expect(appendNovelQuotes(joined.quotes, [b])).toEqual(joined.quotes)
    const changed = changeLines(joined, id, lines(a))
    expect(appendNovelQuotes(changed.quotes, [b])).toEqual(changed.quotes)
    expect(hasMore(extras, joined)).toBe(false)
    expect(changeLines(changed, id, null)).toEqual(joined)
    expect(linesBack(choose(changed, id, 'like'), joined.quotes[0])).toEqual(choose(joined, id, 'like'))
  })

  it('open with pieces changed by hand to something Tomes cannot read', () => {
    for (const pieces of ['x', [a], [a, null]]) {
      const bad = { ...one, pieces } as unknown as Quote
      const [q] = readable({ extras: { ...extras, quotes: [{ ...bad, was: bad }] } }).extras!.quotes
      expect(q.pieces ?? q.was!.pieces).toBeUndefined()
      expect(q.line).toBe(one.line)
    }
  })
})
