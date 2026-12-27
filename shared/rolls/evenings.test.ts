// The whole reading, from file and transcript to counted dice, over invented
// evenings whose truth is known. Prints counted, review and wrong separately.
// "Wrong" is a turn that was counted with the wrong total: the one thing this
// feature must almost never do. A real session has not been measured.

import { describe, expect, it } from 'vitest'
import type { TableTurn } from '../contracts/sessionRolls.js'
import { askAboutPart, readAnswer } from './askTable.js'
import { matchClocks, type Cue } from './clock.js'
import { lineUp } from './lineUp.js'
import { dmLabel, matchNames, ownersByName, speakersAtTable } from './names.js'
import { readRollFile } from './rollFile.js'
import { tableParts, type TablePart } from './tableParts.js'
import { diceTurns, rollsDamageByItself } from './turns.js'
import { SMALL_MODEL_ANSWERS } from '../../test/fixtures/rolls/answers.js'
import { SCENES } from '../../test/fixtures/rolls/scenes.js'
import { BAD_NIGHT, evening, ORDINARY, readLikeAModel, TIDY, type Mess } from '../../test/fixtures/rolls/table.js'

function read(csv: string, cues: Cue[], answer: (part: TablePart, i: number) => unknown) {
  const check = readRollFile(csv)
  if (!check.ok) throw new Error(check.reason)
  const [{ file, warnings }] = check.sessions
  const clock = matchClocks(file.rolls, cues)!
  const speakers = speakersAtTable(cues, [])
  const dm = dmLabel(speakers, undefined)
  const owners = ownersByName(matchNames(file.rolls, speakers, { links: {} }))
  const parts = tableParts(cues, diceTurns(file.rolls, (who) => owners.get(who) ?? who), clock.offset)
  const heard: TableTurn[] = parts.flatMap((p, i) => readAnswer(answer(p, i), p)!.turns)
  const result = lineUp({ file, heard, offset: clock.offset, owners, dm })
  const totals = new Map(file.rolls.map((r) => [r.id, r.total]))
  const truth = (rolls: readonly string[], counted: ReadonlySet<string>) =>
    rolls.filter((id) => counted.has(id)).reduce((n, id) => n + totals.get(id)!, 0)
  return { file, warnings, clock, parts, owners, dm, result, truth }
}

type Score = { turns: number; review: number; wrong: number; damageTurns: number; damageReview: number }

function score(mess: Mess, evenings = 60): Score {
  const s: Score = { turns: 0, review: 0, wrong: 0, damageTurns: 0, damageReview: 0 }
  for (let n = 1; n <= evenings; n++) {
    const e = evening(n * 7, mess)
    const got = read(e.csv, e.cues, (part, i) => readLikeAModel(e, part, mess, n * 31 + i))
    expect(got.warnings).toEqual([])
    expect(got.clock.sure).toBe(true)
    expect(Math.abs(got.clock.offset - e.offset)).toBeLessThanOrEqual(30)
    for (const t of got.result.turns) {
      const withDamage = got.truth(t.rolls, e.counted) > 0
      const review = t.status === 'review'
      s.turns += 1
      s.review += Number(review)
      s.damageTurns += Number(withDamage)
      s.damageReview += Number(withDamage && review)
      if (!review && got.truth(t.rolls, e.counted) !== t.rolled) s.wrong += 1
    }
  }
  return s
}

const percent = (n: number, of: number) => (100 * n) / of

