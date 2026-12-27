// How the list puts things.

import type { CampaignTally, MomentLine, Voice } from '@shared/contracts/campaignTally'
import { inWords, plural, sessionName } from '@shared/wrapped/say'

export { hoursAndMinutes } from '@shared/wrapped/say'
export { inWords, plural, sessionName }

export const voiceName = (v: Voice) => (v.kind === 'unknown' ? 'Someone' : v.kind === 'gm' ? 'DM' : v.name)

/** A single line is large on the card already, unless how it was said matters. */
export const hasSheet = (lines: readonly MomentLine[]) => lines.length > 1 || !!lines[0]?.how

/** More than these are only counted. */
const MOST_NAMED = 6
export const named = ({ sessions }: CampaignTally, some: readonly { session: string }[]) =>
  some.length > MOST_NAMED ? plural(some.length, 'session') : inWords(some.map(({ session }) => sessionName(sessions.find((s) => s.id === session))))

/** The sessions no AI has read, and which of them the user wanted that for. */
export function whichUnread(tally: CampaignTally): string {
  const { toRead } = tally.reading
  const leftOut = toRead.filter((s) => s.leftOut)
  return `${named(tally, toRead)}${leftOut.length ? `. You kept the AI away from ${leftOut.length < toRead.length ? named(tally, leftOut) : leftOut.length === 1 ? 'it' : 'them'}` : ''}.`
}
