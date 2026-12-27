import { describe, expect, it } from 'vitest'
import { applyCuration, formatExtrasForCuration } from './extrasCuration.js'
import { buildMarkdown } from './chronicleMarkdown.js'
import { mainSetSize, quoteSets, readShort, shortForm, shownFirst, withinMainSet, mainSetOf } from './mainQuotes.js'
import { phase4CurateExtras, phase4CurateExtrasLocal } from './prompts.js'
import { readyToShare } from './readyToShare.js'
import { quotesInTableOrder } from './quoteOrder.js'
import type { ExtrasOutput, Quote } from './types.js'

const single = (n: number): Quote => ({ speaker: 'PC-Alpha', line: `Line number ${n}.`, kind: 'funny' })
const long: Quote = {
  speaker: 'PC-Alpha & PC-Beta',
  line: 'flat',
  kind: 'funny',
  context: 'The door is stuck.',
  exchange: ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.', 'Eight.', 'Nine.'].map((line, i) => ({ speaker: i % 2 ? 'PC-Beta' : 'PC-Alpha', line })),
}
const extras = (quotes: Quote[]): ExtrasOutput => ({ quotes, jests: ['A jest.'], gore: [] })

describe('the size of the main set', () => {
  it('is about five for each hour of a transcript, 25 at most, and never none', () => {
    expect(mainSetSize('x'.repeat(160_000))).toBe(10)
    expect(mainSetSize('x'.repeat(400_000))).toBe(25)
    expect(mainSetSize('x'.repeat(900_000))).toBe(25)
    expect(mainSetSize('')).toBe(5)
  })
  it('is not told from the length of a chronicle', () => {
    expect(mainSetSize('short', 'chronicle')).toBe(25)
  })
})

describe('putting quotes in order', () => {
  it('is asked for from five quotes on, and never for more than there are', () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => single(i))
    expect([4, 5, 9, 40].map((n) => mainSetOf(some(n), 25))).toEqual([undefined, 5, 9, 25])
  })
})

describe('the short form', () => {
  it('is one unbroken run, and leaves the quote itself whole', () => {
    const cut = shortForm({ ...long, short: [2, 7] })
    expect(cut.exchange?.map((t) => t.line)).toEqual(['Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'])
    expect(cut.line).toMatch(/^PC-Beta: "Two." .* PC-Alpha: "Seven."$/)
    expect(cut.context).toBe(long.context)
    expect(long.exchange).toHaveLength(9)
  })
  it('never cuts more than a third, and nothing from an exchange that is not long', () => {
    expect([[2, 7], [1, 6], [4, 8], [3, 3]].map((s) => readShort(s, 9))).toEqual([[2, 7], [1, 6], null, null])
    expect([readShort([1, 6], 8), readShort([1, 5], 7)]).toEqual([[1, 6], null])
  })
  it.each([[[0, 7]], [[7, 2]], [[1, 11]], [[1, 8]], [[1.5, 8]], ['2-7'], [[1]], [null]])('is not taken from %j', (raw) => {
    expect(readShort(raw, 9)).toBeNull()
  })
  it('saved wrong by hand shows the whole exchange', () => {
    const q = { ...long, short: [7, 12] as [number, number] }
    expect(shortForm(q)).toBe(q)
  })
})

