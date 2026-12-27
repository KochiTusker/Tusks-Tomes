// The runs the server has, as this page last heard. One reader for the whole
// page, however many places show them, and it asks only as often as there is
// something to see: often while a run works, seldom while the page is hidden,
// and never with server runs off and no run left from when they were on.

import { apiJson, isStatus } from '@shared/engine/platform/apiClient'
import { SETTINGS_CHANGED_EVENT } from '@shared/engine/platform/runEvents'
import type {
  JobBrowserSettings,
  JobDetail,
  JobList,
  JobSummary,
  StartFollowUpRequest,
  StartJobRequest,
  StartReforgeRequest,
} from '@shared/contracts/jobs'
import type { DMAnswers, OutputSelection } from '@shared/engine/pipeline/types'
import { isGone } from '@shared/contracts/jobs'
import { estimateCalibration } from '@/features/providers'
import { goesByItself } from './runWords'
import { safeGet, safeGetRaw, safeSet } from '@/platform/lib/storage'

const JOBS = '/api/jobs'
const WORKING_MS = 1_500
const RESTING_MS = 5_000
const HIDDEN_MS = 10_000

export type ServerRunsView = {
  /** The switch in Settings. Off until it has been read. */
  on: boolean
  /** The user's own spending limit for a run; 0 is none. */
  limitInSettings: number
  /** The chronicles, newest first. */
  jobs: JobSummary[]
  /** What is being added to finished ones. */
  followUps: JobSummary[]
  /** Finished ones being written again. */
  reforges: JobSummary[]
  /** Tomes has stopped answering; `jobs` is what it last said. */
  outOfReach: boolean
}

let view: ServerRunsView = { on: false, limitInSettings: 0, jobs: [], followUps: [], reforges: [], outOfReach: false }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
/** Counts the reads, so that an answer overtaken by a later one is dropped. */
let asked = 0
let missed = 0
/** Whether Settings have been read, and whether this is another device, which
 *  has no part in this computer's runs. */
let knowsSettings = false
let elsewhere = false

function set(change: Partial<ServerRunsView>): void {
  const next = { ...view, ...change }
  // Most answers say what the last one did: nothing to draw again.
  if (JSON.stringify(next) === JSON.stringify(view)) return
  // Whoever follows only one of these need not look again because a chronicle moved on.
  for (const part of ['followUps', 'reforges'] as const) {
    if (JSON.stringify(next[part]) === JSON.stringify(view[part])) next[part] = view[part]
  }
  view = next
  for (const fn of listeners) fn()
}

function plan(): void {
  clearTimeout(timer)
  if (listeners.size === 0 || elsewhere) return
  if (!knowsSettings) {
    timer = setTimeout(() => void readSettings(), RESTING_MS)
    return
  }
  const all = [...view.jobs, ...view.followUps, ...view.reforges]
  if (!view.on && all.length === 0) return
  const wait = document.visibilityState === 'hidden' ? HIDDEN_MS : all.some(goesByItself) ? WORKING_MS : RESTING_MS
  timer = setTimeout(() => void readJobs(), wait)
}

async function readJobs(): Promise<void> {
  clearTimeout(timer)
  const mine = ++asked
  try {
    const list = await apiJson<JobList>(JOBS, { errorMode: 'json' })
    // A transcription is in the list too; its own session shows and steers it.
    const runs = list.jobs.filter((j) => j.kind !== 'transcribe')
    const jobs = runs.filter((j) => j.kind === 'chronicle')
    const reforges = runs.filter((j) => j.kind === 'reforge')
    const followUps = runs.filter((j) => j.kind !== 'chronicle' && j.kind !== 'reforge')
    if (mine !== asked) return
    missed = 0
    set({ jobs, followUps, reforges, outOfReach: false })
  } catch (err) {
    if (mine !== asked) return
    if (isStatus(err, 403)) {
      // Another device: runs are this computer's own, so the page runs its own.
      elsewhere = true
      set({ on: false, jobs: [], followUps: [], reforges: [], outOfReach: false })
    } else {
      // One lost answer is not news.
      missed += 1
      set({ outOfReach: missed > 1 })
    }
  }
  if (mine === asked) plan()
}

async function readSettings(): Promise<void> {
  if (elsewhere) return
  try {
    const s = await apiJson<{ serverRuns?: boolean; runSpendCapUsd?: number }>('/api/settings', { errorMode: 'json' })
    set({ on: s.serverRuns === true, limitInSettings: s.runSpendCapUsd ?? 0 })
    knowsSettings = true
  } catch {
    // As it was, and asked again until they are known.
  }
  // Asked once even with the switch off: a run started before it was turned
  // off still has to be seen through.
  await readJobs()
}

