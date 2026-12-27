import { describe, expect, it } from 'vitest'
import { DM_OWNER, type TableFact, type TableTurn } from '../contracts/sessionRolls.js'
import { lineUp } from './lineUp.js'
import type { HitPointLoss, Roll, RollFile } from './rollFile.js'

const DM = 'Dungeon Master (DM)'
const P1 = 'PC-Alpha (Player-One)'
const OWNERS = new Map([['PC-Alpha', P1], ['Monster-One', DM_OWNER]])

let id = 0
const roll = (seconds: number, kind: Roll['kind'], total: number, more: Partial<Roll> = {}): Roll => {
  const own = `r${++id}`
  return { id: own, seconds, who: 'PC-Alpha', player: 'Player-One', byGm: false, kind, card: '', total, natural: null, targets: [], cardId: own, note: '', against: null, ruling: null, onSave: null, cancelled: false, ...more }
}
const lost = (seconds: number, n: number, target = 'Monster-One', toZero = false): HitPointLoss => ({ id: `h${++id}`, seconds, target, lost: n, toZero, from: null })
const said = (...facts: [TableFact['fact'], number, string?][]): TableTurn => ({
  who: 'PC-Alpha', at: 0, facts: facts.map(([fact, number, by = DM]) => ({ fact, number, by, said: '', at: 5 })),
})
function judge(rolls: Roll[], losses: HitPointLoss[], heard: TableTurn[] = [], more: Partial<RollFile> = {}) {
  const file: RollFile = { sessionIds: ['s'], startedAt: null, campaign: null, gm: '', rolls, losses, gains: [], gaps: [], hidden: [], ...more }
  return lineUp({ file, heard, offset: 0, owners: OWNERS, dm: DM })
}
const verdict = (...args: Parameters<typeof judge>) => {
  const t = judge(...args).turns[0]
  return `${t.status} ${t.reason} ${t.rolled}`
}
const TWO_DICE = () => [roll(0, 'attack', 18), roll(2, 'attack', 15), roll(8, 'damage', 9), roll(10, 'damage', 6)]

