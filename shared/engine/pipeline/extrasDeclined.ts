// The parts of a session Extras has nothing from because the AI wouldn't do
// them, kept with the extras so that the user is told wherever they are shown.

import { EXTRAS_CATEGORIES, type DeclinedPart, type ExtrasCategory, type UncheckedLists } from './types.js'

/** What stands in for a declined part's answer: empty lists, and a mark that
 *  tells it apart from a part with nothing worth keeping. */
export const DECLINED_REPLY = '{"jests":[],"gore":[],"quotes":[],"declined":true}'

const OPENING_CHARS = 120

/** `lists` narrows a part to the lists that were asked for. */
export function declinedPart(
  chunk: string,
  index: number,
  total: number,
  lists?: readonly ExtrasCategory[],
): DeclinedPart {
  const text = chunk.trim().replace(/\s+/g, ' ')
  const opening = text.length > OPENING_CHARS ? `${text.slice(0, OPENING_CHARS).trimEnd()}…` : text
  return { part: index + 1, of: total, opening, ...named(lists) }
}

function named(lists: readonly ExtrasCategory[] | undefined): Pick<DeclinedPart, 'lists'> {
  return !lists || EXTRAS_CATEGORIES.every((c) => lists.includes(c)) ? {} : { lists: [...lists] }
}

const listsOf = (d: DeclinedPart): readonly ExtrasCategory[] => d.lists ?? EXTRAS_CATEGORIES

/** Both lists together, each part once; undefined when there is none. */
export function mergeDeclined(a: DeclinedPart[] | undefined, b: DeclinedPart[] | undefined): DeclinedPart[] | undefined {
  const all = [...(a ?? [])]
  for (const next of b ?? []) {
    const at = all.findIndex((d) => d.part === next.part && d.of === next.of)
    if (at < 0) all.push(next)
    else {
      const { lists: _, ...rest } = all[at]
      const both = EXTRAS_CATEGORIES.filter((c) => listsOf(all[at]).includes(c) || listsOf(next).includes(c))
      all[at] = { ...rest, ...named(both) }
    }
  }
  return all.length > 0 ? all : undefined
}

/** What still stands once these lists have been written again. */
export function stillDeclined(
  declined: DeclinedPart[] | undefined,
  redone: readonly ExtrasCategory[],
): DeclinedPart[] | undefined {
  const left = (declined ?? []).flatMap(({ lists, ...d }) => {
    const missing = (lists ?? EXTRAS_CATEGORIES).filter((c) => !redone.includes(c))
    return missing.length > 0 ? [{ ...d, ...named(missing) }] : []
  })
  return left.length > 0 ? left : undefined
}

/** The last looks still missed: what `fresh` says of the lists just redone, and
 *  what `prior` says of the ones carried over. */
export function stillUnchecked(
  prior: UncheckedLists | undefined,
  redone: readonly ExtrasCategory[],
  fresh: UncheckedLists | undefined,
): UncheckedLists | undefined {
  const missed = (['sort', 'laughs'] as const).flatMap((check) => {
    const lists = EXTRAS_CATEGORIES.filter((c) => (redone.includes(c) ? fresh : prior)?.[check]?.includes(c))
    return lists.length > 0 ? [[check, lists] as const] : []
  })
  return missed.length > 0 ? Object.fromEntries(missed) : undefined
}
