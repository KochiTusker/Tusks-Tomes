// The file Foundry saves: one row per event, one or several evenings in a
// file. Written by the dice recorder module; this is the only reader. Columns
// are found by name, unknown ones are ignored, and a problem is said rather
// than guessed around, because people open these files in a spreadsheet.
//
// Each evening is a session with its own label, start and end row. Where the
// labels are gone, long breaks between rows show where one evening ends. That
// split is a proposal: sessions the user gives to the same chronicle are read
// as one evening again (joinSessions). Tests the GM ran beside a game are
// sessions of their own (testStretches.ts).

import { nameIn, withoutTests, type Row, type TestKind } from './testStretches.js'

export const MAX_ROLL_FILE_CHARS = 5_000_000
const FILE_VERSION = 1

/** save: a saving throw, by the creature that makes it. other: a check,
 *  initiative. unknown: Foundry's data did not say. */
export type RollKind = 'attack' | 'damage' | 'healing' | 'save' | 'other' | 'unknown'

export type Roll = {
  id: string
  seconds: number
  who: string
  /** The Foundry user who rolled. */
  player: string
  /** Rolled by the GM of its session. */
  byGm: boolean
  kind: RollKind
  /** The weapon, spell or card. */
  card: string
  total: number
  /** The kept d20's face. */
  natural: number | null
  targets: string[]
  /** Rolls posted together in one chat card share this. */
  cardId: string
  /** Damage type; "Critical …" for a critical hit's extra dice. */
  note: string
  /** The number to beat: a save's own, or the target's armour class. */
  against: number | null
  /** What Foundry itself decided, whatever the numbers say. */
  ruling: 'made' | 'failed' | null
  /** Damage: what a creature that saves still takes. */
  onSave: 'half' | 'none' | 'full' | null
  /** The roll was taken back in Foundry. */
  cancelled: boolean
}

export type HitPointLoss = { id: string; seconds: number; target: string; lost: number; toZero: boolean; /** Hit points just before, or null when the file doesn't say. */ from: number | null }
export type HitPointGain = { seconds: number; target: string; /** Hit points just after. */ to: number | null }

export type RollFile = {
  /** Foundry's id for the evening; several after joinSessions. */
  sessionIds: string[]
  /** When Foundry started recording, or null if the file no longer says. */
  startedAt: string | null
  /** The GM's Foundry user name. */
  gm: string
  /** Which of the campaigns of one Foundry game it was. The id stays when the
   *  GM renames it. Null when there is one campaign, or the GM hasn't said. */
  campaign: { id: string; name: string } | null
  rolls: Roll[]
  losses: HitPointLoss[]
  gains: HitPointGain[]
  /** When hit points changed while nobody was recording. */
  gaps: number[]
  /** When a private roll was made that the GM chose to leave out. */
  hidden: number[]
}

export type RollFileCheck =
  | { ok: false; reason: string }
  | { ok: true; sessions: RollSession[] }

export type RollSession = {
  file: RollFile
  warnings: string[]
  /** This session's own rows, as a file of its own. */
  csv: string
  /** Not a game: rolls to try something out. */
  test: TestKind | null
}

/** Marks the tests of a session apart from its game. */
const TEST_MARK = ' test:'
export const foundryId = (s: RollSession) => s.file.sessionIds[0].split(TEST_MARK)[0]

/** A break this long in a file without labels may be the end of an evening. */
const LONG_BREAK_SECONDS = 90 * 60

const NEEDED = ['id', 'seconds', 'event', 'who', 'roll', 'total', 'target', 'hp_before', 'hp_after', 'refers_to', 'note']

/** What a GM is called where the file no longer says who it was. */
export const DM_WORDS = /^(the )?(dm|gm|dungeon ?master|game ?master)$/i

/** The recorder writes 25 columns. A few more may come; a flood of them, or of
 *  rows, is a file made to keep whoever reads it busy. */
const MAX_COLUMNS = 64
const MAX_CELLS = 2_000_000

/** Whether a file of these rows is small enough to look into. */
export const isReadableSize = ([head = [], ...body]: readonly string[][]) => head.length <= MAX_COLUMNS && head.length * body.length <= MAX_CELLS

const TOO_BIG = 'This file is far too big to be a roll file.'
const NOT_OURS = 'This is not a roll file from the Tusk dice recorder for Foundry.'

/** The writer puts an apostrophe before text a spreadsheet would change. */
function unguard(cell: string): string {
  const s = cell.slice(1)
  const risky =
    !/^\p{L}/u.test(s) ||
    /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s/-]?\d+$/i.test(s) ||
    /^(true|false)$/i.test(s)
  return cell.startsWith("'") && s !== '' && risky ? s : cell
}

