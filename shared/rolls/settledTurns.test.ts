import { describe, expect, it } from 'vitest'
import type { Roll } from './rollFile.js'
import { DM_OWNER, type RollTurn, type TableTurn } from '../contracts/sessionRolls.js'
import { settledTurns, totalsByOwner, worthAMention } from './settledTurns.js'

const P1 = 'PC-Alpha (Player-One)'
const turn = (id: string, more: Partial<RollTurn> = {}): RollTurn => ({
  id, who: 'PC-Alpha', owner: P1, seconds: 10, status: 'review', reason: 'disagree', rolls: [id, `${id}-d`], damageRolls: [], rolled: 15,
  dealt: null, lost: [], targets: [], attacks: 1, hits: 1, heard: null, ...more,
})
const heard = (who: string, damage: number): TableTurn => ({ who, at: 130, facts: [{ fact: 'damage', number: damage, said: '', by: null, at: 130 }] })
const evening = (turns: RollTurn[], unmatched: TableTurn[] = []) => ({ offset: 100, result: { turns, unmatched, loose: [] } })

describe('settledTurns', () => {
  it('puts the user’s answer in place of a turn’s own, and says so', () => {
    const e = evening([turn('a'), turn('b', { seconds: 20 })])
    const [a, b] = settledTurns({ ...e, decisions: { a: { of: ['a', 'a-d'], damageRolls: ['a-d'], rolled: 9 } } })
    expect(a).toMatchObject({ status: 'counted', rolled: 9, damageRolls: ['a-d'], byHand: true })
    expect(b).toMatchObject({ status: 'review', byHand: false })
  })

  it('asks again when the dice are now in another turn, also one that would count by itself', () => {
    const merged = turn('a', { rolls: ['a', 'a-d', 'b', 'b-d'], status: 'counted', reason: 'said-total', rolled: 16, dealt: 16, lost: [{ id: 'h1', target: 'Monster-One', lost: 16 }] })
    const none = { damageRolls: [], rolled: 0 }
    const decisions = { a: { of: ['a', 'a-d'], ...none }, b: { of: ['b', 'b-d'], ...none } }
    const e = evening([merged])
    expect(settledTurns({ ...e, decisions })).toMatchObject([{ status: 'review', reason: 'settled-before', byHand: false }])
    const again = { ...decisions, a: { of: merged.rolls, damageRolls: null, rolled: 7 } }
    expect(settledTurns({ ...e, decisions: again })).toMatchObject([{ status: 'counted', rolled: 7, byHand: true }])
  })

  describe('an answer about words alone', () => {
    const answered = { 'said|PC-Alpha|30|12': { of: [], damageRolls: null, rolled: 12 } }
    const saidAt = (at: number, damage = 12) => ({ ...heard('PC-Alpha', damage), at })
    const settle = (turns: RollTurn[], unmatched: TableTurn[]) => settledTurns({ ...evening(turns, unmatched), decisions: answered })

    it('stands when another reading puts them a little earlier or later, and is no other amount’s', () => {
      expect(settle([], [saidAt(133), saidAt(133, 8)])).toMatchObject([{ rolled: 12, byHand: true }, { rolled: 8, status: 'review' }])
      expect(settle([], [saidAt(900)]).map((t) => t.byHand)).toEqual([true, false])
    })

    it('stands when they are not heard again, unless a turn with dice now has them', () => {
      expect(settle([turn('a', { seconds: 500 })], [])).toMatchObject([{ rolled: 12, status: 'counted', owner: P1, byHand: true }, { id: 'a' }])
      const found = turn('a', { status: 'counted', rolled: 12, heard: saidAt(110) })
      expect(settle([found], [])).toMatchObject([{ id: 'a', status: 'review', reason: 'settled-before' }])
    })
  })

  it('gives an answer to the closest of the same words, and says where it was given', () => {
    const at = (n: number) => ({ ...heard('PC-Alpha', 12), at: n })
    const decisions = { 'said|PC-Alpha|50|12': { of: [], damageRolls: null, rolled: 30 } }
    expect(settledTurns({ ...evening([], [at(95), at(145)]), decisions })).toMatchObject([
      { status: 'review', byHand: false },
      { rolled: 30, byHand: true, answeredAs: 'said|PC-Alpha|50|12' },
    ])
  })

  it('leaves a monster’s turn at the DM’s word, whatever was settled when its dice were apart', () => {
    const merged = turn('a', { rolls: ['a', 'b'], owner: 'dm', status: 'counted', reason: 'dm-said', rolled: 5 })
    const decisions = { b: { of: ['b'], damageRolls: null, rolled: 9 } }
    expect(settledTurns({ ...evening([merged]), decisions })).toMatchObject([{ status: 'counted', reason: 'dm-said', rolled: 5 }])
  })

  it('credits hit points lost to one turn only', () => {
    const lost = [{ id: 'h1', target: 'Monster-One', lost: 15 }]
    const answer = (id: string) => ({ of: [id, `${id}-d`], damageRolls: [`${id}-d`], rolled: 15 })
    const turns = settledTurns({ ...evening([turn('a', { lost }), turn('b', { seconds: 20, lost })]), decisions: { a: answer('a'), b: answer('b') } })
    expect(turns.map((t) => t.dealt)).toEqual([15, null])
  })

  it('takes hit points as this damage only when they are exactly it', () => {
    const lost = [{ id: 'h1', target: 'Monster-One', lost: 9 }]
    const decided = (rolled: number) =>
      settledTurns({ ...evening([turn('a', { lost })]), decisions: { a: { of: ['a', 'a-d'], damageRolls: null, rolled } } })[0].dealt
    expect(decided(9)).toBe(9)
    expect(decided(15)).toBeNull()
  })

  it('brings up damage a player said that has no dice, in its place, and never the DM’s', () => {
    const e = evening(
      [turn('a'), turn('b', { seconds: 50 }), turn('m', { who: 'Monster-One', owner: DM_OWNER, status: 'counted', seconds: 60 })],
      [heard('PC-Alpha', 12), heard('Monster-One', 7), { ...heard('PC-Alpha', 0), at: 140 }],
    )
    const turns = settledTurns(e)
    expect(turns.map((t) => t.id)).toEqual(['a', 'said|PC-Alpha|30|12', 'b', 'm'])
    expect(turns[1]).toMatchObject({ owner: P1, reason: 'only-said', status: 'review', rolled: 12, seconds: 30 })
    const answered = settledTurns({ ...e, decisions: { 'said|PC-Alpha|30|12': { of: [], damageRolls: null, rolled: 12 } } })
    expect(answered[1]).toMatchObject({ status: 'counted', rolled: 12, byHand: true })
  })

  it('totals each owner, with the turns still open beside it and the DM last', () => {
    const dm = turn('m', { owner: DM_OWNER, status: 'counted', rolled: 40, dealt: 31 })
    expect(totalsByOwner([dm, turn('a', { status: 'counted', dealt: 7 }), turn('b')])).toEqual([
      { owner: P1, counted: 1, rolled: 15, dealt: 7, review: 1 },
      { owner: DM_OWNER, counted: 1, rolled: 40, dealt: 31, review: 0 },
    ])
  })
  it('mentions the biggest hit that counted, not a turn’s total or an open one, and never the DM', () => {
    const roll = (id: string, more: Partial<Roll>): [string, Roll] => [id, { id, seconds: 10, cardId: id, card: 'Longsword', kind: 'damage', total: 0, natural: null, note: '', ...more } as Roll]
    const rolls = new Map([
      roll('a', { kind: 'attack', natural: 20 }), roll('a-1', { total: 11 }), roll('a-2', { total: 12, seconds: 11 }),
      roll('b', { kind: 'attack', natural: 20 }), roll('b-1', { total: 60 }),
      roll('m', { kind: 'attack', natural: 20 }), roll('m-1', { total: 40 }),
    ])
    const all = [
      turn('a', { status: 'counted', rolls: ['a', 'a-1', 'a-2'], damageRolls: ['a-1', 'a-2'], rolled: 23 }),
      turn('b', { rolls: ['b', 'b-1'] }),
      turn('m', { owner: DM_OWNER, status: 'counted', rolls: ['m', 'm-1'], damageRolls: ['m-1'], rolled: 40 }),
    ]
    expect(worthAMention(all, rolls)).toEqual({ biggest: { turn: all[0], card: 'Longsword', total: 12 }, twenties: [{ owner: P1, count: 2 }] })
  })
})