describe('the last sort', () => {
  const four = extras([single(1), long, single(3), single(4)])

  it('folds what is outside the main set, and deletes only a copy of one it keeps', () => {
    const { extras: out, dropped } = applyCuration(four, '{"keep":["Q1","q2","Q3","J1"],"copies":{"q4":"q3"},"main":["q2","Q3"],"short":{"Q2":[2,7],"Q1":[1,1]}}', 2)
    expect(out.quotes).toEqual([{ ...single(1), more: true }, { ...long, rank: 1, short: [2, 7] }, { ...single(3), rank: 2 }])
    expect(dropped).toBe(1)
  })
  it.each(['{}', 'null', '["Q4"]', '{"Q4":"Q4"}', '{"Q4":"Q9"}', '{"Q4":"Q3","Q3":"Q4"}', '{"Q4":7}', '{"Q1":"Q2"}'])('folds a quote it left out as weak, and one it calls a copy of nothing it keeps: %s', (copies) => {
    const { extras: out, dropped } = applyCuration(four, `{"keep":["Q1","Q2","J1"],"copies":${copies},"main":["Q1","Q2"]}`, 2)
    expect(out.quotes).toEqual([{ ...single(1), rank: 1 }, { ...long, rank: 2 }, { ...single(3), more: true }, { ...single(4), more: true }])
    expect(dropped).toBe(0)
  })
  it('drops a copy even when it is listed in a joke or a scene, but not when it was put first', () => {
    const answer = (main: string[]) =>
      applyCuration(four, JSON.stringify({ keep: ['Q1', 'Q2', 'Q3', 'J1'], copies: { Q4: 'Q3' }, main, jokes: [{ name: 'The goose tax', ids: ['Q3', 'Q4'] }], scenes: [['Q1', 'Q4']] }), 4).extras.quotes
    expect(answer(['Q1', 'Q2'])).toHaveLength(3)
    expect(answer(['Q1', 'Q4'])).toHaveLength(4)
  })
  it('folds nothing when that would fold every quote', () => {
    expect(applyCuration(four, '{"keep":["J1"]}', 4).extras.quotes).toEqual(four.quotes)
  })
  it('keeps a quote it put first and forgot to keep, and takes no more than the size', () => {
    const { extras: out } = applyCuration(four, '{"keep":["Q1"],"main":["Q3","Q4","Q1"]}', 2)
    expect(out.quotes).toEqual([{ ...single(1), more: true }, { ...long, more: true }, { ...single(3), rank: 1 }, { ...single(4), rank: 2 }])
  })
  it.each(['', ',"main":"Q1"', ',"main":[]', ',"main":["Q9","J1"]', ',"main":["Q1"]'])('shows everything it kept when the main set is unusable: {"keep":[…]%s}', (main) => {
    const { extras: out } = applyCuration(four, `{"keep":["Q1","Q2","Q3"]${main}}`, 4)
    expect(out.quotes).toEqual([...four.quotes.slice(0, 3), { ...single(4), more: true }])
  })
  it.each([null, 'x', [], { Q2: 'all' }])('keeps an exchange whole when "short" is %j', (short) => {
    const { extras: out } = applyCuration(four, JSON.stringify({ keep: ['Q2', 'Q3'], main: ['Q2', 'Q1'], short }), 2)
    expect(out.quotes[1]).toEqual({ ...long, rank: 1 })
  })
  it('folds what it was not asked to put first even when all would fit', () => {
    const { extras: out } = applyCuration(four, '{"keep":["Q1","Q2"],"main":["Q3","Q1"]}', 3)
    expect(out.quotes).toEqual([{ ...single(1), rank: 2 }, { ...long, more: true }, { ...single(3), rank: 1 }, { ...single(4), more: true }])
  })
  it('stands when few were worth keeping', () => {
    const many = extras(Array.from({ length: 11 }, (_, i) => single(i)))
    const { extras: out } = applyCuration(many, '{"keep":["Q1","Q2","Q3"],"main":["Q3","Q1"]}', 11)
    expect(out.quotes.map((q) => q.rank ?? q.more)).toEqual([2, true, 1, ...Array(8).fill(true)])
  })
  it('never folds or drops the rest of a scene it put first', () => {
    const { extras: out, scenes } = applyCuration(four, '{"keep":["Q1","Q4"],"main":["Q4","Q1"],"scenes":[["Q1","Q3"]]}', 4)
    expect(out.quotes).toEqual([{ ...single(1), rank: 2 }, { ...long, more: true }, { ...single(3), rank: 3 }, { ...single(4), rank: 1 }])
    expect(scenes).toEqual([[out.quotes[0], out.quotes[2]]])
  })
  it('shows its picks in the order they were said, on the page and in every file, whatever their place', () => {
    const { extras: out } = applyCuration(four, '{"keep":["Q1","Q3","Q4"],"copies":{"Q2":"Q1"},"main":["Q4","Q1"]}', 2)
    expect(out.quotes.map((q) => q.line)).toEqual([single(1).line, single(3).line, single(4).line])
    expect(shownFirst(out).map((q) => q.line)).toEqual([single(1).line, single(4).line])
    const args = { campaign: 'A', sessionNumber: 1, chronicle: 'x', condensed: null, extras: out }
    for (const note of [undefined, 'full' as const]) expect(buildMarkdown(args, { note })).toMatch(/number 1[^]*number 4[^]*More from this session[^]*number 3/)
  })
  it('reads a small letter in "short" as it does everywhere else', () => {
    const { extras: out } = applyCuration(four, '{"keep":["q1","q2","q3"],"main":["q2","q3"],"short":{"q2":[2,7]}}', 2)
    expect(out.quotes[1].short).toEqual([2, 7])
  })
  it.each(['[]', '["Q9"]'])('takes an answer that keeps nothing as unread, whatever it puts first: "keep": %s', (keep) => {
    expect(applyCuration(four, `{"keep":${keep},"main":["Q1","Q2"]}`, 2)).toEqual({ extras: four, dropped: 0, unread: true })
  })
  it('numbers the turns only when it asks for a short form', () => {
    expect(formatExtrasForCuration(extras([long]), true)).toContain('1. PC-Alpha: "One." / 2. PC-Beta: "Two."')
    expect(formatExtrasForCuration(extras([long]))).toContain('PC-Alpha: "One." / PC-Beta: "Two."')
  })
  it.each([phase4CurateExtras, phase4CurateExtrasLocal])('asks for a main set only when told its size', (prompt) => {
    expect(prompt({ entries: 'Q1 x' })).not.toMatch(/main/i)
    expect(prompt({ entries: 'Q1 x', mainSize: 12 })).toContain('put up to 12 Q ids')
  })
})

