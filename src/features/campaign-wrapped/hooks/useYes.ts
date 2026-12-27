import { useCost } from './useCost'
import { SESSION_LETTERS } from '@shared/engine/pipeline/readingPrice'
import type { ReadingPrice } from '@shared/wrapped/readingYes'

/** What reading each new session costs, and a yes to that: `save` gets the
 *  settings that hold it, with what it covers. */
export function useYes(looks = 0) {
  const { cost, agree } = useCost(SESSION_LETTERS, 'session', looks)
  const yes = (save: (settings: { wrappedReads: true; wrappedReadsPaidBy: ReadingPrice['paidBy']; wrappedReadsUsd: number }) => Promise<void> | void) =>
    agree(({ price }) => save({ wrappedReads: true, wrappedReadsPaidBy: price.paidBy, wrappedReadsUsd: price.usd }))
  return { cost, yes }
}
