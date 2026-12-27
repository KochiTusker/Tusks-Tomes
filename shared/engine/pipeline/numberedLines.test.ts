import { describe, expect, it } from 'vitest'
import { extrasMargins } from './extrasContext.js'
import { numberLines } from './numberedLines.js'
import { stretchOf } from './wholeAnswer.js'
import { normalizeQuotes, shownQuote } from './quotes.js'

const FIRST = ['[PC-Alpha (Player 1)] We should sell the boat.', '[DM (Player 2)] Which boat?', '[PC-Alpha (Player 1)] The one', '[PC-Alpha (Player 1)] we came in.', '[PC-Beta] Pass the crisps.']
const SECOND = ['[PC-Beta] That was a church.', '[DM (Player 2)] I will buy it, says the priest.', '[PC-Alpha (Player 1)] I shake his hand.', '[PC-Beta] No.', '[PC-Beta] No.', '[DM (Player 2)] Sold!']
const number = () => numberLines([FIRST.join('\n'), SECOND.join('\n')])!
const lines = number()
const quotes = (...picks: object[]) => normalizeQuotes((number().spokenIn({ quotes: picks }) as { quotes: unknown }).quotes)
const shown = (...picks: object[]) => quotes(...picks).map((q) => shownQuote(q).map((l) => `${l.gap ? '… ' : ''}${l.who}: ${l.words}`))

describe('the lines of a transcript with numbers', () => {
  it('count on from part to part, in front of the label', () => {
    expect(lines.parts[0].split('\n')[4]).toBe('5. [PC-Beta] Pass the crisps.')
    expect(lines.parts[1].split('\n')[0]).toBe('6. [PC-Beta] That was a church.')
    expect(extrasMargins(['x'.repeat(2000), lines.parts[0]], 0).after).toContain('1. [PC-Alpha (Player 1)]')
  })
  it('keep their numbers in a piece of a part, also where a line was cut', () => {
    expect(lines.piece(SECOND.slice(1, 3).join('\n'), 1)).toBe(`7. ${SECOND[1]}\n8. ${SECOND[2]}`)
    expect(lines.piece(`buy it, says the priest.\n${SECOND[2]}`, 1)).toBe(`7. buy it, says the priest.\n8. ${SECOND[2]}`)
    expect(lines.piece('[PC-Beta] Something else.', 1)).toBeNull()
    const whole = SECOND.join('\n')
    for (const [from, to] of [[0, 0.5], [0.5, 1]]) expect(lines.piece(stretchOf(whole, from, to), 1)).toMatch(/^\d+\. /)
  })
  it('are not given to a text whose lines name nobody', () => {
    expect(numberLines(['We should sell the boat.\nWhich boat?'])).toBeNull()
    expect(numberLines([''])).toBeNull()
    const captions = Array.from({ length: 40 }, (_, i) => `the boat leaks, part ${i}`)
    expect(numberLines([['So: what do we do now?', ...captions].join('\n')]), 'one line that only looks like a label').toBeNull()
    expect(numberLines([Array.from({ length: 9 }, (_, i) => `[PC-${i % 2 ? 'Alpha' : 'Beta'}] Row on, ${i}.`).join(' ')]), 'all on one line').toBeNull()
  })
})

