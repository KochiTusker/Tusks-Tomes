// What reading a finished chronicle's session for Campaign Wrapped cost, for the
// card that says what its run used.

import { formatDollars } from '@/features/providers'
import { useCampaignWrappedOn } from '../hooks/useCampaignWrappedOn'
import { useSessionReading } from '../hooks/useSessionReading'

export function ReadingUsed({ chronicleId }: { chronicleId: string }) {
  const now = useSessionReading(chronicleId, useCampaignWrappedOn())
  const usd = now && 'usd' in now.reading ? now.reading.usd : undefined
  if (usd === undefined) return null
  return <p className="desk-quiet" data-reading-used>Read for Wrapped afterwards: {usd > 0 ? formatDollars(usd) : 'nothing charged'}.</p>
}
