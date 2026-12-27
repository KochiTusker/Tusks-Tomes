import { describe, expect, it } from 'vitest'
import { canJoin, joinSessions, readKeptRows, readRollFile } from './rollFile.js'

const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note'
const MIN = 60
type Here = number | ''
let n = 0
/** Rows of one session, with the columns that tell tests apart or without. */
function session(label: string, day: string, rows: { at: number; by: 'gm' | 'player'; here?: Here; test?: boolean }[], known = true) {
  const tail = (test: boolean, here: Here, role: string) => (known ? `,${test ? 'yes' : ''},${here},${role}` : '')
  return [
    `${label},${label}-start,,0,start,,Table-GM,,,,,,,,,,"Tusk session file version 1, foundry, started ${day} 18:00:00 UTC"${tail(false, '', '')}`,
    ...rows.map(({ at, by, here = '', test = false }) =>
      `${label},r${++n},,${at},roll,${by === 'gm' ? 'Monster-One,Table-GM' : 'PC-Alpha,Player-One'},attack,,15,,,,,,,${tail(test, here, by)}`),
  ]
}
const game = (from: number, here: Here = 3) => [
  { at: from, by: 'player' as const, here }, { at: from + 5 * MIN, by: 'gm' as const, here }, { at: from + 25 * MIN, by: 'player' as const, here },
]
const trial = (from: number, here: Here = 0, test = false) => [0, 2, 4].map((m) => ({ at: from + m * MIN, by: 'gm' as const, here, test }))
function read(rows: string[], known = true) {
  const check = readRollFile([HEAD + (known ? ',test,players_here,role' : ''), ...rows].join('\r\n'))
  if (!check.ok) throw new Error(check.reason)
  return check.sessions
}
const about = (rows: string[], known = true) => read(rows, known).map((s) => `${s.file.startedAt!.slice(8, 10)} ${s.test ?? 'game'} ${s.file.rolls.length}`)

describe('tests beside a game', () => {
  it('takes them out of three games, tests, then two more games', () => {
    const rows = [
      ...session('s1', '2027-01-08', game(3600)),
      ...session('s2', '2027-01-15', game(3600)),
      // Tried something out an hour after this game, in the same block.
      ...session('s3', '2027-01-22', [...game(3600), ...trial(9000)]),
      ...session('s4', '2027-01-25', trial(0)),
      ...session('s5', '2027-01-29', [...trial(0, 0, true), ...game(3600)]),
      ...session('s6', '2027-02-05', game(3600)),
    ]
    expect(about(rows)).toEqual(['08 game 3', '15 game 3', '22 game 3', '22 looks 3', '25 looks 3', '29 marked 3', '29 game 3', '05 game 3'])
  })

  it('never calls it a test when a player rolled or was there, however little they rolled', () => {
    expect(about(session('s1', '2027-01-08', trial(0, 2)))).toEqual(['08 game 3'])
    expect(about(session('s1', '2027-01-08', [...trial(0, ''), { at: 300, by: 'player', here: '' }]))).toEqual(['08 game 4'])
    expect(about(session('s1', '2027-01-08', [...trial(0), { at: 300, by: 'player', here: 0 }]))).toEqual(['08 game 4'])
  })

  it('keeps the game whole through a long talk or a moment without anybody', () => {
    expect(about(session('s1', '2027-01-08', [...game(0), ...trial(4000, 3), ...game(8000)]))).toEqual(['08 game 9'])
    expect(about(session('s1', '2027-01-08', [...game(0), ...trial(26 * MIN), ...game(32 * MIN)]))).toEqual(['08 game 9'])
  })

  it('goes by who rolled in a file that does not say who was there', () => {
    const old = (rows: Parameters<typeof session>[2]) => about(session('s1', '2027-01-08', rows, false), false)
    expect(old(game(0))).toEqual(['08 game 3'])
    expect(old([...trial(0), ...game(3600), ...trial(9000)])).toEqual(['08 looks 6', '08 game 3'])
    expect(old([...game(0), ...trial(4000), ...game(8000)])).toEqual(['08 game 9'])
    expect(old([...game(0), ...trial(27 * MIN)])).toEqual(['08 game 6'])
    expect(old(trial(0))).toEqual(['08 looks 3'])
    // However the GM's user name is spaced.
    const spaced = session('s1', '2027-01-08', trial(0), false).map((row) => row.replace('Table-GM', ' Table  GM'))
    expect(about(spaced, false)).toEqual(['08 looks 3'])
  })

  it('puts a test back into its game, and reads the kept rows the same way again', () => {
    const sessions = read(session('s1', '2027-01-08', [...trial(0), ...game(3600)]))
    expect(sessions.map((s) => s.file.sessionIds)).toEqual([['s1 test:looks'], ['s1']])
    expect(canJoin(sessions)).toBe(true)
    const joined = joinSessions(sessions)
    expect(joined.file.rolls.map((r) => r.seconds)).toEqual([0, 120, 240, 3600, 3900, 5100])
    expect(new Set(joined.file.rolls.map((r) => r.id)).size).toBe(6)
    expect(readKeptRows(joined.csv).rolls).toEqual(joined.file.rolls)
    expect(readKeptRows(sessions[1].csv).rolls).toEqual(sessions[1].file.rolls)
  })
})