describe('running jokes', () => {
  const twelve = extras(Array.from({ length: 12 }, (_, i) => single(i + 1)))
  const answer = (jokes: unknown, main = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'Q10']) =>
    applyCuration(twelve, JSON.stringify({ keep: twelve.quotes.map((_, i) => `Q${i + 1}`), main, jokes }), 10).extras.quotes

  it('are shown once under a name, best two first, and leave the main list', () => {
    const { main, jokes, more } = quoteSets({ quotes: answer([{ name: 'The *goose* tax', ids: ['Q9', 'Q2', 'Q5', 'Q99'] }]) })
    expect(jokes).toEqual([{ name: 'The goose tax', others: 1, quotes: [{ ...single(2), joke: 'The goose tax' }, { ...single(9), joke: 'The goose tax' }] }])
    expect(main).toHaveLength(7)
    expect(main.some((q) => q.joke)).toBe(false)
    expect(more.map((q) => q.line)).toEqual(['Line number 5.', 'Line number 11.', 'Line number 12.'])
  })
  it.each([
    ['one quote', [{ name: 'Once', ids: ['Q1'] }]],
    ['no name', [{ ids: ['Q1', 'Q2'] }]],
    ['a name as long as a story', [{ name: 'x'.repeat(61), ids: ['Q1', 'Q2'] }]],
    ['no list', 'geese'],
    ['nothing readable', [null, 4]],
  ])('are not made of %s, and the main set stands', (_what, jokes) => {
    const sets = quoteSets({ quotes: answer(jokes) })
    expect(sets.jokes).toEqual([])
    expect(sets.main).toHaveLength(10)
  })
  it('share no quote, and no more of them than there is room for', () => {
    const { jokes } = quoteSets({ quotes: answer([
      { name: 'A', ids: ['Q1', 'Q2'] }, { name: 'B', ids: ['Q2', 'Q3'] }, { name: 'C', ids: ['Q2', 'Q4', 'Q5'] }, { name: 'D', ids: ['Q7', 'Q8'] },
    ]) })
    expect(jokes.map((j) => [j.name, j.quotes.length])).toEqual([['A', 2], ['C', 2]])
  })
  it('alone are no main set', () => {
    expect(answer([{ name: 'A', ids: ['Q1', 'Q2'] }, { name: 'B', ids: ['Q3', 'Q4'] }], []).some((q) => q.more || q.joke)).toBe(false)
  })
  it('are named without a player', () => {
    const quotes = [{ speaker: 'PC-Alpha (Player 1)', line: 'Hm.', joke: 'PC-Alpha (Player 1) counts geese' }]
    const shared = readyToShare({ chronicle: '', condensed: null, extras: extras(quotes) }, { playerNames: false })
    expect(shared.extras?.quotes[0].joke).toBe('PC-Alpha counts geese')
  })
  it('have a heading in a file and a note', () => {
    const args = { campaign: 'A', sessionNumber: 1, chronicle: 'x', condensed: null, extras: extras([single(1), { ...single(2), joke: 'The goose tax' }]) }
    for (const note of [undefined, 'full' as const]) {
      expect(buildMarkdown(args, { note })).toContain('\n\n### Running jokes\n\n#### The goose tax\n- **PC-Alpha:** "Line number 2."')
    }
  })
})

