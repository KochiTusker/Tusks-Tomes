import { describe, expect, it } from 'vitest'
import { canJoin, joinSessions, losesASession, readRollFile } from './rollFile.js'

const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note'
const START = 's-1,e1,2027-01-08 19:00:00,0,start,,Table-GM,,,,,,,,,,"Tusk session file version 1, foundry, started 2027-01-08 19:00:00 UTC"'
const ATTACK = 's-1,e2,,10,roll,PC-Alpha,Player-One,attack,Longsword,17,12,Monster-One,,,,,'
const DAMAGE = 's-1,e3,,14,roll,PC-Alpha,Player-One,damage,Longsword,8,,,,,e2,,Slashing'
const LOST = 's-1,e4,,20,damage,,Table-GM,,,8,,Monster-One,30,22,,,'
const end = (rows: number, total: number) => `s-1,e9,,30,end,,,,,${total},,,,,,,${rows} rows in this file`
const file = (...rows: string[]) => [HEAD, ...rows].join('\r\n')
const WHOLE = file(START, ATTACK, DAMAGE, LOST, end(5, 33))

const good = (text: string) => {
  const r = readRollFile(text)
  if (!r.ok) throw new Error(r.reason)
  expect(r.sessions).toHaveLength(1)
  return r.sessions[0]
}

describe('readRollFile', () => {
  it('reads rolls, losses, the date and the GM', () => {
    const { file: f, warnings } = good(`\uFEFF${WHOLE}`)
    expect(warnings).toEqual([])
    expect(f).toMatchObject({ sessionIds: ['s-1'], startedAt: '2027-01-08T19:00:00Z', gm: 'Table-GM' })
    expect(f.rolls.map((r) => [r.who, r.kind, r.total, r.cardId])).toEqual([
      ['PC-Alpha', 'attack', 17, 'e2'],
      ['PC-Alpha', 'damage', 8, 'e2'],
    ])
    expect(f.losses).toEqual([{ id: 'e4', seconds: 20, target: 'Monster-One', lost: 8, toZero: false, from: 30 }])
  })

  it('reads the same file after a spreadsheet saved it with semicolons, tabs or another row order', () => {
    const cells = (sep: string) =>
      WHOLE.split('\r\n').map((l) => l.replace(/"([^"]*)"|,/g, (m, quoted) => (quoted === undefined ? sep : `"${quoted}"`))).join('\n')
    expect(good(cells(';')).file).toEqual(good(WHOLE).file)
    expect(good(cells('\t')).file).toEqual(good(WHOLE).file)
    expect(good(file(LOST, end(5, 33), DAMAGE, START, ATTACK)).file).toEqual(good(WHOLE).file)
  })

  it('finds columns by name and ignores ones it does not know', () => {
    const more = WHOLE.split('\r\n').map((l, i) => `${i ? 'x' : 'colour'},${l}`).join('\r\n')
    expect(good(more).file).toEqual(good(WHOLE).file)
  })

  it.each([
    ['a file that was cut short', file(START, ATTACK, DAMAGE), /cut short/],
    ['a row taken out', file(START, ATTACK, LOST, end(5, 33)), /1 row is missing/],
    ['a row added', file(START, ATTACK, DAMAGE, LOST, DAMAGE.replace('e3', 'e5'), end(5, 33)), /1 more row than/],
    ['a number changed', WHOLE.replace(',17,', ',27,'), /was changed after/],
    ['a cell that is no longer a number', file(START, ATTACK, DAMAGE.replace(',8,', ',eight,'), LOST, end(5, 33)), /1 row could not be read/],
    ['damaged letters', WHOLE.replaceAll('PC-Alpha', 'PC-\uFFFDlpha'), /letters in this session were damaged/],
  ])('warns about %s and still reads the rest', (_name, text, warning) => {
    expect(good(text).warnings.join('\n')).toMatch(warning)
  })

  it.each([
    ['something else', 'name,price\nrope,1', /not a roll file/],
    ['an empty file', '', /not a roll file/],
    ['missing columns', WHOLE.replace('hp_before', 'before'), /Columns are missing from this file: hp_before/],
    ['a newer recorder', WHOLE.replace('version 1', 'version 2'), /newer dice recorder/],
    ['no rolls', file(START, end(2, 0)), /no dice rolls/],
  ])('refuses %s', (_name, text, reason) => {
    const r = readRollFile(text)
    expect(r.ok ? '' : r.reason).toMatch(reason)
  })

  it('marks a roll that was taken back, and keeps it', () => {
    const { file: f } = good(file(START, ATTACK, 's-1,e5,,12,correction,,,,,,,,,,e2,,', DAMAGE))
    expect(f.rolls.map((r) => r.cancelled)).toEqual([true, false])
  })

  it('collects several targets, gaps, private rolls and a kind Foundry could not name', () => {
    const { file: f } = good(
      file(
        START,
        ATTACK,
        's-1,e5,,10,aimed,,,,,,,Monster-One,,,e2,,',
        's-1,e6,,10,aimed,,,,,,,Monster-Two,,,e2,,',
        's-1,e7,,15,gap,,,,,,,Monster-Two,9,4,,,',
        's-1,e8,,16,hidden,,,,,,,,,,,,',
        's-1,e10,,18,roll,PC-Beta,Player-Two,mystery,Card,5,,,,,,,',
      ),
    )
    expect(f.rolls[0].targets).toEqual(['Monster-One', 'Monster-Two'])
    expect(f.rolls[1].kind).toBe('unknown')
    expect([f.gaps, f.hidden]).toEqual([[15], [16]])
  })

  it('takes off the apostrophe that guards a name from spreadsheets, and only that one', () => {
    const name = (n: string) => good(file(START, ATTACK.replace('PC-Alpha', n))).file.rolls[0].who
    expect(name("'=PC-Alpha")).toBe('=PC-Alpha')
    expect(name("'March 5")).toBe('March 5')
    expect(name("'PC-Alpha")).toBe("'PC-Alpha")
  })

  it('keeps every name to one short line, on the roll and on its target alike', () => {
    const long = `Monster-One ${'x'.repeat(500)}`
    const text = WHOLE.replaceAll('PC-Alpha', '"PC-Alpha\nand  more"').replaceAll('Monster-One', long)
    const { file: f, warnings } = good(text)
    expect(warnings).toEqual([])
    expect(f.rolls[0].who).toBe('PC-Alpha and more')
    expect(f.losses[0].target).toHaveLength(200)
    expect(f.rolls[0].targets).toEqual([f.losses[0].target])
  })

  it('reads a session out of its own kept rows again', () => {
    const first = good(WHOLE)
    expect(good(first.csv)).toEqual(first)
  })
})

