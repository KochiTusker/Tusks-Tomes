// What stands in the way of reading each new session, with a way past it.

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import { openSettings } from '@/platform/components/PageSection'
import { Button } from '@/platform/ui/button'
import type { CampaignTally } from '@shared/contracts/campaignTally'
import { changeList, getView } from '../lib/campaignWrappedClient'
import { HeroesQuestion } from './HeroesQuestion'

/** `saved`: the settings. `campaign`: null for the one that is open, undefined
 *  not to look for heroes. */
export function useNotRead(saved: Record<string, unknown> | null, campaign?: string | null) {
  const [tally, setTally] = useState<CampaignTally | null>(null)
  const look = useCallback(() => {
    if (campaign !== undefined) void getView({ campaign, range: { kind: 'all' } }).then((v) => setTally(v.tally), () => {})
  }, [campaign])
  useEffect(() => {
    look()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, look)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, look)
  }, [look])
  const saveHeroes = async (heroes: Record<string, string>) => {
    try {
      await changeList({ campaign: tally!.campaign, range: { kind: 'all' } }, { kind: 'heroes', heroes })
      // Every page that counts looks again.
      window.dispatchEvent(new Event(CHRONICLE_LIBRARY_EVENT))
    } catch (err) {
      toast.error(`Couldn't save your heroes: ${(err as Error).message}`)
    }
  }
  return { runsOff: saved?.serverRuns === false, heard: tally?.reading.noHeroes ? tally.reading.heard : null, saveHeroes }
}

const Way = ({ to, children }: { to: () => void; children: ReactNode }) => (
  <Button variant="link" size="sm" className="h-auto p-0" onClick={to}>
    {children}
  </Button>
)

/** Beside the button that can't be pressed for want of one. */
export const NeedsAnAi = ({ gone }: { gone?: string }) => (
  <p className="text-sm">
    {gone ? (
      <>
        You chose {gone} for Campaign Wrapped, and it is not connected now. <Way to={() => openSettings('providers')}>Connect it or choose another</Way>
      </>
    ) : (
      <>
        First it needs an AI, and none is set up yet. <Way to={() => openSettings('providers')}>Set one up</Way>
      </>
    )}
  </p>
)

export function NotReadYet({ runsOff, heard, saveHeroes }: ReturnType<typeof useNotRead>) {
  return (
    <>
      {runsOff && (
        <p className="text-sm">
          It happens only for chronicles that go on when the page closes, and you switched that off.{' '}
          <Way to={() => openSettings('tuning')}>Open Pipeline tuning</Way>
        </p>
      )}
      {heard && <HeroesQuestion heard={heard} onSave={saveHeroes} />}
    </>
  )
}
