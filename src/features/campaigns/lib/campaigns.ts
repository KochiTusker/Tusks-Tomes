// React-side client for /api/campaigns.

import { apiJson } from '@shared/engine/platform/apiClient'
import type { ChronicleSummary } from '@/features/library'
import type { Campaign, CampaignHome, CampaignRef, CampaignsReply, MoveSessionReply, OpenCampaign } from '../../../../shared/contracts/campaigns'
import type { JobList, JobSummary } from '../../../../shared/contracts/jobs'
import { campaignKey } from '../../../../shared/contracts/savedLedgers'

export type { CampaignsReply, CampaignView, OpenCampaign } from '../../../../shared/contracts/campaigns'
export { UNSORTED } from '../../../../shared/contracts/campaigns'

const send = <T>(path: string, method: 'POST' | 'PUT', body?: object) =>
  apiJson<T>(`/api/campaigns${path}`, { method, body, errorMode: 'json' })

export const listCampaigns = () => apiJson<CampaignsReply>('/api/campaigns', { errorMode: 'json' })

export type NewCampaign = { name: string; home: CampaignHome; folder?: string }

export const createCampaign = (campaign: NewCampaign) =>
  send<Campaign>('', 'POST', campaign)

export const readOpen = async (): Promise<OpenCampaign> =>
  (await apiJson<{ open: OpenCampaign }>('/api/campaigns/open', { errorMode: 'json' })).open

export const putOpen = async (id: string | null, playedNow?: CampaignRef): Promise<OpenCampaign> =>
  (await send<{ open: OpenCampaign }>('/open', 'PUT', { id, playedNow })).open

/** The highest number among the chronicles the server has for a campaign, asked
 *  by its name: one still being written is not among its saved sessions yet. */
export const readBeingWritten = async (): Promise<(campaign: string) => number> => {
  const { jobs } = await apiJson<JobList>('/api/jobs', { errorMode: 'json' })
  const unsaved = jobs.filter((job): job is JobSummary => job.kind === 'chronicle' && job.state !== 'done' && job.state !== 'stopped')
  return (campaign) => Math.max(0, ...unsaved.filter((job) => campaignKey(job.campaign) === campaignKey(campaign)).map((job) => job.sessionNumber))
}

export type FolderPick = { ok: true; path: string } | { ok: false; reason: 'cancelled' | 'unavailable' | 'error'; detail?: string }

export const pickCampaignFolder = () => send<FolderPick>('/pick', 'POST')

export const putCampaignFolder = (id: string, folder: string) => send<{ ok: true }>('/folder', 'PUT', { id, folder })

export const listSessions = async (id: string): Promise<ChronicleSummary[]> =>
  (await apiJson<{ chronicles: ChronicleSummary[] }>(`/api/campaigns/${id}/sessions`, { errorMode: 'json' })).chronicles

export const moveSession = (to: string, move: { sessionId: string; sessionNumber?: number; keepBoth?: boolean }) =>
  send<MoveSessionReply>(`/${to}/sessions`, 'POST', move)
