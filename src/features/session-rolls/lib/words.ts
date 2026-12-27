// How an evening is named on screen.

import type { RollFile } from '@shared/rolls/rollFile'

/** In the user's own time zone. */
export const eveningDate = (startedAt: string | null): string =>
  startedAt ? new Date(startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'an unknown date'

/** A moment of the evening by the clock on the wall. */
export const timeAt = (startedAt: string | null, seconds: number): string =>
  startedAt ? new Date(Date.parse(startedAt) + seconds * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''

/** From its first roll to its last. */
export const eveningTimes = ({ startedAt, rolls }: Pick<RollFile, 'startedAt' | 'rolls'>): string =>
  startedAt ? `${timeAt(startedAt, rolls[0].seconds)} to ${timeAt(startedAt, rolls.at(-1)!.seconds)}` : ''

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
