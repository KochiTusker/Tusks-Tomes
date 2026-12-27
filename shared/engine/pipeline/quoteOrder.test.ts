import { describe, expect, it } from 'vitest'
import type { Quote } from './types.js'
import { quotesInTableOrder, scenesAsOne } from './quoteOrder.js'
import { normalizeQuote, normalizeQuotes, normalizeTurns, quoteToPlainText, withSavedQuotes } from './quotes.js'
import { shortForm } from './mainQuotes.js'
import { buildMarkdown } from './chronicleMarkdown.js'
import { applyCuration } from './extrasCuration.js'

const SAID: Array<[string, string]> = [
  ['PC-Alpha', 'Who ate the last pie?'],
  ['PC-Beta', 'It was a small pie.'],
  ['PC-Alpha', 'It was my small pie.'],
  ['DM', 'The dog looks away.'],
  ['PC-Beta', 'No.'],
  ['DM', 'The bridge groans under you.'],
  ['PC-Alpha', 'We should run.'],
  ['PC-Beta', 'No.'],
]
const SOURCE = SAID.map(([who, line]) => `[${who}] ${line}`).join('\n')
const turn = (i: number) => ({ speaker: SAID[i][0], line: SAID[i][1] })
const q = (...lines: number[]): Quote =>
  normalizeQuote(lines.length > 1 ? { kind: 'funny', exchange: lines.map(turn) } : { kind: 'funny', ...turn(lines[0]) })!
const said = (quotes: Quote[]) => quotes.map((x) => x.exchange?.map((t) => t.line) ?? [x.line])
const order = (...quotes: Quote[]) => said(quotesInTableOrder(quotes, SOURCE))
const lines = (...groups: number[][]) => groups.map((g) => g.map((i) => SAID[i][1]))

