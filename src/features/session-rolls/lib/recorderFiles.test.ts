// The files the dice recorder itself wrote (format/ in its own
// repository), copied here with one name swapped: the reader and the writer must
// agree on every row.

import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { lineUp } from '@shared/rolls/lineUp'
import { readRollFile } from '@shared/rolls/rollFile'

const read = (name: string) => {
  const check = readRollFile(readFileSync(new URL(`../../../../test/fixtures/rolls/${name}.csv`, import.meta.url), 'utf8'))
  if (!check.ok) throw new Error(check.reason)
  expect(check.sessions.flatMap((s) => s.warnings)).toEqual([])
  return check.sessions.map((s) => s.file)
}

it('reads a fight with an area spell, a deleted roll and a hidden one', () => {
  const [fight] = read('simple-fight')
  expect([fight.rolls.length, fight.losses.length, fight.hidden.length]).toEqual([15, 7, 1])
  expect(fight.rolls.filter((r) => r.cancelled)).toHaveLength(1)
  expect(fight.rolls.some((r) => r.targets.length > 1)).toBe(true)
  expect(new Set(fight.rolls.map((r) => r.kind)).has('unknown')).toBe(false)
})

it('gives back names a spreadsheet would have changed', () => {
  const names = new Set(read('awkward-names')[0].rolls.map((r) => r.who))
  for (const name of ['PC, the "Quiet"', '=1+1', '+Plus', '-Minus', '@Home', '007', 'MAR1', '1E5', '3-4', 'TRUE', "'Quoted", 'Semi;Colon', 'PC-Zæta', '竜の子']) {
    expect(names, name).toContain(name)
  }
})

it('takes three evenings out of one file', () => {
  expect(read('three-sessions').map((f) => [f.startedAt?.slice(0, 10), f.rolls.length])).toEqual([
    ['2027-01-08', 6],
    ['2027-01-15', 8],
    ['2027-01-22', 10],
  ])
})

it('takes the tests out of a file of games and tests, marked in Foundry or not', () => {
  const check = readRollFile(readFileSync(new URL('../../../../test/fixtures/rolls/testing.csv', import.meta.url), 'utf8'))
  if (!check.ok) throw new Error(check.reason)
  const all = check.sessions.map((s) => [s.file.startedAt?.slice(8, 10), s.test, s.file.rolls.length, s.file.rolls.some((r) => r.who === 'Ogre-One')])
  expect(all).toEqual([
    ['08', null, 6, false],
    ['08', 'marked', 2, true],
    ['09', null, 6, false],
    ['10', null, 6, false],
    ['11', 'marked', 2, true],
    ['12', 'looks', 2, true],
    ['13', 'marked', 2, true],
    ['13', null, 6, false],
    ['14', null, 6, false],
  ])
  expect(check.sessions.flatMap((s) => s.warnings)).toEqual([])
})

it('counts spells by the saves, and attacks by the armour class', () => {
  const [file] = read('saving-throws')
  const { turns, loose } = lineUp({ file, heard: [], offset: 0, owners: new Map(), dm: null })
  expect(turns.map((t) => `${t.who} ${t.status} ${t.reason} ${t.rolled} ${t.dealt}`)).toEqual([
    'PC-Beta counted hit-points 28 36',
    'PC-Beta counted hit-points 16 16',
    'PC-Beta counted all-saved 0 0',
    'Ogre-One review damage-not-rolled 0 null',
    'PC-Alpha counted beat-armour 12 null',
  ])
  expect(loose.map((l) => l.why)).toEqual(['save', 'save', 'save', 'save', 'save', 'cancelled', 'save', 'save'])
})