const onSettings = () => void readSettings()
// Come back to, the page may have missed the switch being changed in another.
const onVisibility = () => (document.visibilityState === 'visible' ? void readSettings() : plan())

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (listeners.size === 1) {
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettings)
    document.addEventListener('visibilitychange', onVisibility)
    void readSettings()
  }
  return () => {
    listeners.delete(fn)
    if (listeners.size > 0) return
    clearTimeout(timer)
    asked += 1
    window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettings)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

export const getView = (): ServerRunsView => view

// ---- What may be done to a run ---------------------------------------------

/** The choices the server has no other way to know. */
export function browserSettings(): JobBrowserSettings {
  return {
    provider_settings: safeGet<unknown>('provider_settings', undefined),
    guardrails_settings: safeGet<unknown>('guardrails_settings', undefined),
    claude_failsafe_enabled: safeGetRaw('claude_failsafe_enabled') ?? undefined,
    claude_failsafe_model: safeGetRaw('claude_failsafe_model') ?? undefined,
  }
}

const path = (id: string, action?: string) => `${JOBS}/${encodeURIComponent(id)}${action ? `/${action}` : ''}`

/** Send it, then show what it changed. Fails in the server's own words. */
async function send<T = void>(method: 'POST' | 'DELETE', to: string, body?: unknown): Promise<T> {
  if (elsewhere) throw new Error('Only the computer Tomes runs on can do this. Open Tomes there.')
  try {
    return await apiJson<T>(to, { method, body, errorMode: 'json' })
  } finally {
    await readJobs()
  }
}

export const startRun = (run: Omit<StartJobRequest, 'browser'>) => send<JobSummary>('POST', JOBS, { ...run, browser: browserSettings() })
/** How far off estimates have been here. The page does not know who will be
 *  paid, so only runs that count for every provider are asked. */
const estimateFactor = () => estimateCalibration()?.factor
export const startFollowUp = (what: Omit<StartFollowUpRequest, 'browser'>) =>
  send<JobSummary>('POST', JOBS, { ...what, estimateFactor: estimateFactor(), browser: browserSettings() })
/** A request with one of two sources stays one with either left out. */
type WithoutBrowser<T> = T extends unknown ? Omit<T, 'browser'> : never
export const startReforge = (what: WithoutBrowser<StartReforgeRequest>) =>
  send<JobSummary>('POST', JOBS, { ...what, estimateFactor: estimateFactor(), browser: browserSettings() })
export const resumeRun = (id: string) => send('POST', path(id, 'resume'), { browser: browserSettings() })
export const pauseRun = (id: string) => send('POST', path(id, 'pause'), {})
export const stopRun = (id: string) => send('POST', path(id, 'stop'), {})
/** One that another tab has already cleared away is as good as removed. */
export const removeRun = (id: string) =>
  send('DELETE', path(id)).catch((err: Error) => {
    if (!isGone(err)) throw err
  })
export const chooseOutputs = (id: string, outputs: OutputSelection) => send('POST', path(id, 'outputs'), outputs)
export const answerRun = (id: string, answers: Record<string, string>, funnyMoments: string) =>
  send('POST', path(id, 'answers'), { answers, funnyMoments })
export const readRun = (id: string) => apiJson<JobDetail>(path(id), { errorMode: 'json' })

// ---- Which finished runs have been put in front of the user ----------------

const SEEN = 'server_runs_seen'

/** Each finished run opens by itself once, in whichever tab gets to it first;
 *  after that it waits to be asked for. */
export const wasSeen = (id: string): boolean => safeGet<string[]>(SEEN, []).includes(id)
export const markSeen = (ids: string[]): void => void safeSet(SEEN, ids)

const LOOKED_AT = 'server_runs_looked_at'

/** The page holds a finished run while another is on screen; this is about the
 *  ones the user had in front of them. */
export const wasLookedAt = (id: string): boolean => safeGet<string[]>(LOOKED_AT, []).includes(id)
export function markLookedAt(id: string): void {
  if (wasLookedAt(id)) return
  const there = safeGet<string[]>(LOOKED_AT, []).filter((other) => view.jobs.some((j) => j.id === other))
  safeSet(LOOKED_AT, [...there, id])
}

// ---- What has been typed for a run and not sent ----------------------------

export type Draft = { answers: DMAnswers; outputs?: OutputSelection; funny?: string }

const DRAFTS = 'server_run_drafts'

/** Kept in the browser: another run may take its place on screen, and the page
 *  may be reloaded, before it is sent. */
export const draftFor = (id: string): Draft | undefined => safeGet<Record<string, Draft>>(DRAFTS, {})[id]

/** Keep it, or drop it with none given. Those of runs that are gone go too. */
export function keepDraft(id: string, draft?: Draft): void {
  const { [id]: _, ...others } = safeGet<Record<string, Draft>>(DRAFTS, {})
  const kept = Object.entries(others).filter(([other]) => view.jobs.some((j) => j.id === other))
  safeSet(DRAFTS, Object.fromEntries(draft ? [...kept, [id, draft]] : kept))
}