describe('quotes in table order', () => {
  it('joins the pieces of one back-and-forth, in the order they were said', () => {
    expect(order(q(6), q(2), q(0), q(1))).toEqual(lines([0, 1, 2], [6]))
  })
  it('drops a piece already in a fuller entry, however it is punctuated', () => {
    const piece = { ...q(1), line: 'a small pie' }
    expect(order(q(0, 1, 2), piece)).toEqual(lines([0, 1, 2]))
  })
  it('keeps how each line was said, one setting, and narration apart from speech', () => {
    const source = '[PC-Alpha] I lean in and say, run while you can.\n[PC-Beta] He runs.'
    const told: Quote = { speaker: 'PC-Alpha', line: 'I lean in and say,', how: 'narrated', kind: 'dark', context: 'The thief is cornered.' }
    const spoken: Quote = { speaker: 'PC-Alpha', line: 'run while you can.', kind: 'dark', context: 'PC-Alpha threatens the thief.' }
    expect(quotesInTableOrder([spoken, told], source)).toMatchObject([
      { context: 'The thief is cornered.', exchange: [{ line: 'I lean in and say,', how: 'narrated' }, { line: 'run while you can.' }] },
    ])
    expect(quotesInTableOrder([{ ...told, line: 'I lean in' }, { ...told, line: 'and say,' }], source)).toMatchObject([{ line: 'I lean in and say,', how: 'narrated' }])
  })
  it('takes the copy that says how a line was said, whichever comes first', () => {
    const source = '[PC-Alpha] I lean in and say, run while you can.\n[PC-Beta] He runs.'
    const whole: Quote = { speaker: 'PC-Alpha', line: 'I lean in and say, run while you can.', kind: 'dark' }
    const halves = normalizeQuote({ kind: 'dark', exchange: [{ speaker: 'PC-Alpha (Player 1)', line: 'I lean in and say,', how: 'narrated' }, { speaker: 'PC-Alpha', line: 'run while you can.' }] })!
    const beta: Quote = { speaker: 'PC-Beta', line: 'He runs.', kind: 'dark' }
    for (const quotes of [[whole, halves], [halves, whole]]) {
      expect(quotesInTableOrder(quotes, source)).toMatchObject([{ speaker: 'PC-Alpha (Player 1)', exchange: halves.exchange!.map(({ line, how }) => (how ? { line, how } : { line })) }])
    }
    for (const quotes of [[beta, { ...beta, how: 'narrated' as const }], [{ ...beta, how: 'narrated' as const }, beta]]) {
      expect(quotesInTableOrder(quotes, source)).toMatchObject([{ line: 'He runs.', how: 'narrated' }])
    }
    // Only the narrated half is known, so the whole line can't stand for it.
    expect(quotesInTableOrder([whole, { ...whole, line: 'I lean in and say,', how: 'narrated' }], source)).toHaveLength(2)
  })
  it('keeps two whole bits apart that only stand side by side, and joins a line and its answer', () => {
    const talk = Array.from({ length: 6 }, (_, i) => ({ speaker: i % 2 ? 'PC-Beta' : 'PC-Alpha', line: `Goose number ${i} is mine.` }))
    const source = talk.map((x) => `[${x.speaker}] ${x.line}`).join('\n')
    const bit = (from: number, to: number) => normalizeQuote({ kind: 'funny', exchange: talk.slice(from, to) })!
    expect(quotesInTableOrder([bit(0, 3), bit(3, 6)], source)).toEqual([bit(0, 3), bit(3, 6)])
    expect(quotesInTableOrder([bit(0, 4), bit(4, 6)], source)).toEqual([bit(0, 6)])
    // One person's lines in a row are one turn, before they are put together and after.
    const alone = talk.map((x, i) => (i < 3 ? { ...x, speaker: 'PC-Alpha' } : x))
    const told = alone.map((x) => `[${x.speaker}] ${x.line}`).join('\n')
    const once = quotesInTableOrder([normalizeQuote({ kind: 'funny', exchange: alone.slice(0, 3) })!, bit(3, 6)], told)
    expect(once).toHaveLength(1)
    expect(quotesInTableOrder(once, told)).toEqual(once)
  })
  it('joins two entries that share a line', () => {
    expect(order(q(0, 1), q(1, 2))).toEqual(lines([0, 1, 2]))
  })
  it('leaves two moments apart when something was said between them', () => {
    expect(order(q(2), q(5))).toEqual(lines([2], [5]))
  })
  it('leaves a line said more than once where the model put it, unjoined', () => {
    expect(order(q(6), q(4))).toEqual(lines([6], [4]))
  })
  it('keeps a quote it cannot find', () => {
    const odd = { speaker: 'PC-Alpha', line: 'Never said this.', kind: 'dark' as const }
    expect(quotesInTableOrder([q(6), odd, q(0)], SOURCE)).toEqual([q(0), q(6), odd])
  })
  it('joins what one person said in one breath into one line', () => {
    const out = quotesInTableOrder([q(0), { ...q(0), line: 'Who ate' }], SOURCE)
    expect(out).toEqual([q(0)])
    const halves = [{ ...q(0), line: 'the last pie?' }, { ...q(0), line: 'Who ate' }]
    expect(quotesInTableOrder(halves, SOURCE)).toEqual([{ ...q(0), line: 'Who ate the last pie?' }])
  })
  it('keeps an interruption', () => {
    const source = '[PC-Alpha] I think we should\n[PC-Beta] Absolutely not!\n[PC-Alpha] burn the whole tavern down.'
    const quotes = [{ speaker: 'PC-Alpha', line: 'I think we should burn the whole tavern down.' }, { speaker: 'PC-Beta', line: 'Absolutely not!' }]
    expect(said(quotesInTableOrder(quotes, source)).flat()).toEqual(quotes.map((x) => x.line))
  })
  it('joins nothing on a reply that could be another', () => {
    const table = [['PC-Alpha', 'Who ate it?'], ['PC-Beta', 'No idea, honestly.'], ['PC-Alpha', 'Was it you?'], ['PC-Beta', 'No.']]
    const [who, idea, you, no] = table.map(([speaker, line]) => ({ speaker, line }))
    const quotes = [normalizeQuote({ exchange: [you, idea] })!, normalizeQuote({ exchange: [who, no] })!]
    const out = quotesInTableOrder(quotes, table.map(([s, l]) => `[${s}] ${l}`).join('\n'))
    expect(said(out).flat().sort()).toEqual([who, idea, you, no].map((t) => t.line).sort())
  })
  it('keeps both people where the source names nobody', () => {
    const quotes = [{ speaker: 'PC-Alpha', line: 'the pie is mine now' }, { speaker: 'PC-Beta', line: 'mine now' }]
    expect(quotesInTableOrder(quotes, 'the pie is mine now and more')).toEqual(quotes)
  })
  it('leaves a dark line beside a funny one on its own', () => {
    expect(quotesInTableOrder([{ ...q(1), kind: 'dark' }, q(0)], SOURCE)).toHaveLength(2)
  })
  it('does not have somebody talk to themselves', () => {
    const halves = [{ ...q(0), line: 'Who ate' }, { ...q(0), speaker: 'PC-Alpha (Player 1)', line: 'the last pie?' }]
    const source = SOURCE.replaceAll('[PC-Alpha]', '[PC-Alpha (Player 1)]')
    expect(quotesInTableOrder(halves, source)).toMatchObject([{ speaker: 'PC-Alpha', line: 'Who ate the last pie?' }])
  })
  it('does not take two people for one when only their brackets differ', () => {
    for (const [a, b] of [['DM (Guard)', 'DM (Cook)'], ['(PC-Alpha)', '(DM)']]) {
      const said = [{ speaker: a, line: 'Who goes there?', kind: 'funny' as const }, { speaker: b, line: 'Only the soup.', kind: 'funny' as const }]
      const [quote] = quotesInTableOrder(said, [[a, 'Who goes there?'], [b, 'Only the soup.']].map(([who, line]) => (who.startsWith('(') ? `${who} ${line}` : `[${who}] ${line}`)).join('\n'))
      expect(quote.exchange?.map((t) => t.speaker)).toEqual([a, b])
    }
  })
  it('keeps the words around a moment, and the kind of the fuller entry', () => {
    const out = quotesInTableOrder([{ ...q(1), kind: 'dark', context: 'At the inn.' }, { ...q(0, 1, 2), kind: 'stupid' }], SOURCE)
    expect(out).toMatchObject([{ kind: 'stupid', context: 'At the inn.', speaker: 'PC-Alpha & PC-Beta' }])
  })

  it('never loses a quoted word, whatever the pieces', () => {
    const words = 'ash bell crow door elm fox gate hill ink jar keel loom'.split(' ')
    let seed = 7
    const pick = (n: number) => (seed = (seed * 16807) % 2147483647) % n
    for (let round = 0; round < 300; round++) {
      const table = Array.from({ length: 30 }, () => ({ speaker: ['PC-Alpha', 'PC-Beta', 'DM'][pick(3)], line: Array.from({ length: 1 + pick(6) }, () => words[pick(12)]).join(' ') }))
      const source = table.map((t) => `[${t.speaker}] ${t.line}`).join('\n')
      const quotes = Array.from({ length: 12 }, () => {
        const from = pick(28)
        return normalizeQuote({ kind: 'funny', exchange: table.slice(from, from + 1 + pick(4)) })!
      })
      const kept = quotesInTableOrder(quotes, source).map((x) => ` ${(x.exchange ?? [x]).map((t) => t.line).join(' ')} `)
      for (const x of quotes) for (const t of x.exchange ?? [x]) expect(kept.some((k) => k.includes(` ${t.line} `))).toBe(true)
    }
  })
})

