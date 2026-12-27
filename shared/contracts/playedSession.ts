// When a session was played and how long it ran, as saved with its chronicle.
// Filled in from the recording where the recording says so, corrected by the
// user, and left out when unknown: nothing here is ever guessed.

export type Played = {
  /** The day it began, YYYY-MM-DD, at the table's own local time. */
  playedOn?: string
  /** The time it began, HH:MM, at the table's own local time. */
  playedFrom?: string
  /** From start to end, breaks included. */
  playedMinutes?: number
  /** How much was recorded, when only that is known: up to the last word, and
   *  without the breaks between the parts of a recording. */
  recordedMinutes?: number
  /** The day Tomes transcribed its recording, YYYY-MM-DD. A record of the work,
   *  not of the game: never shown as the day it was played, nor corrected. */
  transcribedOn?: string
}

/** A change to them: null empties one. */
export type PlayedChange = { [K in Exclude<keyof Played, 'transcribedOn' | 'recordedMinutes'>]: Played[K] | null }

const DAY_MINUTES = 24 * 60

const two = (n: number) => String(n).padStart(2, '0')

/** The day a moment falls on, YYYY-MM-DD, where this code runs. */
export const dayOf = (at: Date): string => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`

const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) return false
  // 31 February rolls over into March, so it does not come back the same.
  const day = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(v)
}
const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const isLength = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= DAY_MINUTES

/** The fields `from` names, checked. A null comes back as undefined, so spreading
 *  the result empties that field; anything unusable is left out. */
export function readPlayed(from: { [K in keyof Played]?: unknown }): Played {
  const { playedOn, playedFrom, playedMinutes, recordedMinutes, transcribedOn } = from
  return {
    ...(playedOn === null ? { playedOn: undefined } : isDay(playedOn) && { playedOn }),
    ...(playedFrom === null ? { playedFrom: undefined } : isTime(playedFrom) && { playedFrom }),
    ...(playedMinutes === null ? { playedMinutes: undefined } : isLength(playedMinutes) && { playedMinutes }),
    ...(isLength(recordedMinutes) && { recordedMinutes }),
    ...(isDay(transcribedOn) && { transcribedOn }),
  }
}