/** Rows of cells. A spreadsheet in another language saves ; or tabs. */
export function table(text: string): string[][] {
  const head = text.slice(0, Math.max(0, text.search(/[\r\n]/)))
  const separator = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    if (row.some((c) => c !== '')) rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[i++]
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === separator) {
      row.push(cell)
      cell = ''
    } else if (c === '\n') endRow()
    else if (c !== '\r') cell += c
  }
  endRow()
  return rows
}

/** A row, with its cells exactly as they were in the file. */
type RawRow = { row: Row; cells: string[] }

const numberIn = (cell: string): number | null => (cell.trim() === '' ? null : Number(cell))

const ROLL_KINDS: readonly RollKind[] = ['attack', 'damage', 'healing', 'save', 'other']
const ON_SAVE = ['half', 'none', 'full'] as const
const RULINGS: Record<string, Roll['ruling']> = { pass: 'made', hit: 'made', fail: 'failed', miss: 'failed' }

/** Whether an attack hit or a save was made. Null when the file does not say
 *  what it had to beat. */
export function madeIt(roll: Roll): boolean | null {
  if (roll.ruling) return roll.ruling === 'made'
  if (roll.kind === 'attack' && (roll.natural === 20 || roll.natural === 1)) return roll.natural === 20
  return roll.against === null ? null : roll.total >= roll.against
}

const rollKind = (s: string): RollKind => ROLL_KINDS.find((k) => k === s) ?? 'unknown'

export function readRollFile(text: string): RollFileCheck {
  if (text.length > MAX_ROLL_FILE_CHARS) return { ok: false, reason: TOO_BIG }
  const cells = table(text.replace(/^\uFEFF/, ''))
  if (!isReadableSize(cells)) return { ok: false, reason: TOO_BIG }
  const [head = [], ...body] = cells
  const columns = head.map((c) => c.trim().toLowerCase())
  const missing = NEEDED.filter((c) => !columns.includes(c))
  if (missing.length > NEEDED.length / 2) return { ok: false, reason: NOT_OURS }
  if (missing.length) return { ok: false, reason: `Columns are missing from this file: ${missing.join(', ')}. Save it from Foundry again.` }

  const all: RawRow[] = body.map((cells) => ({ cells, row: Object.fromEntries(columns.map((c, i) => [c, unguard(cells[i] ?? '')])) }))
  if (all.some(({ row }) => Number(/version (\d+)/.exec(row.event === 'start' ? row.note : '')?.[1] ?? FILE_VERSION) > FILE_VERSION)) {
    return { ok: false, reason: 'This file comes from a newer dice recorder than this Tomes can read. Update Tomes first.' }
  }
  const sessions = bySession(all).flatMap((part) => {
    const whole = readSession(part.map((r) => r.row))
    if (!whole) return []
    const csvOf = (rows: readonly RawRow[]) => [head, ...rows.map((r) => r.cells)].map((cells) => cells.map(quote).join(',')).join('\r\n')
    const split = withoutTests(part, whole.file.gm)
    if (split.length < 2) return [{ ...whole, csv: csvOf(part), test: split[0]?.test ?? null }]
    return split.flatMap(({ test, rows }) => {
      const session = readSession(rows.map((r) => r.row))
      if (!session) return []
      const [id] = whole.file.sessionIds
      // What was wrong with the file was wrong with all of it.
      return [{ warnings: whole.warnings, file: { ...session.file, sessionIds: [test ? `${id}${TEST_MARK}${test}` : id] }, csv: csvOf(rows), test }]
    })
  })
  if (!sessions.length) return { ok: false, reason: 'There are no dice rolls in this file.' }
  return { ok: true, sessions: sessions.sort(byStart) }
}

const byTime = (a: { seconds: number }, b: { seconds: number }) => a.seconds - b.seconds

/** First to last; the label settles a tie, so the order is always the same. */
function byStart(x: RollSession, y: RollSession): number {
  const [a, b] = [x.file, y.file]
  return (
    (a.startedAt ?? '').localeCompare(b.startedAt ?? '') || a.rolls[0].seconds - b.rolls[0].seconds || a.sessionIds.join().localeCompare(b.sessionIds.join())
  )
}

