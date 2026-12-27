// Which campaign the lore is asked for. A run names it once, so it reads its
// own campaign's lore to the end, whatever is opened meanwhile. While
// campaigns are not kept apart nothing is named and there is one lore for all.

import { currentRunContext, perRun } from '../platform/runContext.js'

/** The open campaign's id, or '' for none. */
export const LS_LORE_CAMPAIGN = 'lore_campaign'

const asked = perRun<string>(() => currentRunContext().store.getRaw(LS_LORE_CAMPAIGN) ?? '')

export function setLoreCampaign(id: string | null): void {
  asked.set(id ?? '')
  currentRunContext().store.setRaw(LS_LORE_CAMPAIGN, id ?? '')
}

/** The campaign whose lore is being read here; '' for the one lore of all. */
export const loreCampaign = (): string => asked.get()

/** An /api/lore address, for the campaign whose lore is being read. */
export function loreUrl(path: string): string {
  const id = asked.get()
  return id ? `${path}?campaign=${encodeURIComponent(id)}` : path
}
