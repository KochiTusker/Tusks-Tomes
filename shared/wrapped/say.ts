// How Campaign Wrapped puts things, on its page and on its cards.

import type { TallySession } from '../contracts/campaignTally.js'

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export const sessionName = (s: Pick<TallySession, 'sessionNumber' | 'playedOn'> | undefined) => (s?.sessionNumber ? `Session ${s.sessionNumber}` : s?.playedOn ?? 'A session without a number')

export const inWords = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

export const hoursAndMinutes = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
