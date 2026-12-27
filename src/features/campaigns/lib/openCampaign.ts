// The open campaign, as this page has it: what the header shows, what the
// lore is read for and what a new session is filed under. The server keeps it
// (server/features/campaigns/); null while campaigns are not kept apart.

import { useEffect, useId, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { LS_CAMPAIGN, LS_SESSION } from '@shared/engine/providers/constants'
import { LS_LORE_CAMPAIGN, loreCampaign, setLoreCampaign } from '@shared/engine/lore/loreCampaign'
import { readLoreAfresh } from '@/features/lore'
import { putLocalStorage } from '@/platform/hooks/useLocalStorage'
import type { CampaignRef } from '../../../../shared/contracts/campaigns'
import { campaignKey } from '../../../../shared/contracts/savedLedgers'
import { putOpen, readBeingWritten, readOpen, type OpenCampaign } from './campaigns'

let open: OpenCampaign = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
/** Work on this page that must finish with the campaign it began with. */
const holds = new Map<string, string>()

async function show(next: OpenCampaign): Promise<void> {
  const changed = loreCampaign() !== (next?.id ?? '')
  open = next
  if (next) putLocalStorage(LS_CAMPAIGN, next.name)
  if (changed) setLoreCampaign(next?.id ?? null)
  for (const tell of listeners) tell()
  if (changed) await readLoreAfresh()
}

/** Ask the server which campaign is open. */
async function load(): Promise<void> {
  try {
    const next = await readOpen()
    if (!holds.size) await show(next)
  } catch {
    // Not known: the page goes on as it is, and the next load asks again.
  }
}

/** True, told to the user, while work on this page must finish with the
 *  campaign it began with. */
export function stopWhileBusy(): boolean {
  const [busyWith] = holds.values()
  if (busyWith) toast.error(`${busyWith} is still running. Switch campaign when it has finished, or stop it first.`)
  return busyWith !== undefined
}

/** Open a campaign, or null to stop keeping them apart. Says why when it
 *  can't. `lastNumber` is its last saved session's: the next one follows it, and
 *  any chronicle still being written. `playedNow` is the campaign
 *  played while they were not kept apart: it keeps the notes folder in use. */
export async function openCampaign(id: string | null, lastNumber?: number, playedNow?: CampaignRef): Promise<boolean> {
  if (stopWhileBusy()) return false
  try {
    // Asked first, so nothing comes between opening it and showing it. Without
    // the list of runs the saved sessions alone have to do.
    const beingWritten = lastNumber === undefined ? null : await readBeingWritten().catch(() => () => 0)
    const next = await putOpen(id, playedNow)
    if (next && lastNumber !== undefined && beingWritten) {
      putLocalStorage(LS_SESSION, Math.max(lastNumber, beingWritten(next.name)) + 1)
    }
    await show(next)
    return true
  } catch (err) {
    toast.error((err as Error).message)
    return false
  }
}

export function useOpenCampaign(): OpenCampaign {
  useEffect(() => {
    loading ??= load()
    // Another tab opened a campaign: this one follows, unless it is busy.
    const follow = (e: StorageEvent) => {
      if (e.key === LS_LORE_CAMPAIGN) void load()
    }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [])
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell)
      return () => listeners.delete(tell)
    },
    () => open,
  )
}

/** Keep the open campaign as it is while `active`: `what` is still running. */
export function useHoldCampaign(active: boolean, what: string): void {
  const id = useId()
  useEffect(() => {
    if (!active) return
    holds.set(id, what)
    return () => {
      holds.delete(id)
      // What another tab opened meanwhile.
      if (!holds.size && (localStorage.getItem(LS_LORE_CAMPAIGN) ?? '') !== loreCampaign()) void load()
    }
  }, [active, id, what])
}

/** Why work on a session of `campaign` can't go on now, or null when it can:
 *  another campaign is open, and its names and lore would get into it. */
export function otherCampaignOpen(campaign: string | undefined): string | null {
  if (!open || !campaign?.trim() || campaignKey(campaign) === campaignKey(open.name)) return null
  return `This session belongs to ${campaign.trim()}, and ${open.name} is open. Open ${campaign.trim()} first, so it gets its own names and lore.`
}

/** The same, told to the user. True when the work must not start. */
export function stopForOtherCampaign(campaign: string | undefined): boolean {
  const why = otherCampaignOpen(campaign)
  if (why) toast.error(why)
  return why !== null
}
