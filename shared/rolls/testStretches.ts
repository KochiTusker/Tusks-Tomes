// A GM tries things out in Foundry between games: abilities, traps, a whole
// fight of monsters. Those rolls are in the same file, often in the same
// session as a game an hour later. This takes them apart, so that no test ends
// up in a total. It only sorts rows; what is a test in the end is the user's
// to say.

/** marked: the GM's Testing switch was on. looks: no player was there. */
export type TestKind = 'marked' | 'looks'

/** A row by column name. */
export type Row = Record<string, string>

/** A pause this long can separate a game from a test beside it. */
const PAUSE_SECONDS = 30 * 60

type Stretch<T> = {
  rows: T[]
  from: number
  to: number
  marked: boolean
  /** Whether players were connected. Null: the file does not say. */
  players: boolean | null
  /** A player rolled. */
  played: boolean
}

/** A name as one short line: it goes on screen and to the AI. */
const NAME_MAX_CHARS = 200
export const nameIn = (cell = '') => cell.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX_CHARS)

/** Rows that say something about the session, not about a moment in it. */
const isFrame = (r: Row) => r.event === 'start' || r.event === 'end'

function stretches<T extends { row: Row }>(all: readonly T[], gm: string): Stretch<T>[] {
  const out: Stretch<T>[] = []
  const timed = all.filter((r) => !isFrame(r.row)).sort((a, b) => Number(a.row.seconds) - Number(b.row.seconds))
  for (const r of timed) {
    const { seconds, test, players_here: here = '', role, player = '', event } = r.row
    const at = Number(seconds)
    const last = out.at(-1)
    const marked = test === 'yes'
    const players = here.trim() === '' ? (last && !last.marked && !marked ? last.players : null) : Number(here) > 0
    const byPlayer = event === 'roll' && (role ? role === 'player' : gm !== '' && player !== '' && nameIn(player) !== gm)
    const same = last && last.marked === marked && (marked || last.players === players) && at - last.to < PAUSE_SECONDS
    const stretch = same ? last : { rows: [], from: at, to: at, marked, players, played: false }
    if (!same) out.push(stretch)
    stretch.rows.push(r)
    stretch.to = at
    stretch.played ||= byPlayer
  }
  return out
}

/** The rows of one session as a game and what is, or looks like, a test. */
export function withoutTests<T extends { row: Row }>(all: readonly T[], gm: string): { test: TestKind | null; rows: T[] }[] {
  const parts = stretches(all, gm)
  const isGame = (s: Stretch<T>) => !s.marked && (s.played || s.players === true)
  const first = parts.findIndex(isGame)
  const last = parts.map(isGame).lastIndexOf(true)
  const kindOf = (s: Stretch<T>, i: number): TestKind | null => {
    if (s.marked) return 'marked'
    if (isGame(s)) return null
    // In the middle of a game: the DM's own fight after a long talk, or
    // everybody dropping out for a moment.
    const within = i > first && i < last
    return within && (s.players === null || s.to - s.from < PAUSE_SECONDS) ? null : 'looks'
  }
  const kinds = new Map<T, TestKind | null>()
  parts.forEach((s, i) => s.rows.forEach((r) => kinds.set(r, kindOf(s, i))))
  // A roll and what was later said about it stay together.
  const byId = new Map(all.map((r) => [r.row.id, r]))
  for (const r of kinds.keys()) {
    const about = r.row.event === 'correction' || r.row.event === 'aimed' ? byId.get(r.row.refers_to) : undefined
    if (about && kinds.has(about)) kinds.set(r, kinds.get(about)!)
  }
  return ([null, 'marked', 'looks'] as const).flatMap((test) => {
    const own = all.filter((r) => kinds.get(r) === test)
    // Its first row says when the clock started. The end row counts them all.
    return own.length ? [{ test, rows: [...all.filter((r) => r.row.event === 'start'), ...own] }] : []
  })
}
