// What a run's state is called on screen, in one place.

import type { FollowUp, JobReason, JobSummary } from '@shared/contracts/jobs'
import { STEP_NAMES } from '@/features/pipeline'
import type { PhaseId } from '@shared/engine/pipeline/types'

const PAUSED: Record<JobReason, string> = {
  user: 'Paused',
  quota: 'Paused: your allowance is used up',
  'spending-limit': 'Paused at the spending limit',
  'disk-full': 'Paused: the disk is full',
  error: 'Paused: something went wrong',
}

/** The step a run is in, or stopped in. */
export const stepName = (job: JobSummary): string => STEP_NAMES[job.phase as PhaseId] ?? 'Getting ready'

/** "part 3 of 8": the one being worked on, or the one it goes on from. */
export const partOf = (job: JobSummary): string | null =>
  job.total > 0 ? `part ${Math.min(job.done + 1, job.total)} of ${job.total}` : null

const ADDING: Record<FollowUp, string> = {
  extras: 'Quotes, jests and gore',
  condensed: 'Short version',
  quickRecap: 'Quick recap',
}

export function runTitle(job: JobSummary): string {
  const session = job.campaign.trim() ? `${job.campaign}, session ${job.sessionNumber}` : `Session ${job.sessionNumber}`
  if (job.kind === 'reforge') return `Reforge of ${session}`
  return job.kind === 'chronicle' ? session : `${ADDING[job.kind]} for ${session}`
}

export const questionsFor = (n: number): string => `${n} ${n === 1 ? 'question' : 'questions'} for the DM`

/** How a run stands, in a few words. */
export function standing(job: JobSummary): string {
  switch (job.state) {
    case 'running':
      return [stepName(job), partOf(job)].filter(Boolean).join(', ')
    case 'queued':
      return job.held ? 'Tomes closed before it began' : 'Starts when the run before it finishes'
    case 'waiting-for-answers':
      return questionsFor(job.questions)
    case 'paused':
      return PAUSED[job.reason ?? 'user']
    case 'interrupted':
      return 'Stopped when Tomes closed'
    case 'stopped':
      return 'Stopped'
    case 'done':
      return job.toCheck ? 'Finished, with something to check' : 'Finished'
  }
}

/** Whether it goes no further until somebody does something. A pause somebody
 *  asked for is not news to them. */
export const needsSomeone = (job: JobSummary): boolean =>
  job.state === 'waiting-for-answers' ||
  job.state === 'interrupted' ||
  job.held ||
  (job.state === 'paused' && job.reason !== 'user')

const ORDER = [
  (j: JobSummary) => j.state === 'waiting-for-answers',
  (j: JobSummary) => j.state === 'running',
  (j: JobSummary) => j.state === 'paused' || j.state === 'interrupted',
  (j: JobSummary) => j.state === 'queued',
]

/** Whether it needs nobody: it is working, or starts when its turn comes. */
export const goesByItself = (job: JobSummary): boolean => job.state === 'running' || (job.state === 'queued' && !job.held)

/** Whether it is going, or meant to go on. A stopped run is over unless
 *  somebody wants it back. */
export const isOpen = (job: JobSummary): boolean => job.state !== 'done' && job.state !== 'stopped'

/** The run to show in full when nobody has picked one: what needs an answer,
 *  then what is working, then what can go on. */
export function runToShow(jobs: JobSummary[]): JobSummary | undefined {
  for (const is of ORDER) {
    const found = jobs.find(is)
    if (found) return found
  }
  return jobs[0]
}
