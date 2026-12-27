// The tally on screen, read again whenever a session, its dice or a setting of
// the list changes.

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import { DICE_CHANGED_EVENT } from '@/features/session-rolls'
import type { FactsChange, ListChange, TallyRange, WrappedView } from '@shared/contracts/campaignTally'
import { withListChange } from '@shared/wrapped/list'
import { changeFacts, changeList as saveChange, findRecordings, getView } from '../lib/campaignWrappedClient'
import { plural } from '../lib/words'

export type TallyActions = {
  /** False when it couldn't be saved, which the user is told. */
  changeList: (change: ListChange) => Promise<boolean>
  /** `undo` takes it back, for the note that says it is done. */
  changeSession: (session: string, change: FactsChange, done?: { said: string; undo: FactsChange }) => Promise<void>
  /** Older sessions, looked up in the recordings that are still here. */
  lookInRecordings: () => Promise<void>
}

export function useCampaignTally(on: boolean, range: TallyRange, looks = 0) {
  const [view, setView] = useState<WrappedView | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const wanted = JSON.stringify(range)
  const latest = useRef(0)
  const chosenNow = useRef({ campaign: null as string | null, range })

  /** Only the answer to what was asked last may land: an older one doesn't
   *  have the change made since, or is of another campaign. */
  const show = useCallback(async (ask: () => Promise<WrappedView>): Promise<void> => {
    const mine = ++latest.current
    const next = await ask()
    if (mine !== latest.current) return
    setView(next)
    setFailed(null)
  }, [])
  const read = useCallback(
    () => show(() => getView({ campaign: chosen, range: JSON.parse(wanted) as TallyRange })).catch((err: Error) => setFailed(err.message)),
    [show, chosen, wanted],
  )

  useEffect(() => {
    if (!on) return
    const again = () => void read()
    again()
    const events = [CHRONICLE_LIBRARY_EVENT, DICE_CHANGED_EVENT]
    events.forEach((e) => window.addEventListener(e, again))
    return () => {
      latest.current += 1
      events.forEach((e) => window.removeEventListener(e, again))
    }
  }, [on, read, looks])

  const tally = view?.tally ?? null
  // An Undo is pressed later, when another range or campaign may be on screen.
  chosenNow.current = { campaign: chosen ?? tally?.campaign ?? null, range }
  const changeList: TallyActions['changeList'] = async (change) => {
    if (!tally) return false
    setView({ ...view!, tally: { ...tally, list: withListChange(tally.list, change) } })
    try {
      await show(() => saveChange({ ...chosenNow.current, campaign: tally.campaign }, change))
      return true
    } catch (err) {
      toast.error(`Couldn't save your list: ${(err as Error).message}`)
      void read()
      return false
    }
  }
  const changeSession: TallyActions['changeSession'] = async (session, change, done) => {
    try {
      await show(() => changeFacts(chosenNow.current, session, change))
      if (done) toast.success(done.said, { action: { label: 'Undo', onClick: () => void changeSession(session, done.undo) } })
    } catch (err) {
      toast.error(`Couldn't save that: ${(err as Error).message}`)
      void read()
    }
  }
  const lookInRecordings = async () => {
    if (!tally) return
    try {
      const { found, missing } = await findRecordings(tally.campaign)
      const left = missing > 0 ? ` No recording of ${plural(missing, 'other session')} is left in Tomes.` : ''
      if (found > 0) toast.success(`Filled in ${plural(found, 'session')} from ${found === 1 ? 'its recording' : 'their recordings'}.${left}`)
      else toast.message('Tomes has no recording of these sessions any more.')
    } catch (err) {
      toast.error(`Couldn't look in your recordings: ${(err as Error).message}`)
    }
    window.dispatchEvent(new Event(CHRONICLE_LIBRARY_EVENT))
  }
  // The tally of the campaign before must not stand under the new one's name.
  const campaign = view?.campaigns.find((c) => c.name === chosen)?.name ?? tally?.campaign
  return {
    campaigns: view?.campaigns ?? null,
    campaign,
    choose: setChosen,
    tally: tally?.campaign === campaign ? tally : null,
    failed,
    again: read,
    actions: { changeList, changeSession, lookInRecordings },
  }
}