describe('several sessions in one file', () => {
  const second = [START, ATTACK, DAMAGE, LOST, end(5, 33)].map((r) => r.replace('s-1', 's-2').replaceAll('2027-01-08', '2027-01-15'))
  const sessions = (text: string) => {
    const r = readRollFile(text)
    if (!r.ok) throw new Error(r.reason)
    return r.sessions
  }
  const about = (text: string) => sessions(text).map((s) => [s.file.startedAt?.slice(0, 10), s.file.rolls.length, s.warnings.length])
  const BOTH = [['2027-01-08', 2, 0], ['2027-01-15', 2, 0]]
  const FIRST = [START, ATTACK, DAMAGE, LOST, end(5, 33)]
  const bare = (rows: string[]) => rows.map((r) => r.replace(/^s-\d/, ''))

  it('goes by the session labels, oldest first, in whatever order the rows are, and checks each on its own', () => {
    expect(about(file(...FIRST, ...second))).toEqual(BOTH)
    expect(about(file(...second.flatMap((r, i) => [r, FIRST[i]]).reverse()))).toEqual(BOTH)
    expect(sessions(file(...FIRST, ...second.slice(0, 3))).map((s) => s.warnings.length)).toEqual([0, 1])
  })

  it('goes by start rows and long breaks where the labels are gone', () => {
    expect(about(file(...bare(FIRST), ...bare(second)))).toEqual(BOTH)
    const noStart = [ATTACK, DAMAGE, ATTACK.replace(',10,', ',9000,'), DAMAGE.replace(',14,', ',9004,')]
    expect(sessions(file(...bare(noStart))).map((s) => s.file.rolls.length)).toEqual([2, 2])
    const shortBreak = [ATTACK, DAMAGE, ATTACK.replace(',10,', ',4000,').replace('e2', 'e6')]
    expect(sessions(file(...bare(shortBreak))).map((s) => s.file.rolls.length)).toEqual([3])
  })

  it('joins two sessions of one evening on the first one’s clock, and splits them again from the kept rows', () => {
    const later = second.map((r) => r.replaceAll('2027-01-15 19', '2027-01-08 23'))
    const joined = joinSessions(sessions(file(...FIRST, ...later)))
    expect(joined.file.rolls.map((r) => r.seconds)).toEqual([10, 14, 4 * 3600 + 10, 4 * 3600 + 14])
    expect(new Set(joined.file.rolls.map((r) => r.id)).size).toBe(4)
    expect(joined.file.rolls[3].cardId).toBe(joined.file.rolls[2].id)
    expect(joinSessions(sessions(joined.csv))).toEqual(joined)
    // Whichever file was added first.
    expect(joinSessions(sessions(file(...FIRST, ...later)).reverse())).toEqual(joined)
  })

  it('joins the two halves of a long break again, each still knowing when it started', () => {
    const text = file(...bare([START, ATTACK, DAMAGE, ATTACK.replace(',10,', ',9000,').replace('e2', 'e6')]))
    expect(sessions(text).map((s) => [s.file.startedAt?.slice(0, 10), s.file.gm])).toEqual([['2027-01-08', 'Table-GM'], ['2027-01-08', 'Table-GM']])
    expect(joinSessions(sessions(text)).file.rolls.map((r) => r.seconds)).toEqual([10, 14, 9000])
  })

  it('keeps each roll’s own name when sessions are joined, so answers about it stand', () => {
    const later = [START.replaceAll('19:00:00', '23:00:00'), ATTACK.replace('e2', 'x2'), DAMAGE.replace('e3', 'x3').replace('e2', 'x2')].map((r) => r.replaceAll('s-1', 's-2'))
    const joined = joinSessions(sessions(file(START, ATTACK, DAMAGE, ...later)))
    expect(joined.file.rolls.map((r) => r.id)).toEqual(['e2', 'e3', 'x2', 'x3'])
  })

  it('knows when a game would be lost, and that tests may go', () => {
    expect(losesASession(['s-1', 's-2'], ['s-1'])).toBe(true)
    expect(losesASession(['s-1', 's-1 test:marked'], ['s-1'])).toBe(false)
    expect(losesASession(['s-1'], ['s-1', 's-2'])).toBe(false)
  })

  it('does not join sessions when one no longer says when it started', () => {
    expect(() => joinSessions(sessions(file(...FIRST, ...second.slice(1))))).toThrow(/no longer says when/)
  })
})