export const quote = (cell: string) => (/[",;\t\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)

/** Rows by session label; rows without one by long breaks and restarts. */
function bySession(all: readonly RawRow[]): RawRow[][] {
  const labelled = new Map<string, RawRow[]>()
  const parts: RawRow[][] = []
  let last = 0
  for (const r of all) {
    const label = r.row.session
    if (label) {
      const own = labelled.get(label)
      if (own) own.push(r)
      else labelled.set(label, [r])
      continue
    }
    const seconds = Number(r.row.seconds || last)
    if (!parts.length || r.row.event === 'start' || seconds < last) parts.push([])
    // The rest after a long break still counts from the same start row.
    else if (seconds - last >= LONG_BREAK_SECONDS) parts.push(parts.at(-1)!.filter((x) => x.row.event === 'start'))
    parts.at(-1)!.push(r)
    last = seconds
  }
  return [...labelled.values(), ...parts]
}

function readSession(rows: readonly Row[]): Omit<RollSession, 'csv' | 'test'> | null {
  const seen = new Set<string>()
  const start = rows.find((r) => r.event === 'start')
  const gm = nameIn(start?.player)
  const warnings: string[] = []
  const end = rows.find((r) => r.event === 'end')
  if (!end) warnings.push('The end of this session is missing, so the file may be cut short. Rolls after its last row are not here.')
  else {
    const expected = Number.parseInt(end.note, 10)
    const sum = rows.reduce((n, r) => n + (r === end ? 0 : numberIn(r.total) || 0), 0)
    if (Number.isFinite(expected) && expected !== rows.length) {
      const gone = expected - rows.length
      warnings.push(
        gone > 0
          ? `${gone} row${gone === 1 ? ' is' : 's are'} missing from this session.`
          : `This session has ${-gone} more row${gone === -1 ? '' : 's'} than Foundry saved.`,
      )
    } else if (sum !== numberIn(end.total)) warnings.push('A number in this session was changed after Foundry saved it.')
  }
  if (rows.some((r) => Object.values(r).some((c) => c.includes('\uFFFD')))) warnings.push('Some letters in this session were damaged when it was saved again, so some names may not match.')

  const cancelled = new Set(rows.filter((r) => r.event === 'correction').map((r) => r.refers_to))
  const aimed = new Map<string, string[]>()
  for (const r of rows) {
    if (r.event !== 'aimed') continue
    const targets = aimed.get(r.refers_to)
    if (targets) targets.push(nameIn(r.target))
    else aimed.set(r.refers_to, [nameIn(r.target)])
  }

  const rolls: Roll[] = []
  const losses: HitPointLoss[] = []
  const gains: HitPointGain[] = []
  const gaps: number[] = []
  const hidden: number[] = []
  let unreadable = 0
  for (const r of rows) {
    if (!r.id || seen.has(r.id)) continue
    seen.add(r.id)
    if (!['roll', 'damage', 'heal', 'gap', 'hidden'].includes(r.event)) continue
    const seconds = numberIn(r.seconds)
    const total = numberIn(r.total)
    const from = numberIn(r.hp_before)
    const to = numberIn(r.hp_after)
    if (seconds === null || [seconds, total, from, to].some((n) => Number.isNaN(n)) || (total === null && (r.event === 'roll' || r.event === 'damage'))) {
      unreadable += 1
      continue
    }
    if (r.event === 'gap') gaps.push(seconds)
    else if (r.event === 'hidden') hidden.push(seconds)
    else if (r.event === 'damage') losses.push({ id: r.id, seconds, target: nameIn(r.target), lost: total!, toZero: to === 0, from })
    else if (r.event === 'heal') gains.push({ seconds, target: nameIn(r.target), to })
    else {
      const natural = numberIn(r.natural ?? '')
      const against = numberIn(r.against ?? '')
      rolls.push({
        id: r.id,
        seconds,
        who: nameIn(r.who),
        player: nameIn(r.player),
        byGm: r.role ? r.role === 'gm' : gm ? nameIn(r.player) === gm : DM_WORDS.test(r.player ?? ''),
        kind: rollKind(r.roll),
        card: nameIn(r.with),
        total: total!,
        natural: Number.isNaN(natural) ? null : natural,
        targets: aimed.get(r.id) ?? (r.target ? [nameIn(r.target)] : []),
        cardId: r.refers_to || r.id,
        note: r.note,
        against: Number.isNaN(against) ? null : against,
        ruling: RULINGS[r.result ?? ''] ?? null,
        onSave: ON_SAVE.find((s) => s === r.on_save) ?? null,
        cancelled: cancelled.has(r.id),
      })
    }
  }
  if (unreadable) warnings.push(`${unreadable} row${unreadable === 1 ? '' : 's'} could not be read and ${unreadable === 1 ? 'was' : 'were'} left out.`)
  if (!rolls.length) return null

  const tagged = rows.find((r) => r.campaign_id)

  // Sorted by time, whatever order a spreadsheet left the rows in.
  const started = /started (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC/.exec(start?.note ?? '')
  return {
    warnings,
    file: {
      // A session without a label is known by its first roll.
      sessionIds: [rows.find((r) => r.session)?.session ?? `${start?.note ?? ''} ${rolls[0].id}`.trim()],
      startedAt: started ? `${started[1]}T${started[2]}Z` : null,
      gm,
      campaign: tagged ? { id: tagged.campaign_id.slice(0, 100), name: nameIn(tagged.campaign || tagged.campaign_id).slice(0, 100) } : null,
      rolls: rolls.sort(byTime),
      losses: losses.sort(byTime),
      gains: gains.sort(byTime),
      gaps: gaps.sort((a, b) => a - b),
      hidden: hidden.sort((a, b) => a - b),
    },
  }
}

const campaignsIn = (sessions: readonly RollSession[]) => new Set(sessions.flatMap((s) => s.file.campaign?.id ?? [])).size

/** Sessions can only be read as one evening on one clock: each says when it
 *  started, or none does and they are stretches of one file, one after the
 *  other. */
export function canJoin(sessions: readonly RollSession[]): boolean {
  if (campaignsIn(sessions) > 1) return false
  const files = [...sessions].sort(byStart).map((s) => s.file)
  // A game and the tests beside it share a clock already.
  if (new Set(sessions.map(foundryId)).size === 1) return true
  return (
    files.every((f) => f.startedAt) ||
    (files.every((f) => !f.startedAt) && files.every((f, i) => i === 0 || f.rolls[0].seconds > files[i - 1].rolls.at(-1)!.seconds))
  )
}

/** Whether saving these sessions in place of those would lose a game. Tests
 *  may go: leaving them out is how a user corrects them. */
export const losesASession = (saved: readonly string[], next: readonly string[]): boolean =>
  saved.some((id) => !next.includes(id) && !(id.includes(TEST_MARK) && next.includes(id.split(TEST_MARK)[0])))

/** Several sessions of one evening as one, on the first one's clock: a break
 *  long enough for the recorder to start a new session, or a split file. */
export function joinSessions(given: readonly RollSession[]): RollSession {
  if (given.length === 1) return given[0]
  if (campaignsIn(given) > 1) throw new Error("These sessions can't be read as one evening, because Foundry says they are of different campaigns.")
  if (!canJoin(given)) {
    throw new Error("These sessions can't be read as one evening, because the file no longer says when each of them started. Save it from Foundry again.")
  }
  const sessions = [...given].sort(byStart)
  const [first] = sessions
  const start = (s: RollSession) => (s.file.startedAt ? Date.parse(s.file.startedAt) / 1000 : 0)
  const ids = [...new Set(sessions.map(foundryId))]
  const files = sessions.map((session) => {
    const { file } = session
    const i = ids.indexOf(foundryId(session))
    const by = start(session) - start(first)
    // An id stays as it is, so that an answer given while this session was
    // saved alone still finds its turn. Only one that another session uses
    // too is told apart.
    const others = new Set(sessions.filter((s) => ids.indexOf(foundryId(s)) < i).flatMap((s) => [...s.file.rolls, ...s.file.losses].map((r) => r.id)))
    const clash = [...file.rolls, ...file.losses].some((r) => others.has(r.id))
    const own = (id: string) => (clash ? `${i}:${id}` : id)
    return {
      rolls: file.rolls.map((r) => ({ ...r, seconds: r.seconds + by, id: own(r.id), cardId: own(r.cardId) })),
      losses: file.losses.map((l) => ({ ...l, seconds: l.seconds + by, id: own(l.id) })),
      gains: file.gains.map((g) => ({ ...g, seconds: g.seconds + by })),
      gaps: file.gaps.map((g) => g + by),
      hidden: file.hidden.map((h) => h + by),
    }
  })
  // One start row for each of Foundry's sessions.
  const ownRows = (s: RollSession, i: number) => {
    const rows = s.csv.split('\r\n').slice(1)
    const known = sessions.slice(0, i).some((o) => foundryId(o) === foundryId(s))
    return (known ? rows.filter((r) => !sessions.some((o) => o.csv.split('\r\n')[1] === r)) : rows).join('\r\n')
  }
  // New columns are only ever added at the end, so the longest head fits the
  // rows of an older recorder too.
  const head = sessions.map((s) => s.csv.split('\r\n', 1)[0]).reduce((a, b) => (b.length > a.length ? b : a))
  return {
    warnings: [...new Set(sessions.flatMap((s) => s.warnings))],
    test: null,
    csv: [head, ...sessions.map(ownRows)].join('\r\n'),
    file: {
      ...first.file,
      campaign: sessions.find((s) => s.file.campaign)?.file.campaign ?? null,
      sessionIds: sessions.flatMap((s) => s.file.sessionIds),
      rolls: files.flatMap((f) => f.rolls).sort(byTime),
      losses: files.flatMap((f) => f.losses).sort(byTime),
      gains: files.flatMap((f) => f.gains).sort(byTime),
      gaps: files.flatMap((f) => f.gaps),
      hidden: files.flatMap((f) => f.hidden),
    },
  }
}

/** The rows a record kept, read again. */
export function readKeptRows(csv: string): RollFile {
  const check = readRollFile(csv)
  if (!check.ok) throw new Error(check.reason)
  return joinSessions(check.sessions).file
}
