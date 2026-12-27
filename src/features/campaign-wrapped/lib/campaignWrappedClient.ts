// React-side client for /api/campaign-wrapped.

import { apiJson } from '@shared/engine/platform/apiClient'
import { browserSettings } from '@/features/server-runs'
import type { FactsChange, FoundRecordings, ListChange, TallyRange, WrappedView } from '@shared/contracts/campaignTally'
import type { ReadingState, SessionReading } from '@shared/contracts/foundMoments'
import type { MadeChange, MadeSummary, MadeWrapped, OtherAi, Worded } from '@shared/contracts/madeWrapped'
import type { VideoShape, WrappedVideo } from '@shared/contracts/wrappedVideo'

const BASE = '/api/campaign-wrapped'

/** No campaign asks for the one that is open, or else the newest. */
export type Asked = { campaign: string | null; range: TallyRange }

const asQuery = ({ campaign, range: { kind, ...rest } }: Asked) =>
  new URLSearchParams({ ...(campaign !== null && { campaign }), range: kind, ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v)])) })

export const getView = (asked: Asked) => apiJson<WrappedView>(`${BASE}?${asQuery(asked)}`, { errorMode: 'status' })

/** Where the browser saves the spreadsheet from. */
export const csvUrl = (campaign: string, range: TallyRange) => `${BASE}/csv?${asQuery({ campaign, range })}`

/** A change is answered with the page as it stands after it. */
export const changeList = (asked: Asked, change: ListChange) => apiJson<WrappedView>(`${BASE}/list?${asQuery(asked)}`, { method: 'PUT', body: change, errorMode: 'json' })

export const findRecordings = (campaign: string) =>
  apiJson<FoundRecordings>(`${BASE}/recordings`, { method: 'POST', body: { campaign }, errorMode: 'json' })

export const changeFacts = (asked: Asked, session: string, change: FactsChange) =>
  apiJson<WrappedView>(`${BASE}/facts/${encodeURIComponent(session)}?${asQuery(asked)}`, { method: 'PUT', body: change, errorMode: 'json' })

const reading = async (init: { method?: 'POST' | 'DELETE'; body?: unknown } = {}) => (await apiJson<{ reading: ReadingState | null }>(`${BASE}/reading`, { ...init, errorMode: 'json' })).reading

export const getReading = () => reading()
export const startReading = (campaign: string, sessions: string[], again = false, other?: OtherAi) => reading({ method: 'POST', body: { campaign, sessions, again, other, browser: browserSettings() } })
/** Null where nothing is known of it, or only the computer Tomes runs on may ask. */
export const getSessionReading = (id: string) => apiJson<SessionReading>(`${BASE}/reading/session/${encodeURIComponent(id)}`, { errorMode: 'status' })
export const stopReading = () => reading({ method: 'DELETE' })

const MADE = `${BASE}/made`
const oneMade = (id: string) => `${MADE}/${encodeURIComponent(id)}`

export const listMade = async (campaign: string) => (await apiJson<{ made: MadeSummary[] }>(`${MADE}?${new URLSearchParams({ campaign })}`, { errorMode: 'json' })).made
export const makeWrapped = (asked: Asked) => apiJson<MadeWrapped>(`${MADE}?${asQuery(asked)}`, { method: 'POST', errorMode: 'json' })
export const getMade = (id: string) => apiJson<MadeWrapped>(oneMade(id), { errorMode: 'json' })
export const changeMade = (id: string, change: MadeChange) => apiJson<MadeWrapped>(oneMade(id), { method: 'PUT', body: change, errorMode: 'json' })
export const deleteMade = (id: string) => apiJson<{ ok: true }>(oneMade(id), { method: 'DELETE', errorMode: 'json' })
export const wordMade = (id: string, other?: OtherAi) => apiJson<Worded>(`${oneMade(id)}/words`, { method: 'POST', body: { browser: browserSettings(), other }, errorMode: 'json' })

const VIDEOS = `${BASE}/videos`
const oneVideo = (id: string) => `${VIDEOS}/${encodeURIComponent(id)}`

/** Pictures and a song go as they are, not as JSON. */
async function send(url: string, body: Blob, signal: AbortSignal): Promise<void> {
  const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body, signal })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
}

export const listVideos = async (made: string) => (await apiJson<{ videos: WrappedVideo[] }>(`${VIDEOS}?${new URLSearchParams({ made })}`, { errorMode: 'json' })).videos
export const startVideo = (made: string, shape: VideoShape) => apiJson<WrappedVideo>(VIDEOS, { method: 'POST', body: { made, shape }, errorMode: 'json' })
export const sendCard = (id: string, n: number, seconds: number, pictures: Blob, signal: AbortSignal) => send(`${oneVideo(id)}/cards/${n}?seconds=${seconds}`, pictures, signal)
export const sendSong = (id: string, from: number, song: Blob, signal: AbortSignal) => send(`${oneVideo(id)}/song?from=${from}`, song, signal)
export const joinVideo = (id: string) => apiJson<WrappedVideo>(`${oneVideo(id)}/join`, { method: 'POST', errorMode: 'json' })
export const getVideo = (id: string) => apiJson<WrappedVideo>(oneVideo(id), { errorMode: 'json' })
export const videoUrl = (id: string) => `${oneVideo(id)}/file`
/** Also as the page closes. */
export const deleteVideo = (id: string) => fetch(oneVideo(id), { method: 'DELETE', keepalive: true }).then(() => {}, () => {})
