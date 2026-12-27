// One moment: the whole exchange around a line, because the back and forth is
// what was funny.

import type { ReactNode } from 'react'
import type { MomentLine, TallySession } from '@shared/contracts/campaignTally'
import { howNote } from '@shared/contracts/lineHow'
import { sessionName, voiceName } from '../lib/words'

export function MomentCard({ about, moment, session, children }: { about?: ReactNode; moment: { id?: string; lines: MomentLine[] }; session: TallySession | undefined; children?: ReactNode }) {
  return (
    <li className="space-y-2 rounded-md border border-border bg-background/50 p-3 text-sm" data-moment={moment.id}>
      {about && <p>{about}</p>}
      {moment.lines.map((l, i) => (
        <p key={i} className={l.counted ? '' : 'text-muted-foreground'}>
          <span className="font-semibold">{voiceName(l.voice)}{howNote(l.how)}:</span> {l.text}
        </p>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
        <span>
          {sessionName(session)}
          {session?.playedOn && session.sessionNumber > 0 && `, ${session.playedOn}`}
        </span>
        <span className="flex flex-wrap gap-2">{children}</span>
      </div>
    </li>
  )
}
