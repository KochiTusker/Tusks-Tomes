// Runs the server does by itself, as they cross the wire at /api/jobs.
//
// The list is polled, so it says where each run is and never carries session
// text or an error's own words; those are in the answer for one run. The first
// seven fields are the shape Tusk's Vault serves at the same address.

import type { Played } from './playedSession.js'
import type { ReforgeConfig, ReforgeProgress } from '../engine/pipeline/reforge.js'
import type { KeptWord } from '../engine/pipeline/runSequence.js'
import type { CondenseOutput, ExtrasOutput, RefinementState } from '../engine/pipeline/types.js'
import type { RunSpend } from '../engine/providers/spendMeter.js'

export type JobState =
  /** Waiting for the run before it. After a restart it also waits for Resume,
   *  so that nothing starts spending by itself (`held`). */
  | 'queued'
  | 'running'
  /** The DM has questions to answer. It costs nothing and blocks no other run. */
  | 'waiting-for-answers'
  | 'paused'
  /** It was running when Tomes closed. */
  | 'interrupted'
  | 'stopped'
  | 'done'

/** Something added to a finished chronicle that is in the library. */
export type FollowUp = 'extras' | 'condensed' | 'quickRecap'
export const FOLLOW_UPS: readonly FollowUp[] = ['extras', 'condensed', 'quickRecap']

/** What a run makes: a chronicle from its transcript, an addition to one, or a
 *  finished one written again as a new entry. */
export type JobKind = 'chronicle' | FollowUp | 'reforge'

/** Why a run is paused. */
export type JobReason = 'user' | 'quota' | 'spending-limit' | 'disk-full' | 'error'

export type JobSummary = {
  id: string
  kind: JobKind
  /** The saved chronicle an addition is for, or a Reforge began from; null for
   *  a chronicle run, and for a Reforge of pasted text. */
  chronicleId: string | null
  state: JobState
  /** The step it is in, or stopped in; null before the first. */
  phase: string | null
  done: number
  total: number
  startedAt: string | null
  updatedAt: string
  campaign: string
  sessionNumber: number
  /** Questions waiting for the DM. */
  questions: number
  held: boolean
  reason: JobReason | null
  /** When a spent allowance comes back, if the provider said. */
  resetsAt: string | null
  /** Dollars charged to an API key so far, and where the run stops. The limit
   *  is null for a run that no key pays for. */
  spentUsd: number
  limitUsd: number | null
  /** Finished, with something in the result to check. */
  toCheck: boolean
}

/** A transcription in the same list: under way, or cut off by a restart and
 *  waiting to be carried on. Counts only, never a session's name, words or
 *  errors. It is steered from its session, not through /api/jobs. */
export type TranscriptionJob = {
  id: string
  kind: 'transcribe'
  state: Extract<JobState, 'running' | 'interrupted'>
  /** `loading_model`, `transcribing` or `finalising`; empty when cut off. */
  phase: string
  /** Utterances (one per track of an upload). */
  done: number
  total: number
  startedAt: string | null
  updatedAt: string
}

/** What the server says of a run it no longer has: another tab saw it finished
 *  and cleared it away, or it was removed. */
export const NO_SUCH_RUN = 'There is no such run.'
export const isGone = (err: unknown): boolean => (err as Error | null)?.message === NO_SUCH_RUN

/** What GET /api/jobs answers: everything the server is doing by itself. */
export type JobList = { jobs: (JobSummary | TranscriptionJob)[] }

export type JobDetail = JobSummary & {
  /** What went wrong, in words for the user. */
  message: string | null
  run: RefinementState
  /** What it has used and cost, call by call; null before its first call. */
  spend: RunSpend | null
  /** What to check in the result, for the page that opens it. */
  toTell?: KeptWord[]
  reforge?: ReforgeJob
}

/** What a Reforge goes by, and how far it has got. */
export type ReforgeJob = {
  /** The saved chronicle it began from; absent for pasted text. */
  sourceId?: string
  config: ReforgeConfig
  /** The models, as the user picked them. */
  modelLabel: string
  /** The chronicle as it was. What is not redone is kept from here. */
  before: { chronicle: string; extras: ExtrasOutput | null; condensed: CondenseOutput | null }
  work: ReforgeProgress
}

/** The few choices the page keeps in the browser that a run needs. The local
 *  model's sign-in is used but never saved, so the page sends it again with
 *  Resume. */
export type JobBrowserSettings = {
  provider_settings?: unknown
  guardrails_settings?: unknown
  claude_failsafe_enabled?: string
  claude_failsafe_model?: string
}

export type StartJobRequest = {
  transcript: string
  campaign: string
  sessionNumber: number
  /** When the session in `transcript` was played, if its recording says. */
  played?: Played
  outputs?: unknown
  funnyMoments?: string
  /** The AIs the page said would write it (writersOf in routing/sessions.ts).
   *  A run that would go to others is refused, so nobody pays unasked. */
  writers?: string
  /** How far the estimates have been off on this computer's finished runs, as
   *  the Run button corrects by. The limit Tomes chooses follows it. */
  estimateFactor?: number
  browser?: JobBrowserSettings
}

/** Add to a saved chronicle. The server reads it from the library. */
export type StartFollowUpRequest = {
  kind: FollowUp
  chronicleId: string
  /** The condensed version's length, as a share of the chronicle. */
  condensePercentage?: number
  funnyMoments?: string
  estimateFactor?: number
  browser?: JobBrowserSettings
}

/** Write a finished chronicle again: one in the library, which the server reads
 *  itself, or pasted text. */
export type StartReforgeRequest = {
  kind: 'reforge'
  config: ReforgeConfig
  modelLabel: string
  /** Carry on from the work a stopped one kept. */
  resumeFrom?: ReforgeProgress
  estimateFactor?: number
  browser?: JobBrowserSettings
} & (
  | { chronicleId: string; pasted?: undefined }
  | { chronicleId?: undefined; pasted: { chronicle: string; groundedTranscript?: string; campaign: string; sessionNumber: number } }
)