describe('a moment given by number', () => {
  it('has the words of the transcript, across parts, with one person\'s lines together', () => {
    expect(shown({ kind: 'funny', context: 'A sale.', from: 1, to: 6, leave_out: [5] })).toEqual([
      ['PC-Alpha (Player 1): "We should sell the boat."', 'DM (Player 2): "Which boat?"', 'PC-Alpha (Player 1): "The one we came in."', 'PC-Beta: "That was a church."'],
    ])
    expect(quotes({ kind: 'dark', context: 'A sale.', from: 1, to: 2 })[0]).toMatchObject({ kind: 'dark', context: 'A sale.' })
  })
  it('says how a line was said and whom the DM voiced', () => {
    expect(shown({ kind: 'funny', from: 6, to: 8, narrated: [8], table: ['6'], voices: { 7: 'the priest' } })).toEqual([
      ['PC-Beta (table talk): "That was a church."', 'the priest: "I will buy it, says the priest."', 'PC-Alpha (Player 1) (narrating): I shake his hand.'],
    ])
  })
  it('shows "…" only where more than a few lines are left out', () => {
    expect(shown({ from: 1, to: 6, leave_out: [2, 3, 4, 5] })[0][1]).toBe('… PC-Beta: "That was a church."')
    expect(shown({ from: 1, to: 6, leave_out: [3, 4, 5] })[0][2]).toBe('PC-Beta: "That was a church."')
  })
  it('is one with another that shares its lines, and apart from one that only stands beside it', () => {
    expect(quotes({ from: 1, to: 4, context: 'Long.' }, { from: 4, to: 6, context: 'Short.' })).toMatchObject([{ context: 'Long.' }])
    expect(shown({ from: 1, to: 2 }, { from: 3, to: 6 })).toHaveLength(2)
  })
  it('is whole when it runs over the end of a part and both parts picked it', () => {
    const run = number()
    run.spokenIn({ quotes: [{ kind: 'funny', from: 2, to: 6 }] })
    const { quotes: both } = run.spokenIn({ quotes: [{ kind: 'funny', from: 4, to: 11 }] }) as unknown as { quotes: Array<{ exchange: Array<{ line: string }> }> }
    expect(both).toHaveLength(1)
    expect([both[0].exchange[0].line, both[0].exchange.at(-1)!.line]).toEqual(['Which boat?', 'Sold!'])
  })
  it('keeps a time that was said, a hum, and the numbers after a line that is only a mark', () => {
    const said = numberLines(['[loud]\n[0:12] [PC-Alpha] Meet me at 10:30 (laughs) by the gate. [loud]\n[PC-Beta] Hmm.\n[PC-Alpha] (laughs)\n**DM:** No.\n[PC-Beta] Yes.'.replace('**DM:**', '[DM]')])!
    expect((said.spokenIn({ quotes: [{ from: 2, to: 5 }] }) as { quotes: unknown[] }).quotes).toEqual([
      { exchange: [{ speaker: 'PC-Alpha', line: 'Meet me at 10:30 by the gate.' }, { speaker: 'PC-Beta', line: 'Hmm.' }, { speaker: 'DM', line: 'No.' }] },
    ])
  })
  it('stays two where it would be too long as one, with no line lost or told twice', () => {
    const evening = Array.from({ length: 80 }, (_, i) => `[PC-${i % 2 ? 'Alpha' : 'Beta'}] Row on, ${i + 1}.`)
    const run = numberLines([evening.slice(0, 40).join('\n'), evening.slice(40).join('\n')])!
    run.spokenIn({ quotes: [{ context: 'The goat', from: 2, to: 42 }] })
    const { quotes: both } = run.spokenIn({ quotes: [{ context: 'The boat', from: 41, to: 80 }] }) as unknown as { quotes: Array<{ context: string; exchange: unknown[] }> }
    expect(both.map((q) => [q.context, q.exchange.length])).toEqual([['The goat', 41], ['The boat', 38]])
  })
  it('has every line of three that run into each other', () => {
    const three = [{ from: 1, to: 8, leave_out: [4, 5] }, { from: 4, to: 5 }, { from: 5, to: 10 }]
    expect(number().spokenIn({ quotes: three })).toEqual(number().spokenIn({ quotes: [{ from: 1, to: 10 }] }))
  })
  it('may be as long where every other row is empty', () => {
    const rows = Array.from({ length: 140 }, (_, i) => `[PC-${i % 8 < 4 ? 'Alpha' : 'Beta'}] Row on, ${i + 1}.`)
    const pick = (between: string, to: number) => (numberLines([rows.join(between)])!.spokenIn({ quotes: [{ from: 1, to }] }) as unknown as { quotes: Array<{ exchange?: unknown[] }> }).quotes[0].exchange
    expect(pick('\n\n', 2 * 76 - 1)).toEqual(pick('\n', 76))
    expect(pick('\n\n', 2 * 120 - 1)).toHaveLength(30)
    for (const [between, to] of [['\n', 121], ['\n\n', 2 * 121 - 1]] as const) expect(pick(between, to), 'a mistake in the numbers').toBeUndefined()
  })
  it('stays apart from one that was left out of it', () => {
    const inside = [{ kind: 'funny', from: 2, to: 11, leave_out: [5, 6] }, { kind: 'dark', from: 5, to: 6 }]
    expect((number().spokenIn({ quotes: inside }) as { quotes: unknown[] }).quotes).toHaveLength(2)
  })
  it('keeps a hum behind a time, and gives no line of a player to somebody else', () => {
    const said = numberLines(['[0:12] [PC-Alpha (Name)] You ate it?\n[0:15] [PC-Beta (Name)] Hmm.\n[0:16] [PC-Alpha (Name)] All of it.\n[0:19] [PC-Beta (Name)] Right.'])!
    expect(said.spokenIn({ quotes: [{ from: 1, to: 3, voices: { 1: 'PC-Alpha', 3: 'the goat' } }] })).toMatchObject({
      quotes: [{ exchange: [{ speaker: 'PC-Alpha (Name)' }, { speaker: 'PC-Beta (Name)', line: 'Hmm.' }, { speaker: 'the goat' }] }],
    })
  })
  it('puts no note on a line of several turns', () => {
    const plain = Array.from({ length: 12 }, (_, i) => `[PC-${i ? 'Alpha' : 'Beta'}] Row on, ${i}.`)
    const said = numberLines([['[DM] Halt! [PC-Beta] Never. [PC-Alpha] Run!', ...plain].join('\n')])!
    expect(said.spokenIn({ quotes: [{ from: 1, to: 1, voices: { 1: 'the guard' }, table: [1] }] })).toMatchObject({
      quotes: [{ exchange: [{ speaker: 'DM', line: 'Halt!' }, { speaker: 'PC-Beta', line: 'Never.' }, { speaker: 'PC-Alpha', line: 'Run!' }] }],
    })
  })
  it('may be one line', () => {
    expect(quotes({ from: 11, to: 11 })).toEqual([{ speaker: 'DM (Player 2)', line: 'Sold!', kind: 'funny' }])
  })
  it.each([{ from: 0, to: 3 }, { from: 4, to: 2 }, { from: 3, to: 99 }, { from: 'here', to: 3 }, { to: 3 }, null, 'text'])('is nothing when its numbers make no sense: %j', (pick) => {
    expect(quotes(pick as object)).toEqual([])
  })
  it('is read as it stands when the words were copied out after all', () => {
    const copied = { kind: 'funny', exchange: [{ speaker: 'DM', line: 'Which boat?' }, { speaker: 'PC-Beta', line: 'No.' }] }
    expect(quotes(copied, { from: 1, to: 2 })).toHaveLength(2)
  })
  it('gives a jest its lines too', () => {
    const { jests } = lines.spokenIn({ jests: [{ moment: 'They sell a church.', from: 2, to: 3 }, 'A plain one.'] }) as { jests: unknown[] }
    expect(jests).toEqual([{ moment: 'They sell a church.', exchange: [{ speaker: 'DM (Player 2)', line: 'Which boat?' }, { speaker: 'PC-Alpha (Player 1)', line: 'The one' }] }, 'A plain one.'])
  })
})
