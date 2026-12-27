import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import { useLoreDocuments } from '@/features/lore'
import { putLocalStorage, useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { safeGet } from '@/platform/lib/storage'
import { LS_CAMPAIGN, LS_SESSION } from '@shared/engine/providers/constants'
import type { CampaignRef } from '../../../../shared/contracts/campaigns'
import { campaignKey } from '../../../../shared/contracts/savedLedgers'
import { createCampaign, listCampaigns, type CampaignsReply, type CampaignView, type NewCampaign } from './campaigns'
import { openCampaign, stopWhileBusy, useOpenCampaign } from './openCampaign'

/** The campaign played now. No id: its name is only typed so far. */
export type CurrentCampaign = { id?: string; name: string; notes?: CampaignView['notes'] }

const newestSaved = (campaigns: readonly CampaignView[]) =>
  campaigns.filter((c) => c.lastSavedAt).sort((a, b) => (a.lastSavedAt! < b.lastSavedAt! ? 1 : -1))[0] ?? null

/** While campaigns are not kept apart: the one typed where a session is added,
 *  or else the one last saved for. */
function playedNow(campaigns: readonly CampaignView[], typed: string): CurrentCampaign | null {
  if (typed) return campaigns.find((c) => campaignKey(c.name) === campaignKey(typed)) ?? { name: typed }
  return newestSaved(campaigns)
}

/** Whose the folders in use are. Not a name only typed so far, while another
 *  campaign has sessions: it may be half typed, or a new one's. */
function whoseFolders(campaigns: readonly CampaignView[], typed: string): CurrentCampaign | null {
  const now = playedNow(campaigns, typed)
  return now && !now.id ? (newestSaved(campaigns) ?? now) : now
}

/** Every campaign there is, the one played now, and opening or adding another.
 *  The first time either is done, campaigns are kept apart from then on, and
 *  the one played now keeps the folders it had. */
export function useCampaigns() {
  const open = useOpenCampaign()
  const [typedName] = useLocalStorage<string>(LS_CAMPAIGN, '')
  const typed = typedName.trim()
  const [reply, setReply] = useState<CampaignsReply | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)

  const load = useCallback(async () => {
    try {
      const now = await listCampaigns()
      setReply(now)
      setError(null)
      // A browser nothing was ever typed in, with sessions already here (a
      // backup brought back on another computer): the campaign shown as the one
      // played is the one the next session goes to.
      const played = now.currentId === null ? newestSaved(now.campaigns) : null
      if (played && safeGet<string | null>(LS_CAMPAIGN, null) === null) {
        putLocalStorage(LS_CAMPAIGN, played.name)
        putLocalStorage(LS_SESSION, played.lastNumber + 1)
      }
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])
  // Its notes change with the Folders card, which reads the lore again.
  const { status } = useLoreDocuments()
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, again)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, again)
  }, [load, open?.id, status])

  const campaigns = reply?.campaigns ?? []

  /** Once per press, saying what went wrong if anything did. */
  const once = async (work: () => Promise<boolean>): Promise<boolean> => {
    if (switching || stopWhileBusy()) return false
    setSwitching(true)
    try {
      return await work()
    } catch (err) {
      toast.error((err as Error).message)
      return false
    } finally {
      setSwitching(false)
      void load()
    }
  }

  /** What the server is told the first time a campaign is opened. */
  const keeping = (now: readonly CampaignView[]): CampaignRef | undefined => {
    const kept = open ? null : whoseFolders(now, typed)
    return kept ? { campaign: kept.name, campaignId: kept.id } : undefined
  }

  const choose = (id: string) =>
    once(async () => {
      // Asked again now: a chronicle may have been finished or moved meanwhile.
      const now = open ? await listCampaigns().then((r) => r.campaigns, () => campaigns) : (await listCampaigns()).campaigns
      const chosen = now.find((c) => c.id === id)
      const kept = keeping(now)
      const opened = await openCampaign(id, chosen?.lastNumber, kept)
      if (opened && kept && kept.campaignId !== id && chosen && !chosen.notes) {
        toast.info(`${chosen.name} is open. It has no notes folder of its own yet: choose one on the Campaign page.`, { duration: 15_000 })
      }
      return opened
    })

  /** True once it is made, also when it could not be opened: it is in the list. */
  const add = (campaign: NewCampaign) =>
    once(async () => {
      const kept = keeping(open ? [] : (await listCampaigns()).campaigns)
      if (kept && campaignKey(kept.campaign!) === campaignKey(campaign.name)) {
        throw new Error(`There is already a campaign called ${kept.campaign}.`)
      }
      const made = await createCampaign(campaign)
      // The first campaign of all is the one played now: its number stays.
      const isFirst = campaign.home === 'shared'
      if (await openCampaign(made.id, isFirst ? undefined : 0, kept)) {
        toast.success(isFirst ? `${made.name} is open, with the folders you already use.` : `${made.name} is open. Now choose its notes folder below, under Input folder.`)
      }
      return true
    })

  return { open, current: open ?? playedNow(campaigns, typed), kept: open ? null : whoseFolders(campaigns, typed), campaigns, reply, error, load, switching, choose, add }
}
