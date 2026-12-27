// Who did what a card counts, worked out from each time it happened.

import { CRIME_GRADES } from '../contracts/foundMoments.js'
import type { CardRow, RowEvent } from '../contracts/madeWrapped.js'

/** By who did it, most first. One thing that two heroes did is in both their
 *  rows. Of as many crimes, the graver come first. `worked`: also how many of
 *  theirs did. */
export function rowsOf(events: readonly RowEvent[], worked: boolean): CardRow[] {
  return [...new Set(events.flatMap((e) => e.who))].map((name): CardRow => {
    const theirs = events.filter((e) => e.who.includes(name))
    const gravest = CRIME_GRADES.filter((g) => theirs.some((e) => e.grade === g)).pop()
    return { name, count: theirs.length, ...(worked && { of: theirs.filter((e) => e.worked).length }), ...(gravest && { gravest }) }
  }).sort((a, b) => b.count - a.count || rank(b) - rank(a))
}

const rank = ({ gravest }: CardRow) => (gravest ? CRIME_GRADES.indexOf(gravest) : -1)
