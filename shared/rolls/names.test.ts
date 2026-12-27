import { describe, expect, it } from 'vitest'
import { DM_OWNER } from '../contracts/sessionRolls.js'
import { dmLabel, matchNames, ownersByName, speakersAtTable } from './names.js'
import type { Roll } from './rollFile.js'

const roll = (who: string, player: string): Roll => ({
  id: `${who}-${player}`, seconds: 0, who, player, kind: 'attack', card: '', total: 10, natural: null, targets: [], cardId: '', note: '', against: null, ruling: null, onSave: null, cancelled: false, byGm: player === 'Table-GM',
})
const says = (speaker: string) => ({ at: 0, speaker, text: 'Hello.' })
const TABLE = speakersAtTable(
  ['PC-Alpha (Player-One)', 'PC-Beta (Player-Two)', 'Dungeon Master (DM)'].map(says),
  [{ discordUserId: '1', playerName: 'Player-Three', characterName: 'PC-Gamma' }],
)
const match = (rolls: Roll[], names = {}, table = TABLE) =>
  Object.fromEntries(matchNames(rolls, table, { links: {}, ...names }).map((m) => [m.name, [m.owner, m.how]]))

describe('matchNames', () => {
  it('settles names that agree, whatever the capitals, titles and accents', () => {
    expect(match([roll('pc alpha', 'x'), roll('Ser PC-Beta the Bold', 'y'), roll('PC-Gámma', 'z')])).toEqual({
      'pc alpha': ['PC-Alpha (Player-One)', 'same'],
      'Ser PC-Beta the Bold': ['PC-Beta (Player-Two)', 'close'],
      'PC-Gámma': ['PC-Gamma (Player-Three)', 'same'],
    })
  })

  it('gives every monster the GM rolls to the DM', () => {
    expect(match([roll('Monster-One', 'Table-GM'), roll('Monster-Two', 'Table-GM')])).toEqual({
      'Monster-One': [DM_OWNER, 'dm'],
      'Monster-Two': [DM_OWNER, 'dm'],
    })
  })

  it('keeps a monster named after a character with the GM who rolled it', () => {
    expect(match([roll('Skeleton of PC-Alpha', 'Table-GM')])).toEqual({ 'Skeleton of PC-Alpha': [DM_OWNER, 'dm'] })
  })

  it('gives a second character or a summoned creature to the player who rolled it', () => {
    const got = match([roll('PC-Alpha', 'user-1'), roll('Creature-Kappa', 'user-1'), roll('PC-Delta', 'Player-Two')])
    expect(got['Creature-Kappa']).toEqual(['PC-Alpha (Player-One)', 'player'])
    expect(got['PC-Delta']).toEqual(['PC-Beta (Player-Two)', 'player'])
  })

  it('leaves a nickname for the user, and a choice then beats everything', () => {
    const rolls = [roll('Old Stabby', 'user-9'), roll('PC-Alpha', 'user-1')]
    expect(match(rolls)['Old Stabby']).toEqual([null, null])
    const links = { 'Old Stabby': 'PC-Beta (Player-Two)', 'PC-Alpha': DM_OWNER }
    expect(match(rolls, { links })).toEqual({
      'Old Stabby': ['PC-Beta (Player-Two)', 'chosen'],
      'PC-Alpha': [DM_OWNER, 'chosen'],
    })
  })

  it('asks when a creature was rolled by several people, or two speakers fit', () => {
    expect(match([roll('Creature-Kappa', 'Player-One'), roll('Creature-Kappa', 'Player-Two')])['Creature-Kappa']).toEqual([null, null])
    const twins = speakersAtTable([says('Alpha North (P1)'), says('Alpha South (P2)')], [])
    expect(match([roll('Alpha', 'user')], {}, twins).Alpha).toEqual([null, null])
  })

  it('ignores a remembered choice for someone who is not at this table', () => {
    expect(match([roll('PC-Alpha', 'x')], { links: { 'PC-Alpha': 'PC-Zeta (Player-Six)' } })['PC-Alpha']).toEqual(['PC-Alpha (Player-One)', 'same'])
  })

  it('keeps unplaced names out of the owners', () => {
    expect([...ownersByName(matchNames([roll('Nobody', 'z')], TABLE, { links: {} }))]).toEqual([])
  })
})

describe('dmLabel', () => {
  it('finds the one speaker labelled as DM, or takes the user’s choice', () => {
    expect(dmLabel(TABLE, undefined)).toBe('Dungeon Master (DM)')
    expect(dmLabel(TABLE, 'PC-Beta (Player-Two)')).toBe('PC-Beta (Player-Two)')
    expect(dmLabel(speakersAtTable([says('PC-Alpha')], []), undefined)).toBeNull()
  })
})