describe('which campaign of one Foundry game', () => {
  const evening = (id: string, day: string) => [START, ATTACK, DAMAGE].map((r) => r.replace('s-1', id).replaceAll('2027-01-08 19', day))
  const tagged = (rows: string[], tag: string) => [`${HEAD},campaign,campaign_id`, ...rows.map((r) => `${r},${tag}`)].join('\r\n')
  const sessions = (text: string) => {
    const check = readRollFile(text)
    if (!check.ok) throw new Error(check.reason)
    return check.sessions
  }
  const one = (text: string) => sessions(text)[0]
  const later = evening('s-2', '2027-01-08 21')

  it('is read when it is there, and nothing in an older file or one without', () => {
    expect(one(tagged(evening('s-1', '2027-01-08 19'), 'Harbour Run,c1')).file.campaign).toEqual({ id: 'c1', name: 'Harbour Run' })
    expect(one(tagged(evening('s-1', '2027-01-08 19'), ',')).file.campaign).toBeNull()
    expect(one(WHOLE).file.campaign).toBeNull()
  })

  it('stays when an older file is joined with a newer one, whichever came first', () => {
    const joined = joinSessions([one(file(START, ATTACK, DAMAGE)), one(tagged(later, 'Harbour Run,c1'))])
    expect(joined.file.campaign).toEqual({ id: 'c1', name: 'Harbour Run' })
    expect(joinSessions(sessions(joined.csv)).file).toEqual(joined.file)
  })

  it('never joins sessions of two campaigns', () => {
    const two = [one(tagged(evening('s-1', '2027-01-08 19'), 'Harbour Run,c1')), one(tagged(later, 'Harbour Run,c2'))]
    expect(canJoin(two)).toBe(false)
    expect(() => joinSessions(two)).toThrow(/different campaigns/)
  })
})