describe('one scene in pieces', () => {
  const one = (quotes: Quote[], ...scenes: number[][]) => scenesAsOne(quotes, scenes.map((s) => s.map((i) => quotes[i])), SOURCE)

  it('is one quote, marked where lines are left out', () => {
    const [joined, ...others] = one([{ ...q(0, 1), rank: 4 }, { ...q(5, 6), more: true }], [0, 1])
    expect(others).toEqual([])
    expect(joined.exchange).toEqual([turn(0), turn(1), { ...turn(5), gap: true }, turn(6)])
    expect([joined.rank, joined.more]).toEqual([4, undefined])
    expect(quoteToPlainText(joined)).toBe('PC-Alpha: "Who ate the last pie?" / PC-Beta: "It was a small pie." / … / DM: "The bridge groans under you." / PC-Alpha: "We should run."')
    expect(buildMarkdown({ campaign: 'A', sessionNumber: 1, chronicle: 'x', condensed: null, extras: { quotes: [joined], jests: [], gore: [] } })).toContain('small pie."\n  - …\n  - **DM:**')
    expect(normalizeTurns(joined.exchange)).toEqual(joined.exchange)
  })
  it('opens with the setting of its first piece', () => {
    const [joined] = one([{ ...q(0, 1), context: 'At supper.' }, { ...q(4, 5, 6), context: 'On the bridge.' }], [0, 1])
    expect(joined.context).toBe('At supper.')
  })
  it('of one person keeps its two sides apart', () => {
    const [joined] = one([q(0), q(6)], [0, 1])
    expect(joined.speaker).toBe('PC-Alpha')
    expect(quoteToPlainText(joined)).toBe('PC-Alpha: "Who ate the last pie?" / … / PC-Alpha: "We should run."')
  })
  it('has no mark where nothing is left out, and three pieces can be one', () => {
    const [joined, ...others] = one([q(0), q(1, 2), q(5, 6)], [0, 1, 2])
    expect(others).toEqual([])
    expect(joined.exchange?.map((t) => t.gap)).toEqual([undefined, undefined, undefined, true, undefined])
  })
  it('stays apart when far away, too long together, in two jokes, or in no known place', () => {
    const far = [['PC-Alpha', 'Pie one.'], ['DM', 'word '.repeat(500)], ['PC-Alpha', 'Pie two.']].map(([who, line]) => `[${who}] ${line}`).join('\n')
    const [a, b] = ['Pie one.', 'Pie two.'].map((line): Quote => ({ speaker: 'PC-Alpha', line, kind: 'funny' }))
    expect(scenesAsOne([a, b], [[a, b]], far)).toEqual([a, b])
    const long = Array.from({ length: 72 }, (_, i) => ({ speaker: i % 2 ? 'PC-Alpha' : 'PC-Beta', line: `Pie number ${i}.` }))
    const [c, d] = [long.slice(0, 32), long.slice(34, 66)].map((exchange) => normalizeQuote({ kind: 'funny', exchange })!)
    expect(scenesAsOne([c, d], [[c, d]], long.map((t) => `[${t.speaker}] ${t.line}`).join('\n'))).toEqual([c, d])
    for (const other of [{ ...q(6), joke: 'Running' }, q(7)]) expect(one([q(0, 1), other], [0, 1])).toHaveLength(2)
  })
  it('keeps a short form that leaves the gap in', () => {
    const talk = Array.from({ length: 12 }, (_, i) => ({ speaker: i % 2 ? 'PC-Beta' : 'PC-Alpha', line: `Goose number ${i} is mine.` }))
    const bit = (from: number, to: number) => normalizeQuote({ kind: 'funny', exchange: talk.slice(from, to) })!
    const [a, b] = [{ ...bit(0, 3), short: [3, 3] as [number, number] }, bit(5, 11)]
    const [joined] = scenesAsOne([a, b], [[a, b]], talk.map((x) => `[${x.speaker}] ${x.line}`).join('\n'))
    expect(joined.short).toEqual([3, 9])
    expect(shortForm(joined).exchange?.slice(0, 2)).toEqual([talk[2], { ...talk[5], gap: true }])
    expect(shortForm({ ...joined, short: [4, 9] }).exchange?.[0]).toEqual(talk[5])
  })
  it('loses the mark on the side a later find fills', () => {
    const [joined] = one([q(0, 1), q(5, 6)], [0, 1])
    const [filled] = quotesInTableOrder([joined, q(1, 2)], SOURCE)
    expect(filled.exchange?.map((t) => [t.line, t.gap === true])).toEqual([[SAID[0][1], false], [SAID[1][1], false], [SAID[2][1], false], [SAID[5][1], true], [SAID[6][1], false]])
  })
  it('is what the last sort calls one, and all of it is kept', () => {
    const quotes = [q(0), q(1), q(5), q(6), q(2)]
    const answer = (scenes: unknown) => applyCuration({ quotes, jests: [], gore: [] }, JSON.stringify({ keep: ['Q1', 'Q2', 'Q3'], main: ['Q1', 'Q2', 'Q3'], scenes }), 5).scenes
    expect(answer([['Q1', 'q3', 'Q4'], ['Q2'], 'Q1', null])?.map((s) => s.map((x) => x.line))).toEqual([[SAID[0][1], SAID[5][1], SAID[6][1]]])
    expect(answer(undefined)).toEqual([])
  })
})

describe('a run that went on after a stop', () => {
  const evening = Array.from({ length: 20 }, (_, i) => ({ speaker: i % 2 ? 'PC-Beta' : 'PC-Alpha', line: i === 9 ? 'Hmm.' : `Goat number ${i} is on the boat.` }))
  const source = evening.map((t) => `[${t.speaker}] ${t.line}`).join('\n')
  const lines = (from: number, to: number) => normalizeQuotes([{ kind: 'funny', exchange: evening.slice(from, to) }])

  it('has the whole of a scene that was picked on both sides of the stop', () => {
    const [whole, ...more] = quotesInTableOrder(withSavedQuotes(lines(3, 12), lines(7, 18)), source)
    expect(more).toEqual([])
    expect(whole.exchange).toEqual(evening.slice(3, 18))
  })
  it('has a scene once when one side has all of it', () => {
    expect(withSavedQuotes(lines(3, 12), lines(3, 18))).toEqual(lines(3, 18))
    expect(withSavedQuotes(lines(3, 18), lines(3, 12))).toEqual(lines(3, 18))
  })
})
