// One campaign's saved sessions, each with the way to another campaign.

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { ChronicleSummary } from '@/features/library'
import { Button } from '@/platform/ui/button'
import { listSessions, moveSession, type CampaignView } from '../lib/campaigns'
import { tellMoved } from '../lib/moveSession'

type Asking = { sessionId: string; to: CampaignView; sessionNumber: number }

export function CampaignSessions({ of, campaigns }: { of: string; campaigns: CampaignView[] }) {
  const [sessions, setSessions] = useState<ChronicleSummary[] | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let gone = false
    listSessions(of).then(
      (list) => !gone && setSessions(list),
      (err: Error) => toast.error(err.message),
    )
    return () => { gone = true }
  }, [of, campaigns])

  const move = async (sessionId: string, to: CampaignView, keepBoth = false) => {
    setBusy(true)
    setAsking(null)
    try {
      const reply = await moveSession(to.id, { sessionId, keepBoth })
      if (!reply.ok) {
        setAsking({ sessionId, to, sessionNumber: reply.sessionNumber })
        return
      }
      tellMoved(to.name, reply)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const others = campaigns.filter((c) => c.id !== of)
  return (
    <ul className="space-y-1">
      {(sessions ?? []).map((s) => (
        <li key={s.id} className="space-y-1 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Session {s.sessionNumber} · {new Date(s.createdAt).toLocaleDateString()}</span>
            {others.length > 0 && (
              <select
                className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                aria-label={`Move session ${s.sessionNumber} to another campaign`}
                value=""
                disabled={busy}
                onChange={(e) => {
                  const to = others.find((c) => c.id === e.target.value)
                  if (to) void move(s.id, to)
                }}
              >
                <option value="">Move to…</option>
                {others.map((c) => (
                  <option key={c.id} value={c.id} disabled={!c.reachable}>{c.name}</option>
                ))}
              </select>
            )}
          </div>
          {asking?.sessionId === s.id && (
            <p className="flex flex-wrap items-center gap-2 text-amber-700 dark:text-amber-300">
              {asking.to.name} already has a session {asking.sessionNumber}.
              <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void move(s.id, asking.to, true)}>
                Move it and keep both
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setAsking(null)}>
                Leave it here
              </Button>
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