describe('lineUp', () => {
  it('counts dice that were taken off, in one go or hit by hit, without a word said', () => {
    expect(verdict(TWO_DICE(), [lost(15, 15)])).toBe('counted hit-points 15')
    expect(verdict(TWO_DICE(), [lost(9, 9), lost(12, 6)])).toBe('counted hit-points 15')
  })

  it('counts the dice said to have hit, or the total said aloud', () => {
    expect(verdict(TWO_DICE(), [], [said(['hits', 2])])).toBe('counted said-hits 15')
    expect(verdict(TWO_DICE(), [], [said(['damage', 15, P1])])).toBe('counted said-total 15')
  })

  it('picks the roll that counted when one was rolled by mistake', () => {
    const got = judge(TWO_DICE(), [lost(15, 9)], [said(['hits', 1])]).turns[0]
    expect(got).toMatchObject({ status: 'counted', rolled: 9 })
    expect(got.damageRolls).toEqual([got.rolls[2]])
  })

  it('leaves for review what one source says alone, or two sources dispute', () => {
    expect(verdict(TWO_DICE(), [])).toBe('review nothing-confirms 15')
    expect(verdict(TWO_DICE(), [], [said(['hits', 1])])).toBe('review disagree 15')
    expect(verdict(TWO_DICE(), [lost(15, 40)], [said(['hits', 2])])).toBe('review disagree 15')
    expect(verdict(TWO_DICE(), [], [said(['hits', 0])])).toBe('review disagree 15')
  })

  it('credits a loss that two turns explain as well to neither, until one has its own', () => {
    const later = [roll(30, 'attack', 14, { who: 'PC-Beta' }), roll(33, 'damage', 15, { who: 'PC-Beta' })]
    const rolls = [...TWO_DICE(), ...later]
    const status = (losses: HitPointLoss[], heard: TableTurn[] = []) => judge(rolls, losses, heard).turns.map((t) => t.status)
    expect(status([lost(36, 15)])).toEqual(['review', 'review'])
    expect(status([lost(36, 15)], [said(['hits', 2])])).toEqual(['review', 'review'])
    expect(status([lost(12, 15), lost(36, 15)])).toEqual(['counted', 'counted'])
  })

  it('counts one area spell once, though each creature lost its own share', () => {
    const got = judge([roll(0, 'damage', 28)], [lost(4, 28), lost(6, 14, 'Monster-Two'), lost(8, 5, 'Monster-Three', true)]).turns[0]
    expect(got).toMatchObject({ status: 'counted', rolled: 28, dealt: 47 })
  })

  describe('spells that creatures save against', () => {
    const spell = (more: Partial<Roll> = {}) => roll(0, 'damage', 29, { against: 15, onSave: 'half', ...more })
    const save = (of: Roll, who: string, total: number, more: Partial<Roll> = {}) =>
      roll(5, 'save', total, { who, card: 'DEX', cardId: of.id, against: 15, ...more })

    it('counts the roll once, whoever saved, and shows what was really lost', () => {
      const s = spell()
      const got = judge([s, save(s, 'Monster-One', 9), save(s, 'Monster-Two', 17)], [lost(8, 29), lost(9, 14, 'Monster-Two')]).turns[0]
      expect(got).toMatchObject({ status: 'counted', reason: 'hit-points', rolled: 29, dealt: 43 })
    })

    it('knows creatures of one name apart by how many saved', () => {
      const s = spell()
      const saves = [save(s, 'Monster-One', 9), save(s, 'Monster-One', 17), save(s, 'Monster-One', 4)]
      const got = judge([s, ...saves], [lost(8, 29), lost(9, 14), lost(10, 6, 'Monster-One', true)]).turns[0]
      expect(got).toMatchObject({ status: 'counted', rolled: 29, dealt: 49 })
    })

    it('takes half off one creature as this spell, with or without its save in Foundry', () => {
      const s = spell()
      expect(verdict([s, save(s, 'Monster-One', 17)], [lost(8, 14)])).toBe('counted hit-points 29')
      expect(verdict([spell()], [lost(8, 14)])).toBe('counted hit-points 29')
      expect(verdict([roll(0, 'damage', 29)], [lost(8, 14)], [said(['spell', 1, P1])])).toBe('counted hit-points 29')
      expect(verdict([roll(0, 'damage', 29)], [lost(8, 14)])).toBe('review nothing-confirms 29')
    })

    it('allows for Evasion and resistance: half on a failed save, a quarter on one made', () => {
      const s = spell()
      expect(verdict([s, save(s, 'Monster-One', 4)], [lost(8, 14)])).toBe('counted hit-points 29')
      expect(verdict([s, save(s, 'Monster-One', 17)], [lost(8, 7)])).toBe('counted hit-points 29')
      expect(verdict([s, save(s, 'Monster-One', 17)], [lost(8, 29)])).toBe('counted hit-points 29')
    })

    it('counts nothing when everybody saved against a spell that then does nothing', () => {
      const three = [0, 300, 600].flatMap((at) => [roll(at, 'attack', 15), roll(at + 2, 'damage', 5)])
      const taken = [lost(3, 5), lost(303, 5), lost(603, 5)]
      const s = { ...spell({ onSave: 'none' }), seconds: 900 }
      const half = { ...spell(), seconds: 900 }
      const last = (of: Roll) => judge([...three, of, { ...save(of, 'Monster-One', 17), seconds: 902 }], taken).turns[3]
      expect(last(s)).toMatchObject({ status: 'counted', reason: 'all-saved', rolled: 0 })
      // Half should have been lost, unless it was Evasion or on paper.
      expect(last(half)).toMatchObject({ status: 'review' })
    })

    it('believes a failed save where hit points are kept on paper, and Foundry’s ruling over the sum', () => {
      const s = spell()
      expect(verdict([s, save(s, 'Monster-One', 9)], [])).toBe('counted saving-throws 29')
      expect(verdict([s, save(s, 'Monster-One', 9, { ruling: 'made' })], [])).toBe('review nothing-confirms 29')
      expect(verdict([s], [])).toBe('review nothing-confirms 29')
    })

    it('reads “twenty-nine, fourteen if you save” as one amount', () => {
      expect(verdict([spell()], [], [said(['spell', 1, P1], ['damage', 29, P1], ['damage', 14, P1])])).toBe('counted said-total 29')
    })

    it('finds the spell of a save that Foundry did not link, by its number and time', () => {
      const s = spell()
      const loose = (more: Partial<Roll>) => { const r = save(s, 'Monster-One', 9, more); return { ...r, cardId: r.id } }
      expect(verdict([s, loose({})], [])).toBe('counted saving-throws 29')
      expect(verdict([s, loose({ against: 13 })], [])).toBe('review nothing-confirms 29')
      expect(verdict([s, loose({ card: 'CON' })], [])).toBe('review nothing-confirms 29')
    })

    it('is a go of its own beside the same creature’s attacks', () => {
      const got = judge([roll(0, 'attack', 18), roll(2, 'damage', 7), { ...spell(), seconds: 20 }], [lost(4, 7), lost(25, 29)])
      expect(got.turns.map((t) => `${t.status} ${t.rolled}`)).toEqual(['counted 7', 'counted 29'])
    })
  })

  describe('the armour class', () => {
    const attack = (at: number, total: number, more: Partial<Roll> = {}) => roll(at, 'attack', total, { against: 16, ...more })

    it('says which attacks hit when nobody did, and never overrules the table', () => {
      expect(verdict([attack(0, 18), attack(1, 12), roll(5, 'damage', 9)], [])).toBe('counted beat-armour 9')
      expect(verdict([attack(0, 18), attack(1, 17), roll(5, 'damage', 9)], [])).toBe('review nothing-confirms 9')
      expect(verdict([attack(0, 18), roll(5, 'damage', 9)], [], [said(['hits', 0])])).toBe('review disagree 9')
      expect(verdict([attack(0, 18)], [])).toBe('review damage-not-rolled 0')
      expect(verdict([attack(0, 18)], [], [said(['hits', 0])])).toBe('counted no-damage-rolled 0')
    })

    it('picks the damage of the attacks that hit when all of it was rolled at once', () => {
      const auto = (at: number, total: number, damage: number) => { const a = attack(at, total); return [a, roll(at, 'damage', damage, { cardId: a.id })] }
      expect(verdict([...auto(0, 18, 9), ...auto(1, 12, 7)], [lost(5, 9)])).toBe('counted hit-points 9')
      expect(verdict([...auto(0, 18, 9), ...auto(1, 12, 7)], [])).toBe('review nothing-confirms 16')
    })

    it('leaves a hit open after Shield or Parry until somebody says how it ended', () => {
      const hit = () => [attack(0, 18), roll(5, 'damage', 9)]
      const after = (...facts: Parameters<typeof said>) => { const s = said(...facts); s.facts.forEach((f, i) => (f.at = i)); return [s] }
      expect(verdict(hit(), [], after(['reaction', 1, P1]))).toBe('review reaction 9')
      expect(verdict(hit(), [], after(['hits', 1], ['reaction', 1, P1]))).toBe('review reaction 9')
      expect(verdict(hit(), [], after(['reaction', 1, P1], ['hits', 1]))).toBe('counted said-hits 9')
      expect(verdict(hit(), [lost(8, 9)], after(['reaction', 1, P1]))).toBe('counted hit-points 9')
    })
  })

  describe('the DM’s own dice', () => {
    const dm = (seconds: number, kind: Roll['kind'], total: number) => roll(seconds, kind, total, { who: 'Monster-One' })
    const words = (...facts: Parameters<typeof said>) => [{ ...said(...facts), who: 'Monster-One' }]

    it('asks nothing when a monster’s damage is not in Foundry', () => {
      expect(verdict([dm(0, 'attack', 18)], [lost(5, 9, 'PC-Alpha')], words(['hits', 1]))).toBe('counted no-damage-rolled 0')
      expect(verdict([dm(0, 'attack', 18)], [], words(['hits', 1]), { hidden: [3] })).toBe('counted no-damage-rolled 0')
    })

    it('keeps the hit points such a turn cost, when they can only be its own', () => {
      const attack = roll(0, 'attack', 18, { who: 'Monster-One', targets: ['PC-Alpha'] })
      const loss = lost(5, 15, 'PC-Alpha')
      expect(judge([attack], [loss]).turns[0]).toMatchObject({ status: 'counted', rolled: 0, dealt: 15 })
      expect(judge([roll(-9, 'damage', 20, { who: 'Monster-Two' }), attack], [loss]).turns[1].dealt).toBeNull()
    })

    it('takes the damage the DM said over what was rolled, but not a player’s word for it', () => {
      const dice = () => [dm(0, 'attack', 18), dm(5, 'damage', 9)]
      expect(verdict(dice(), [], words(['damage', 12]))).toBe('counted dm-said 12')
      expect(verdict([dm(0, 'attack', 18)], [], words(['damage', 12]))).toBe('counted dm-said 12')
      expect(verdict(dice(), [], words(['damage', 12, P1]))).toBe('review disagree 9')
    })
  })

  it('takes a corrected damage total from the DM, and settles no other quarrel', () => {
    const one = () => [roll(0, 'attack', 18), roll(5, 'damage', 13)]
    const both = () => [...one(), roll(9, 'damage', 15)]
    expect(verdict(one(), [], [said(['damage', 13, P1], ['damage', 15])])).toBe('review disagree 13')
    expect(verdict(one(), [], [said(['damage', 15, P1], ['damage', 13])])).toBe('counted said-total 13')
    expect(verdict(one(), [], [said(['damage', 13, P1], ['damage', 15, P1])])).toBe('review disagree 13')
    expect(verdict(both(), [], [said(['damage', 13, P1], ['damage', 15, P1])])).toBe('review disagree 28')
    // One amount for each hit is no quarrel, nor is their total after them.
    expect(verdict(both(), [], [said(['hits', 2], ['damage', 13, P1], ['damage', 15, P1])])).toBe('counted said-total 28')
    expect(verdict(both(), [], [said(['damage', 13, P1], ['damage', 15, P1], ['damage', 28, P1])])).toBe('counted said-total 28')
  })

  it('does not count an area spell the table says missed, or whose losses are another turn’s', () => {
    const losses = () => [lost(4, 4), lost(6, 4, 'Monster-Two')]
    expect(verdict([roll(0, 'damage', 9)], losses())).toBe('counted hit-points 9')
    expect(verdict([roll(0, 'damage', 9)], losses(), [said(['hits', 0])])).toBe('review disagree 9')
    const rival = [roll(1, 'attack', 15, { who: 'PC-Beta' }), roll(2, 'damage', 4, { who: 'PC-Beta' })]
    expect(verdict([roll(0, 'damage', 9), ...rival], losses())).toBe('review nothing-confirms 9')
  })

  it('does not take damage that comes with every attack as a sign of a hit', () => {
    const attack = roll(0, 'attack', 9)
    const card = [attack, roll(0, 'damage', 7, { cardId: attack.id })]
    expect(verdict(card, [], [said(['hits', 1])])).toBe('review nothing-confirms 7')
  })

  it('says when damage was never rolled, or may have been rolled in private', () => {
    expect(verdict([roll(0, 'attack', 19)], [], [said(['hits', 1])])).toBe('review damage-not-rolled 0')
    expect(verdict([roll(0, 'attack', 19)], [], [said(['hits', 1])], { hidden: [6] })).toBe('review hidden-roll 0')
    expect(verdict([roll(0, 'attack', 19)], [], [said(['damage', 14, P1])])).toBe('review damage-not-rolled 0')
    expect(verdict([roll(0, 'attack', 19), roll(1, 'attack', 9)], [], [said(['attacks', 2], ['hit', 1])])).toBe('review damage-not-rolled 0')
    expect(verdict([roll(0, 'attack', 19), roll(5, 'unknown', 12)], [])).toBe('review damage-not-rolled 0')
    expect(verdict([roll(0, 'attack', 19)], [])).toBe('counted no-damage-rolled 0')
  })

  it('does not say nothing was lost across a stretch nobody recorded', () => {
    const rolls = Array.from({ length: 4 }, (_, i) => {
      const attack = roll(i * 300, 'attack', 15)
      return [attack, roll(i * 300, 'damage', 5 + i, { cardId: attack.id })]
    }).flat()
    const losses = [lost(5, 5), lost(305, 6), lost(605, 7)]
    const heard = [{ ...said(['hits', 0]), at: 900 }]
    const last = (gaps: number[]) => judge(rolls, losses, heard, { gaps }).turns[3]
    expect(last([])).toMatchObject({ status: 'counted', reason: 'said-missed' })
    expect(last([1000])).toMatchObject({ status: 'review' })
  })

  it('drops nothing: every roll is in a turn or in the loose list, and every statement is kept', () => {
    const rolls = [...TWO_DICE(), roll(12, 'other', 14), roll(13, 'unknown', 3), roll(14, 'healing', 5), roll(15, 'damage', 4, { cancelled: true })]
    const stranger = { ...said(['hits', 1]), who: 'Monster-One' }
    const got = judge(rolls, [], [stranger])
    expect([...got.turns.flatMap((t) => t.rolls), ...got.loose.map((l) => l.id)].sort()).toEqual(rolls.map((r) => r.id).sort())
    expect(got.loose.map((l) => l.why)).toEqual(['other', 'unknown', 'healing', 'cancelled'])
    expect(got.unmatched).toEqual([stranger])
  })

})
