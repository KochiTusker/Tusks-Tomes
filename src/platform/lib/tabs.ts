// Tab identity, in one place.
//
// The navigation went from eight tabs to five; the VALUES of the surviving
// tabs are unchanged so nothing persisted or dispatched breaks, and the
// retired values are mapped forward here. Every SWITCH_TAB_EVENT payload
// passes through resolveTabValue before use — so a dispatcher we missed
// (or an old bookmark of muscle memory) lands somewhere sensible instead
// of on a tab that no longer exists.

export const TAB_VALUES = ['refinement', 'kb', 'sessions', 'settings', 'help'] as const
export type TabValue = (typeof TAB_VALUES)[number]

/** Retired tab → where its content lives now. */
const LEGACY_TABS: Record<string, TabValue> = {
  // Upload became the primary action at the top of Sessions.
  upload: 'sessions',
  // About lives at the bottom of Help.
  about: 'help',
  // Caption repair is an action on a transcript, on the Chronicle tab.
  captions: 'refinement',
}

export function resolveTabValue(tab: string): TabValue {
  if ((TAB_VALUES as readonly string[]).includes(tab)) return tab as TabValue
  return LEGACY_TABS[tab] ?? 'refinement'
}

/** The Desk look's places (src/platform/lib/look.ts). */
export type DeskPlace = 'home' | 'library' | 'wrapped' | 'folders' | 'settings' | 'help'

/** What each place answers to while both looks exist: the tab whose content it
 *  holds. Two are places in Desk only, so they go by their own names. */
export const TAB_IN: Record<DeskPlace, TabValue | 'library' | 'wrapped'> = {
  home: 'refinement',
  library: 'library',
  wrapped: 'wrapped',
  folders: 'kb',
  settings: 'settings',
  help: 'help',
}

/** Where a tab's content is in Desk. Adding a recording and writing its
 *  chronicle are both on Home. */
export function deskPlace(tab: string): DeskPlace {
  return (Object.keys(TAB_IN) as DeskPlace[]).find((place) => TAB_IN[place] === tab) ?? 'home'
}
