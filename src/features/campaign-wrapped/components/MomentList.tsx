// The moments behind a number, newest first, each of which can be taken off.

import { useState, type ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import type { Moment, MomentsTally, TallySession } from '@shared/contracts/campaignTally'
import type { TallyActions } from '../hooks/useCampaignTally'
import { MomentCard } from './MomentCard'

const FIRST = 5

export function MomentList({ found, sessions, actions, about }: { found: MomentsTally | undefined; sessions: readonly TallySession[]; actions: TallyActions; about?: (m: Moment) => ReactNode }) {
  const [showAll, setShowAll] = useState(false)
  if (!found) return null
  return (
    <>
      <ul className="space-y-2">
        {found.moments.slice(0, showAll ? undefined : FIRST).map((m) => (
          <MomentCard key={`${m.session}${m.id}`} about={about?.(m)} moment={m} session={sessions.find((s) => s.id === m.session)}>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void actions.changeSession(m.session, { kind: 'moment', id: m.id, counts: false }, { said: 'Taken off. It stays off.', undo: { kind: 'moment', id: m.id, counts: true } })
              }
            >
              Take this one off
            </Button>
          </MomentCard>
        ))}
      </ul>
      {found.moments.length > FIRST && !showAll && (
        <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
          {found.moments.length < found.total ? `Show the latest ${found.moments.length}` : `Show all ${found.total}`}
        </Button>
      )}
    </>
  )
}
