// React-side client for /api/session-rolls: the dice of each evening.

import { apiJson } from '@shared/engine/platform/apiClient'
import type { CampaignRef } from '@shared/contracts/campaigns'
import type { RollNames, SessionRollsRecord, SessionRollsSummary } from '@shared/contracts/sessionRolls'

const BASE = '/api/session-rolls'

/** Evenings were read, changed or removed; lists of them read again. */
export const DICE_CHANGED_EVENT = 'sbts:dice-changed'

export async function changing<T>(work: Promise<T>): Promise<T> {
  const done = await work
  window.dispatchEvent(new CustomEvent(DICE_CHANGED_EVENT))
  return done
}

export const listEvenings = async (): Promise<SessionRollsSummary[]> =>
  (await apiJson<{ evenings: SessionRollsSummary[] }>(BASE, { errorMode: 'status' })).evenings

export const getEvening = (id: string) => apiJson<SessionRollsRecord>(`${BASE}/${encodeURIComponent(id)}`, { errorMode: 'status' })

export const saveEvening = (record: Omit<SessionRollsRecord, 'version' | 'savedAt'>) =>
  changing(apiJson<{ id: string }>(BASE, { method: 'PUT', body: record, errorMode: 'text', bodySlice: 300 }))

export const deleteEvening = (id: string) =>
  changing(apiJson<void>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE', errorMode: 'status', parse: 'none' }))

export const getNames = ({ campaign = '', campaignId }: CampaignRef) =>
  apiJson<RollNames>(`${BASE}/names?${new URLSearchParams({ campaign, ...(campaignId && { campaignId }) })}`, { errorMode: 'status' })

export const saveNames = ({ campaign = '', campaignId }: CampaignRef, names: RollNames) =>
  apiJson<RollNames>(`${BASE}/names`, { method: 'PUT', body: { campaign, campaignId, ...names }, errorMode: 'text', bodySlice: 300 })
