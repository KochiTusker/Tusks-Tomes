import { dayOf, type Played } from '@shared/contracts/playedSession'

const length = (minutes: number): string =>
  [minutes >= 60 && `${Math.floor(minutes / 60)} h`, minutes % 60 > 0 && `${minutes % 60} min`].filter(Boolean).join(' ')

/** "13 November 2026". Midnight here, not in Greenwich, or the day before
 *  shows west of it. */
export const dayWords = (day: string): string =>
  new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** The day a list shows for a session: when it was played, or when it was
 *  saved while nobody has said. */
export const sessionDay = (s: { playedOn?: string; createdAt: string }): string => dayWords(s.playedOn ?? dayOf(new Date(s.createdAt)))

/** "13 November 2026, from 19:05, for 3 h 40 min", with only what is known;
 *  '' when nothing is. */
export function playedWords({ playedOn, playedFrom, playedMinutes, recordedMinutes }: Played): string {
  return [
    playedOn && dayWords(playedOn),
    playedFrom && `from ${playedFrom}`,
    playedMinutes ? `for ${length(playedMinutes)}` : recordedMinutes && `${length(recordedMinutes)} recorded`,
  ].filter(Boolean).join(', ')
}
