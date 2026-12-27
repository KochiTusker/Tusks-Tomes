// Which look Tomes wears: Desk (src/platform/desk/), or the tabs it had before
// for whoever asks for them back. This file goes when Desk has every screen
// redrawn; then Desk is the only look.
import { safeGetRaw } from './storage'

export const LS_LOOK = 'look'
/** The first is what it is until somebody chooses. */
export const LOOKS = ['desk', 'today'] as const

/** The look this page opened with. A new choice waits for the next opening:
 *  swapping looks under a run or an upload would stop it. */
export const DESK = safeGetRaw(LS_LOOK) !== 'today'

/** What each place is called: on the old tabs, then in Desk. */
const PLACE_NAMES = {
  chronicle: ['Chronicle tab', 'Home page'],
  upload: ['Sessions tab', 'Home page'],
  saved: ['Saved Chronicles', 'your Library'],
  sessions: ['Sessions tab', 'Library page'],
  names: ['Tome of Lore tab', 'Campaign page'],
  folders: ['Tome of Lore tab', 'Campaign page'],
  transcription: ['Settings → Transcription', 'Settings → Add-ons'],
  spendingLimit: ['Pipeline tuning', 'Spending'],
} as const

export function placeName(place: keyof typeof PLACE_NAMES): string {
  return PLACE_NAMES[place][DESK ? 1 : 0]
}
