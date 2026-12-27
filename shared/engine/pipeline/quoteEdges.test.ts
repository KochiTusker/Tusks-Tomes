import { describe, expect, it } from 'vitest'
import type { Quote, QuoteTurn } from './types.js'
import { quotesInTableOrder } from './quoteOrder.js'
import { normalizeQuote } from './quotes.js'

const SAID: Array<[string, string]> = [
  ['DM', 'The goose blocks the bridge.'],
  ['PC-Alpha', 'Right. I would like to offer the goose'],
  ['PC-Alpha', 'my second best hat, and if it says no'],
  ['PC-Beta', 'It will.'],
  ['DM', 'It hisses.'],
  ['PC-Alpha', 'then I put the hat on myself'],
  ['PC-Alpha', 'and walk past with dignity. Who is next?'],
  ['PC-Beta', 'I follow the hat.'],
  ['DM', 'Roll for dignity.'],
]
const source = (said: Array<[string, string]>) => said.map(([who, line]) => `[${who}] ${line}`).join('\n\n')
const t = (speaker: string, line: string, how?: QuoteTurn['how']): QuoteTurn => ({ speaker, line, ...(how && { how }) })
const quote = (...turns: QuoteTurn[]): Quote => normalizeQuote({ kind: 'funny', ...(turns.length > 1 ? { exchange: turns } : turns[0]) })!
const turns = (q: Quote): QuoteTurn[] => q.exchange ?? [t(q.speaker, q.line, q.how)]
const read = (q: Quote, said = SAID) => quotesInTableOrder([q], source(said)).map(turns)

const SENTENCE = 'I would like to offer the goose my second best hat, and if it says no then I put the hat on myself and walk past with dignity.'

