// Copies of one Foundry session. The recorder sends a session again when it has
// grown, and may do so from an older copy of the world, so a copy never
// replaces rows it does not have itself.

import { isReadableSize, quote, table } from './rollFile.js'

export type SessionCopy = {
  session: string
  /** The rows' own ids, in the order of the file. */
  ids: string[]
  /** This session's rows as a file of its own. */
  csv: string
}

/** The sessions of a file, each with exactly its own rows. Rows without a
 *  session label or an id are not the recorder's and make the file unusable. */
export function copiesIn(text: string): SessionCopy[] | null {
  const cells = table(text.replace(/^\uFEFF/, ''))
  if (!isReadableSize(cells)) return null
  const [head = [], ...body] = cells
  const [session, id] = [head.indexOf('session'), head.indexOf('id')]
  if (session < 0 || id < 0 || !body.length || body.some((cells) => !cells[session] || !cells[id])) return null
  const own = new Map<string, string[][]>()
  for (const cells of body) {
    const rows = own.get(cells[session])
    if (rows) rows.push(cells)
    else own.set(cells[session], [cells])
  }
  return [...own].map(([label, rows]) => ({ session: label, ids: rows.map((cells) => cells[id]), csv: fileOf(head, rows) }))
}

const fileOf = (head: string[], rows: string[][]) => [head, ...rows].map((cells) => cells.map(quote).join(',')).join('\r\n')

/** The copy to keep: the newer one, unless the older holds rows it lacks. */
export function mergeCopies(kept: SessionCopy, next: SessionCopy): SessionCopy {
  const [before, now] = [new Set(kept.ids), new Set(next.ids)]
  if (kept.ids.every((id) => now.has(id))) return next
  if (next.ids.every((id) => before.has(id))) return kept
  // Both know something: every row of the newer one, then what only the older has.
  const [headBefore, ...rowsBefore] = table(kept.csv)
  const [head, ...rows] = table(next.csv)
  const known = alreadyKnown(head, rows)
  const from = head.map((column) => headBefore.indexOf(column))
  const only = rowsBefore.flatMap((cells, i) => (now.has(kept.ids[i]) ? [] : [{ id: kept.ids[i], cells: from.map((at) => cells[at] ?? '') }])).filter(({ cells }) => !known(cells))
  return { session: next.session, ids: [...next.ids, ...only.map((o) => o.id)], csv: fileOf(head, [...rows, ...only.map((o) => o.cells)]) }
}

/** Two GM screens may give one hit point change different ids, this far apart,
 *  and which of the two the recorder keeps can change. */
const SAME_CHANGE_SECONDS = 4
const AROUND = Array.from({ length: 2 * SAME_CHANGE_SECONDS + 1 }, (_, i) => i - SAME_CHANGE_SECONDS)

/** Whether the newer copy already says what a row of the older one does. A gap
 *  is worked out from the changes around it, so the newer copy knows better. */
function alreadyKnown(head: string[], rows: string[][]): (cells: string[]) => boolean {
  const [event, seconds, ...same] = ['event', 'seconds', 'target', 'hp_before', 'hp_after', 'total'].map((c) => head.indexOf(c))
  const keyOf = (cells: string[]) => [event, ...same].map((i) => cells[i]).join('|')
  const times = new Map<string, Set<number>>()
  for (const cells of rows) {
    if (cells[event] !== 'damage') continue
    const own = times.get(keyOf(cells))
    if (own) own.add(Number(cells[seconds]))
    else times.set(keyOf(cells), new Set([Number(cells[seconds])]))
  }
  // Whole seconds are looked up one by one: comparing every row with every
  // other would let two small files keep Tomes busy for minutes.
  return (cells) => {
    if (cells[event] !== 'damage') return cells[event] === 'gap'
    const own = times.get(keyOf(cells))
    return !!own && AROUND.some((by) => own.has(Number(cells[seconds]) + by))
  }
}

/** Whether a row both copies have says something else in the newer one. The
 *  first and last row count the others, so those always do. */
export function changesRows(kept: SessionCopy, next: SessionCopy): boolean {
  const rowsOf = ({ csv, ids }: SessionCopy) => {
    const [head, ...rows] = table(csv)
    const event = head.indexOf('event')
    return new Map(rows.flatMap((cells, i) => (cells[event] === 'start' || cells[event] === 'end' ? [] : [[ids[i], JSON.stringify(head.map((column, at) => [column, cells[at] ?? '']).filter(([, value]) => value))]])))
  }
  const before = rowsOf(kept)
  return [...rowsOf(next)].some(([id, row]) => before.has(id) && before.get(id) !== row)
}

/** Whether every row of `part` is in `whole` as it is, so there is nothing new
 *  in it. Naming its campaign afterwards changes no dice. */
export function holdsAll(whole: string, part: string): boolean {
  const diceOf = (csv: string) => {
    const [head = [], ...rows] = table(csv)
    const dice = head.flatMap((column, i) => (column === 'campaign' || column === 'campaign_id' ? [] : [i]))
    return [head, ...rows].map((cells) => dice.map((i) => quote(cells[i] ?? '')).join(','))
  }
  const rows = new Set(diceOf(whole))
  return diceOf(part).every((row) => rows.has(row))
}