describe('quotes added after the sort', () => {
  const [a, b, c] = [single(1), single(2), single(3)]
  const folded = (q: Quote) => ({ ...q, more: true as const })
  it('take the places of the weakest, which are folded, and never make the set longer', () => {
    const cut: Quote = { ...long, short: [2, 7] }
    expect(withinMainSet([a, cut, b, c], new Set([b, c]), 2, [cut])).toEqual([a, folded(long), b, folded(c)])
  })
  it('get a fifth of the set where the sort stopped early, however many laughs there were', () => {
    const [d, e] = [folded(single(4)), { ...single(5), rank: 1 }]
    expect(withinMainSet([a, b, c, d, e], new Set([a, b, c]), 10, [])).toEqual([a, b, folded(c), d, e])
    expect(withinMainSet([a, b, c, d, e], new Set([b, c]), 10, [])).toEqual([a, b, folded(c), d, e])
  })
  it('take free places first', () => {
    expect(withinMainSet([a, b, c], new Set([b, c]), 3, [a])).toEqual([a, b, c])
  })
  it('are folded past the size where nobody said which are weakest', () => {
    expect(withinMainSet([a, b, c], new Set([b, c]), 2, [])).toEqual([a, b, folded(c)])
  })
  it('show where everything shows', () => {
    expect(withinMainSet([a, b, c], new Set([c]), 1, [])).toEqual([a, b, c])
  })
  it('never replace a running joke, the best quote, or more than a fifth', () => {
    const ten = extras(Array.from({ length: 13 }, (_, i) => single(i + 1)))
    const ids = ten.quotes.map((_, i) => `Q${i + 1}`)
    const sort = (main: string[]) => applyCuration(ten, JSON.stringify({ keep: ids, main, jokes: [{ name: 'The goose tax', ids: ['Q1', 'Q2'] }] }), 10).weakest
    expect(sort(ids.slice(2))?.map((q) => q.line)).toEqual([single(10).line, single(9).line])
    expect(sort(['Q3'])).toBeUndefined()
  })
  it('bring a folded quote they belong with into the main set', () => {
    const source = '[PC-Alpha] The lantern is out again.\n[PC-Beta] You blew on it.'
    const first: Quote = { speaker: 'PC-Alpha', line: 'The lantern is out again.', kind: 'funny', more: true }
    const next: Quote = { speaker: 'PC-Beta', line: 'You blew on it.', kind: 'funny' }
    const [joined, ...others] = quotesInTableOrder([first, next], source)
    expect(others).toEqual([])
    expect(joined).not.toHaveProperty('more')
    expect(quotesInTableOrder([first, { ...next, more: true }], source)[0].more).toBe(true)
  })
  it('have the better place of the two when they are joined', () => {
    const source = '[PC-Alpha] The lantern is out again.\n[PC-Beta] You blew on it.'
    const [q] = quotesInTableOrder([{ speaker: 'PC-Alpha', line: 'The lantern is out again.', kind: 'funny', rank: 7 }, { speaker: 'PC-Beta', line: 'You blew on it.', kind: 'funny', rank: 3 }], source)
    expect(q.rank).toBe(3)
  })
})

describe('in a file', () => {
  const quotes: Quote[] = [{ ...long, short: [2, 7] }, { ...single(8), more: true }]
  const args = { campaign: 'A', sessionNumber: 1, chronicle: 'x', condensed: null, extras: { quotes, jests: [], gore: [] } }

  it('the main set comes first in its short form, and the rest after it', () => {
    expect(quoteSets({ quotes }).main).toHaveLength(1)
    expect(buildMarkdown(args).split('## Quotes')[1]).toBe(
      '\n- **PC-Alpha & PC-Beta** — _The door is stuck._\n  - **PC-Beta:** "Two."\n  - **PC-Alpha:** "Three."\n  - **PC-Beta:** "Four."\n  - **PC-Alpha:** "Five."\n  - **PC-Beta:** "Six."\n  - **PC-Alpha:** "Seven."\n\n### More from this session\n- **PC-Alpha:** "Line number 8."'.replace('PC-Alpha & PC-Beta', 'PC-Beta & PC-Alpha'),
    )
  })
  it('a note folds the rest', () => {
    expect(buildMarkdown(args, { note: 'short' })).toContain('\n\n> [!quote]- More from this session (1)\n> - **PC-Alpha:** "Line number 8."')
  })
})