describe('the edges of a quote', () => {
  it('starts and ends on whole sentences, however few of its lines were picked', () => {
    expect(read(quote(t('PC-Alpha', 'my second best hat, and if it says no')))).toEqual([[t('PC-Alpha', SENTENCE)]])
  })
  it('puts the rest of a sentence after the answer that cut into it', () => {
    expect(read(quote(t('PC-Alpha', 'my second best hat, and if it says no'), t('PC-Beta', 'It will.')))).toEqual([
      [t('PC-Alpha', 'I would like to offer the goose my second best hat, and if it says no'), t('PC-Beta', 'It will.'), t('PC-Alpha', 'then I put the hat on myself and walk past with dignity.')],
    ])
  })
  it('shows "…" where many lines of others are left out inside a sentence, and only when it plainly goes on', () => {
    const chatter = (n: number): typeof SAID => Array.from({ length: n }, (_, i) => ['PC-Beta', `Is number ${i} my turn?`])
    const said = (n: number, rest: string): typeof SAID => [['DM', 'Who woke the goat?'], ['PC-Alpha', "It wasn't me who woke the goat"], ...chatter(n), ['PC-Alpha', rest], ['DM', 'It was.']]
    const [start, end] = [t('PC-Alpha', "It wasn't me who woke the goat"), t('PC-Alpha', 'it was the goat.')]
    for (const picked of [start, end]) {
      const once = quotesInTableOrder([quote(picked)], source(said(6, end.line)))
      expect(once.map(turns)).toEqual([[start, { ...end, gap: true }]])
      expect(quotesInTableOrder(once, source(said(6, end.line)))).toEqual(once)
    }
    expect(read(quote(start), said(2, end.line))).toEqual([[t('PC-Alpha', `${start.line} ${end.line}`)]])
    for (const other of [said(9, end.line), said(6, 'and I go to bed.'), said(6, 'I go to bed.')]) expect(read(quote(start), other)).toEqual([[start]])
  })
  it('joins what touches before it completes a sentence, so nothing is shown twice', () => {
    const cut: typeof SAID = [['PC-Alpha', 'I offer the goose my hat, and if it says no'], ['PC-Beta', 'It will.'], ['PC-Alpha', 'then I walk past with dignity.'], ['DM', 'Roll for dignity.']]
    const all = cut.map(([who, line]) => t(who, line))
    for (const [a, b, whole] of [
      [[0], [1, 2], 3],
      [[0, 1], [2, 3], 4],
      [[0], [1], 3],
    ] as const) {
      const said = quotesInTableOrder([quote(...a.map((i) => all[i])), quote(...b.map((i) => all[i]))], source(cut))
      expect(said.map(turns)).toEqual([all.slice(0, whole)])
    }
    const kinds = quotesInTableOrder([quote(all[0]), { ...quote(all[2]), kind: 'dark' }], source(cut))
    expect(kinds.map(turns)).toEqual([[all[0]], [all[2]]])
  })
  it("adds nothing of the DM's to what a character of theirs says, and no speech to what was narrated", () => {
    const king: typeof SAID = [['DM', 'The goblin king leans over the table and'], ['DM', 'says you will all pay for this. Then he coughs.'], ['PC-Beta', 'Nice.']]
    for (const line of ['you will all pay for this.', 'says you will all pay for this.']) for (const who of ['Goblin King', 'Goblin King (DM)']) expect(read(quote(t(who, line)), king)).toEqual([[t(who, line)]])
    const said: typeof SAID = [['PC-Alpha', 'I lean in and say,'], ['PC-Alpha', 'run while you can.'], ['DM', 'It runs.']]
    for (const one of [t('PC-Alpha', 'I lean in and say,', 'narrated'), t('PC-Alpha', 'run while you can.')]) expect(read(quote(one), said)).toEqual([[one]])
  })
  it('adds a line once, and none that another quote has, even where the model tidied that one', () => {
    const coat: typeof SAID = [['PC-Alpha', 'I would like to buy the goose a hat'], ['PC-Alpha', 'and a small coat'], ['PC-Beta', 'Why?'], ['PC-Alpha', 'because he looks cold.']]
    const [hat, small, why, cold] = coat.map(([who, line]) => t(who, line))
    expect(read(quote(hat, why, cold), coat)).toEqual([[t('PC-Alpha', `${hat.line} ${small.line}`), why, cold]])
    const winter: typeof SAID = [['PC-Alpha', 'I want to give that big goose'], ['PC-Alpha', 'a very small hat for the winter.'], ['PC-Beta', 'He would love the the hat a lot.']]
    const [give, forWinter] = winter.map(([who, line]) => t(who, line))
    const both = [quote(give), quote(forWinter, t('PC-Beta', 'He would love the hat a lot.'))]
    expect(quotesInTableOrder(both, source(winter))).toEqual(both)
  })
  it.each([
    ['The goose is so', 1, 'I got a 14.'],
    ['The goose is my', 2, 'but wait, how much is the hat?'],
    ['Well,', 2, 'The door is open.'],
    ['I love that goose', 0, 'Can I roll insight?'],
    ['I would like to tell', 0, 'you to go and f*** yourself.'],
  ])('leaves "%s" alone when %i lines later comes "%s"', (start, between, next) => {
    const said: typeof SAID = [['PC-Alpha', start], ...Array.from({ length: between }, (): [string, string] => ['PC-Beta', 'Loud.']), ['PC-Alpha', next], ['DM', 'Right.']]
    expect(read(quote(t('PC-Alpha', start)), said)).toEqual([[t('PC-Alpha', start)]])
  })
  it('does not take "Mr." for the end of a sentence', () => {
    const said: typeof SAID = [['PC-Alpha', 'I would like to send'], ['PC-Alpha', 'for Mr. Goose at the door. Is that wrong?'], ['DM', 'Yes.']]
    expect(read(quote(t('PC-Alpha', 'I would like to send')), said)).toEqual([[t('PC-Alpha', 'I would like to send for Mr. Goose at the door.')]])
  })
  it('changes nothing the second time', () => {
    for (const q of [quote(t('PC-Alpha', 'then I put the hat on myself')), quote(t('PC-Beta', 'It will.'), t('PC-Alpha', 'then I put the hat on myself'))]) {
      const once = quotesInTableOrder([q], source(SAID))
      expect(once).not.toEqual([q])
      expect(quotesInTableOrder(once, source(SAID))).toEqual(once)
    }
  })
  it('leaves a quote of whole sentences as it is, and a line cut on purpose', () => {
    for (const q of [quote(t('PC-Beta', 'I follow the hat.')), quote(t('PC-Alpha', 'Who is next?'), t('PC-Beta', 'I follow the hat.'))]) expect(read(q)).toEqual([turns(q)])
    const said: typeof SAID = [['PC-Alpha', 'I lean in and say, run while you can.'], ['DM', 'It runs.']]
    expect(read(quote(t('PC-Alpha', 'run while you can.')), said)).toEqual([[t('PC-Alpha', 'run while you can.')]])
  })
  it('keeps how a line was said for the rest of its sentence', () => {
    const said: typeof SAID = [['PC-Alpha', 'I kneel and'], ['PC-Alpha', 'kiss the goose.']]
    expect(read(quote(t('PC-Alpha', 'kiss the goose.', 'narrated')), said)).toEqual([[t('PC-Alpha', 'I kneel and kiss the goose.', 'narrated')]])
  })
  it('does not take a new sentence for the rest of an old one', () => {
    const said: typeof SAID = [['PC-Alpha', 'The goose is so'], ['PC-Beta', 'Loud.'], ['PC-Alpha', 'Anyway, we leave.'], ['DM', 'You do.']]
    const q = quote(t('PC-Alpha', 'The goose is so'), t('PC-Beta', 'Loud.'))
    expect(read(q, said)).toEqual([turns(q)])
  })
  it('stretches nothing in captions without full stops, or a sentence that never ends', () => {
    const bare = SAID.map(([who, line]): [string, string] => [who, line.replace(/[.?]/g, '')])
    const q = quote(t('PC-Alpha', 'my second best hat, and if it says no'))
    expect(read(q, bare)).toEqual([turns(q)])
    const ramble: typeof SAID = Array.from({ length: 20 }, (_, i) => ['PC-Alpha', `and another thing about the goose number ${i}`])
    const said = [...SAID.slice(0, 1), ...SAID.slice(7), ...SAID.slice(7), ...SAID.slice(7), ...SAID.slice(7), ...SAID.slice(7), ...ramble]
    const middle = quote(t('PC-Alpha', 'and another thing about the goose number 10'))
    expect(read(middle, said)).toEqual([turns(middle)])
  })
  it('names a person as the quote does', () => {
    const said = SAID.map(([who, line]): [string, string] => [who === 'PC-Alpha' ? 'PC-Alpha (Player 1)' : who, line])
    expect(read(quote(t('PC-Alpha', 'then I put the hat on myself')), said)).toEqual([[t('PC-Alpha', SENTENCE)]])
  })
  it('completes a line the model tidied, but only with what comes straight after it', () => {
    const said: typeof SAID = [['DM', 'The goose stares.'], ['PC-Alpha', 'So the the goose and I have an understanding'], ['PC-Alpha', 'about bread.'], ['PC-Beta', 'Since when?'], ['DM', 'It nods.']]
    const tidied = quote(t('PC-Alpha', 'So the goose and I have an understanding'), t('PC-Beta', 'Since when?'))
    expect(read(tidied, said)).toEqual([[t('PC-Alpha', 'So the goose and I have an understanding about bread.'), t('PC-Beta', 'Since when?')]])
    const interrupted = [...said.slice(0, 2), said[3], ...said.slice(2, 3), said[4]]
    expect(read(tidied, interrupted)).toEqual([turns(tidied)])
  })
  it('does not say a thing twice that another tidied line has', () => {
    const said: typeof SAID = [['PC-Alpha', 'So the the goose and I have an understanding'], ['PC-Alpha', 'about bread and and also cheese.'], ['PC-Beta', 'Since when?']]
    const q = quote(t('PC-Alpha', 'So the goose and I have an understanding'), t('PC-Alpha', 'about bread and also cheese.', 'table'))
    expect(read(q, said)).toEqual([turns(q)])
  })
  it('forgets a short form that no longer counts the same lines', () => {
    const q: Quote = { ...quote(t('PC-Alpha', 'my second best hat, and if it says no'), t('PC-Beta', 'It will.'), t('DM', 'It hisses.')), short: [1, 1] }
    expect(quotesInTableOrder([q], source(SAID))[0]).not.toHaveProperty('short')
  })
})
