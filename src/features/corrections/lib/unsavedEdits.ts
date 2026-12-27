// What the Glossary and Speakers cards share about edits that are not saved yet.
import { askBeforeLeaving } from '@/platform/lib/leaveGuard'

/** Holds a card's unsaved edits while another tab is open. A tab's cards are
 *  taken off the page when the user looks at another one, often to check how a
 *  name is spelled, and what they typed has to be there when they come back. */
export function unsavedEdits<T>() {
  let held: { base: string; doc: T } | null = null
  let letGo: (() => void) | null = null
  const drop = () => {
    held = null
    letGo?.()
    letGo = null
  }
  return {
    /** Keep `doc`, edited from the saved list `base`. */
    keep(base: T, doc: T) {
      held = { base: JSON.stringify(base), doc }
      letGo ??= askBeforeLeaving(() => true)
    },
    drop,
    /** The edits, for a card that has just loaded `saved`. They are let go when
     *  the list was changed elsewhere since: saving them would undo that. */
    bringBack(saved: T): { doc: T } | 'changed elsewhere' | null {
      if (!held) return null
      if (held.base === JSON.stringify(saved)) return { doc: held.doc }
      drop()
      return 'changed elsewhere'
    },
  }
}

export const CHANGED_ELSEWHERE = 'was changed elsewhere, so the edits you had not saved were let go.'

/** The rows to show after a save: the saved ones as the server has them, and in
 *  their own place those begun but not ready to save. Blank rows go. */
export function rowsAfterSave<R>(
  rows: R[],
  saved: R[],
  is: { ready: (row: R) => boolean; begun: (row: R) => boolean },
): R[] {
  let next = 0
  return rows.flatMap((row) => (is.ready(row) ? [saved[next++]] : is.begun(row) ? [row] : []))
}

/** The rows to save when the list may have been saved in another window since
 *  `base` was loaded: this window's edits, and that window's too. Where both
 *  changed the same row, this one's is kept, once it is `ready` to be saved. */
export function withChangesElsewhere<R>(
  base: R[],
  mine: R[],
  now: R[],
  key: (row: R) => string,
  ready: (row: R) => boolean,
): R[] {
  const same = (a: R) => (b: R) => JSON.stringify(a) === JSON.stringify(b)
  const named = (a: R) => (b: R) => key(a).trim() === key(b).trim()
  const kept = mine.flatMap((row) => {
    if (!base.some(same(row))) return [row]
    const there = now.find(same(row)) ?? now.find((r) => named(row)(r) && !base.some(same(r)))
    return there ? [there] : []
  })
  const added = now.filter((row) => !base.some(named(row)) && !kept.some((r) => ready(r) && named(row)(r)))
  return [...kept, ...added]
}