describe('invented evenings, with a stand-in for the AI', () => {
  // At most this share of all turns for review, and wrong among the counted.
  const cases: [string, Mess, { review: number; wrong: number }][] = [
    ['a tidy table', TIDY, { review: 3, wrong: 0.05 }],
    ['an ordinary table', ORDINARY, { review: 10, wrong: 0.2 }],
    ['nobody says a damage total', { ...ORDINARY, spokenTotal: 0 }, { review: 11, wrong: 0.2 }],
    ['the DM keeps hit points on paper', { ...ORDINARY, hitPoints: 0 }, { review: 17, wrong: 0.2 }],
    ['a bad night', BAD_NIGHT, { review: 30, wrong: 0.4 }],
    ['Beyond20 rolls damage by itself', { ...ORDINARY, autoDamage: true }, { review: 33, wrong: 0.6 }],
    ['the same, and hit points on paper', { ...ORDINARY, autoDamage: true, hitPoints: 0 }, { review: 75, wrong: 0.4 }],
    ['spells with saves in Foundry', { ...ORDINARY, savesRecorded: 0.8 }, { review: 10, wrong: 0.2 }],
    ['the same, and nobody says a total', { ...ORDINARY, savesRecorded: 0.8, spokenTotal: 0 }, { review: 11, wrong: 0.3 }],
    ['the same, and hit points on paper', { ...ORDINARY, savesRecorded: 0.8, spokenTotal: 0, hitPoints: 0 }, { review: 28, wrong: 0.3 }],
    ['Foundry knows the armour class', { ...ORDINARY, armourKnown: true }, { review: 10, wrong: 0.2 }],
    ['the same, and Beyond20 rolls damage by itself', { ...ORDINARY, armourKnown: true, autoDamage: true }, { review: 33, wrong: 0.6 }],
  ]
  it.each(cases)('%s', (name, mess, limit) => {
    const s = score(mess)
    const review = percent(s.review, s.turns)
    const wrong = percent(s.wrong, s.turns - s.review)
    console.log(
      `${name}: counted ${(100 - review).toFixed(1)}%, review ${review.toFixed(1)}% ` +
        `(${percent(s.damageReview, s.damageTurns).toFixed(1)}% of turns that did damage), wrong ${wrong.toFixed(2)}% of ${s.turns} turns`,
    )
    expect(review).toBeLessThan(limit.review)
    expect(wrong).toBeLessThanOrEqual(limit.wrong)
  })

  it('notices another evening', () => {
    let accepted = 0
    for (let n = 1; n <= 60; n++) {
      const file = readRollFile(evening(n * 7, ORDINARY).csv)
      if (file.ok && matchClocks(file.sessions[0].file.rolls, evening(n * 7 + 3, ORDINARY).cues)?.sure) accepted += 1
    }
    expect(accepted).toBeLessThanOrEqual(2)
  })
})

describe('hand-written fights, with the answers a small model really gave', () => {
  // Claude Haiku 5.5 read these exact requests once (22 December 2026); its
  // answers are replayed. The requests are pinned so a changed prompt says so.
  const expected: Record<string, string[]> = {
    'tidy-fight': ['PC-Alpha 11', 'PC-Beta 15', 'Monster-Two 9', 'PC-Gamma 14', 'PC-Alpha 0'],
    'messy-fight': ['Ser PC-Beta 20', 'PC-Alpha 9', 'Monster-One 13', 'PC-Gamma 28', 'Creature-Kappa 5'],
    'automatic-damage': ['PC-Alpha 13', 'PC-Beta 20', 'Monster-Three review', 'PC-Gamma 8', 'PC-Alpha 0'],
    'reactions-and-saves': ['Monster-One 0', 'PC-Beta 28', 'Monster-Two 16', 'Monster-Three review', 'Monster-Four 30'],
  }
  it.each(SCENES)('$name', (scene) => {
    const got = read(scene.csv, scene.cues, () => SMALL_MODEL_ANSWERS[scene.name])
    expect(got.parts).toHaveLength(1)
    expect(askAboutPart(got.parts[0], got.owners, got.dm)).toMatchSnapshot()
    expect(got.result.turns.map((t) => `${t.who} ${t.status === 'review' ? 'review' : t.rolled}`)).toEqual(expected[scene.name])
    for (const t of got.result.turns) if (t.status === 'counted') expect(t.rolled).toBe(got.truth(t.rolls, scene.counted))
    // The beginning of a fight is too short to be sure about the setting.
    expect(rollsDamageByItself(got.file.rolls)).toBe(scene.name === 'automatic-damage')
  })
})
