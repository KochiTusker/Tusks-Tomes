// React-side client for /api/foundry: links, and sessions that arrived by
// themselves.

import { apiJson } from '@shared/engine/platform/apiClient'
import type { ClearReceived, FoundryLinkState, LinkCode, ReceivedSession, ReceivedSessionFile, ReceivedState, SessionReceipt } from '@shared/contracts/foundryLink'
import { holdsAll } from '@shared/rolls/copies'
import { readRollFile } from '@shared/rolls/rollFile'
import type { ChronicleSummary } from '@/features/library'
import { sameCampaign } from '@shared/contracts/campaigns'
import { campaignsOf } from './findTranscript'
import { retag } from './changeEvening'
import { changing, getEvening, listEvenings } from './sessionRollsClient'

const BASE = '/api/foundry'
const errorMode = 'status' as const

export const getLinks = () => apiJson<FoundryLinkState>(`${BASE}/links`, { errorMode })
export const startLinking = () => apiJson<LinkCode>(`${BASE}/code`, { method: 'POST', errorMode })
export const stopLinking = () => apiJson<void>(`${BASE}/code`, { method: 'DELETE', errorMode, parse: 'none' })
export const removeLink = (id: string) => apiJson<void>(`${BASE}/links/${encodeURIComponent(id)}`, { method: 'DELETE', errorMode, parse: 'none' })

export const listReceived = async () => (await apiJson<{ sessions: ReceivedSession[] }>(`${BASE}/received`, { errorMode })).sessions

export const settleReceived = ({ id, digest }: Pick<ReceivedSession, 'id' | 'digest'>, state: ReceivedState) =>
  changing(apiJson<{ settled: boolean }>(`${BASE}/received/${id}`, { method: 'PUT', body: { digest, state }, errorMode }))

/** Remove these copies for good, and say how many went. */
export async function clearReceived(seen: readonly ReceivedSession[]): Promise<number> {
  const body: ClearReceived = { sessions: seen.map(({ id, digest }) => ({ id, digest })) }
  return (await changing(apiJson<{ cleared: number }>(`${BASE}/received`, { method: 'DELETE', body, errorMode }))).cleared
}

/** Store a session the user let in through the window Foundry opened. */
export async function letIn(csv: string, from: string): Promise<SessionReceipt> {
  const res = await fetch(`${BASE}/received?${new URLSearchParams({ from })}`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv })
  const body = (await res.json().catch(() => ({}))) as SessionReceipt & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `Tomes answered ${res.status}`)
  return body
}

/** A file chosen by the user, or one that arrived. */
export type RollFileText = { name: string; text: string; received?: Pick<ReceivedSession, 'id' | 'digest' | 'receivedAt'> }

/** The waiting sessions that are not on screen yet. One whose rolls were read
 *  before is settled instead of shown again, and if Foundry has named its
 *  campaign since, the saved evening learns it. Only when that is another
 *  campaign than the one it was saved with does the user see it again. */
export async function newlyReceived(shown: ReadonlySet<string>, chronicles: readonly ChronicleSummary[]): Promise<RollFileText[]> {
  const waiting = (await listReceived()).filter((s) => s.state === 'waiting' && !shown.has(s.digest))
  if (!waiting.length) return []
  const evenings = await listEvenings()
  const files: RollFileText[] = []
  for (const session of waiting) {
    const { csv } = await apiJson<ReceivedSessionFile>(`${BASE}/received/${session.id}`, { errorMode })
    const evening = evenings.find((e) => e.foundrySessions.includes(session.session))
    const check = evening && readRollFile(csv)
    const saved = evening && (await getEvening(evening.id)).csv
    const read = !!saved && !!check?.ok && check.sessions.filter((s) => !s.test).every((s) => holdsAll(saved, s.csv))
    const file = check?.ok ? check.sessions[0].file : null
    const others = evenings.filter((e) => e !== evening)
    const elsewhere = file && evening && file.campaign?.id !== evening.foundryCampaign && campaignsOf(file, others, chronicles)
    if (read && file && !(elsewhere && !elsewhere.some((c) => sameCampaign(c, evening)))) {
      // No campaign on one of several sessions says nothing about the others.
      if (file.campaign || evening.foundrySessions.length === 1) await retag(evening, file.campaign?.id)
      await settleReceived(session, 'done')
    } else files.push({ name: 'From Foundry', text: csv, received: session })
  }
  return files
}
