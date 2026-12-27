import { describe, expect, it } from 'vitest'
import type { TableFact } from '../contracts/sessionRolls.js'
import { readAnswer, settled } from './askTable.js'
import { spokenNumbers } from './spokenNumbers.js'
import type { TablePart } from './tableParts.js'

const DM = 'Dungeon Master (DM)'
const PLAYER = 'PC-Alpha (Player-One)'
const PART: TablePart = {
  before: [],
  rollers: ['PC-Alpha', 'Monster-One'],
  lines: [
    { speaker: PLAYER, at: 10, text: 'I run at Monster-One and attack twice.' },
    { speaker: DM, at: 20, text: 'Two of those hit.' },
    { speaker: PLAYER, at: 30, text: 'Twenty-three damage.' },
    { speaker: PLAYER, at: 40, text: 'Pass the crisps.' },
    { speaker: PLAYER, at: 50, text: 'So that is 2d6 plus 3.' },
    { speaker: DM, at: 60, text: 'That does not hit, sorry.' },
  ],
}
const item = (more: object) => ({ turn: 1, who: 'PC-Alpha', fact: 'damage', number: 23, line: 3, said: 'Twenty-three damage', ...more })

describe('readAnswer', () => {
  it('takes statements whose words are on the line, with who said it and when', () => {
    const got = readAnswer([item({ fact: 'attacks', number: 2, line: 1, said: 'attack twice' }), item({})], PART)
    expect(got).toEqual({
      rejected: 0,
      turns: [
        {
          who: 'PC-Alpha',
          at: 10,
          facts: [
            { fact: 'attacks', number: 2, said: 'attack twice', by: PLAYER, at: 10 },
            { fact: 'damage', number: 23, said: 'Twenty-three damage', by: PLAYER, at: 30 },
          ],
        },
      ],
    })
  })

  it('finds the line itself when only its number is wrong', () => {
    expect(readAnswer([item({ line: 1 })], PART)?.turns[0].facts[0].at).toBe(30)
  })

  it.each([
    ['words nobody said', { said: 'forty damage', number: 40 }],
    ['a number the words contradict', { number: 32 }],
    ['a count the words contradict', { fact: 'hits', number: 3, line: 2, said: 'Two of those hit' }],
    ['a miss the words call a hit', { fact: 'hits', number: 0, line: 2, said: 'Two of those hit' }],
    ['a hit the words call a miss', { fact: 'hit', number: 1, line: 6, said: 'That does not hit' }],
    ['a hit nobody spoke of', { fact: 'hit', number: 1, line: 4, said: 'Pass the crisps' }],
    ['dice about to be rolled', { number: 6, line: 5, said: '2d6 plus 3' }],
    ['a name that rolled nothing', { who: 'PC-Beta' }],
    ['an unknown fact', { fact: 'crit' }],
    ['a number out of range', { number: -1 }],
    ['no quote', { said: '' }],
  ])('leaves out %s', (_name, more) => {
    expect(readAnswer([item(more)], PART)).toEqual({ turns: [], rejected: 1 })
  })

  it('survives nonsense, and says when there is no list at all', () => {
    expect(readAnswer([null, 7, 'x', {}], PART)).toEqual({ turns: [], rejected: 4 })
    expect(readAnswer({ turns: [] }, PART)).toBeNull()
    expect(readAnswer(null, PART)).toBeNull()
  })
})

describe('settled', () => {
  const fact = (kind: TableFact['fact'], number: number, by: string): TableFact => ({ fact: kind, number, by, at: 0, said: '' })
  const hits = (...facts: TableFact[]) => settled({ who: 'PC-Alpha', at: 0, facts }, DM).hits

  it('lets the DM’s last word win over a player, whoever spoke last', () => {
    expect(hits(fact('hits', 3, PLAYER), fact('hits', 2, DM))).toBe(2)
    expect(hits(fact('hits', 2, DM), fact('hits', 3, PLAYER))).toBe(2)
    expect(hits(fact('hits', 1, DM), fact('hits', 2, DM))).toBe(2)
    expect(hits(fact('hits', 1, PLAYER))).toBe(1)
  })

  it('adds up attacks called one by one only when every one was called', () => {
    expect(hits(fact('attacks', 3, PLAYER), fact('hit', 1, DM), fact('miss', 1, DM), fact('hit', 1, DM))).toBe(2)
    expect(hits(fact('attacks', 3, PLAYER), fact('hit', 1, DM))).toBeNull()
  })
})

describe('spokenNumbers', () => {
  it.each([
    ['twenty three', [23]],
    ['Twenty-three!', [23]],
    ['a 23 and a 7', [23, 7]],
    ['one hundred and twelve', [112]],
    ['six, ten and four. Twenty.', [6, 10, 4, 20]],
    ['nothing here', []],
  ])('%s', (text, numbers) => expect(spokenNumbers(text)).toEqual(numbers))
})
