// One run as it is kept on disk: `run-jobs/<id>/run.json`, everything needed to
// carry it on after a restart, written whole after every part.
//
// One file rather than one per part: a part and the count of parts done then
// always agree, whatever moment the computer stops at.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { FOLLOW_UPS, type FollowUp, type JobKind, type JobReason, type JobState, type ReforgeJob } from '../../../../shared/contracts/jobs.js'
import type { ActiveRun, KeptWord } from '../../../../shared/engine/pipeline/runSequence.js'
import type { RefinementState } from '../../../../shared/engine/pipeline/types.js'
import { writeFileAtomic } from '../../../platform/appData.js'
import { parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { isValidRunId } from '../../../platform/validators.js'

export const SAVED_RUN_VERSION = 1
/** An addition or a Reforge: a Tomes from before there were any takes every run
 *  of the first version for a chronicle, and must leave these alone. */
export const LATER_KINDS_VERSION = 2

export const isFollowUp = (kind: unknown): kind is FollowUp => (FOLLOW_UPS as readonly unknown[]).includes(kind)

/** Quotes and moments are taken from the transcript, and there is none. */
export const NO_TRANSCRIPT = 'This chronicle was saved without its transcript, which quotes and moments are taken from.'

/** Why a run stopped short, for its card. */
export type Halt = { reason: JobReason; message: string; resetsAt: string | null }

export type SavedRun = {
  version: typeof SAVED_RUN_VERSION | typeof LATER_KINDS_VERSION
  id: string
  /** Absent in a run saved before there was more than one kind. */
  kind?: JobKind
  state: JobState
  createdAt: string
  startedAt: string | null
  /** Its place in the queue. */
  queuedAt: string
  halt: Halt | null
  /** Tells a second Start on the same text, or the same addition to the same
   *  chronicle, from a new run. */
  textHash: string
  /** The text and every output so far, as the Chronicle tab keeps them. */
  progress: RefinementState
  /** Only in a Reforge, whose outputs join `progress` once all are written. */
  reforge?: ReforgeJob
  /** Said by the run with nobody there, for the page that opens it. */
  toTell?: KeptWord[]
  /** What the engine holds while it goes. Its session is the providers and
   *  models chosen at Start, or at the last Resume. */
  run: ActiveRun
  /** The size the phase now under way was cut into parts at. A resume cuts at
   *  the same places, whatever model it goes on with, so that the finished
   *  parts still line up. */
  chunkSizeChars: number | null
  /** The settings as they were at Start. */
  settings: Record<string, unknown>
  /** Dollars. Always more than 0, so no run is ever without a limit. */
  limitUsd: number
  /** Whether that is the user's own limit from Settings, or one Tomes chose. */
  limitFromSettings: boolean
  /** What the estimate is corrected by, when the page that started it knew. */
  estimateFactor?: number
  /** Dollars charged for work on its chronicle after it was finished. */
  afterwardsUsd?: number
  /** Whether an API key pays for any of it. */
  metered: boolean
  /** The engine's small documents: the browser's choices and the spend record. */
  store: Record<string, unknown>
}

function isSavedRun(value: Record<string, unknown> | null, id: string): boolean {
  const object = (v: unknown) => typeof v === 'object' && v !== null
  return (
    value !== null &&
    (value.version === SAVED_RUN_VERSION || value.version === LATER_KINDS_VERSION) &&
    value.id === id &&
    typeof value.state === 'string' &&
    typeof value.limitUsd === 'number' &&
    value.limitUsd > 0 &&
    [value.progress, value.run, value.settings, value.store].every(object)
  )
}

/** Every run in the folder. One that cannot be read is left where it is and
 *  named in the log; it must not hide the others. */
export async function readSavedRuns(dir: string): Promise<SavedRun[]> {
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const runs: SavedRun[] = []
  for (const id of names.filter(isValidRunId)) {
    const saved = await readSavedFile(runFile(dir, id), (text) => {
      const value = parseJsonObject(text)
      return isSavedRun(value, id) ? (value as unknown as SavedRun) : null
    })
    if (saved.state === 'ok') runs.push(saved.value)
    else if (saved.state !== 'missing') {
      console.warn(`[runs] run-jobs/${id}/run.json is ${saved.state} (${saved.reason}). It is not in the list, and the file is kept.`)
    }
  }
  return runs
}

/** Delete one run's folder. The id has been checked by the route. */
export const removeSavedRun = (dir: string, id: string): Promise<void> =>
  fs.rm(path.join(dir, id), { recursive: true, force: true })

const runFile = (dir: string, id: string) => path.join(dir, id, 'run.json')

/** Keeps one run's file up to date: any number of changes while a write is
 *  under way become the one write after it. */
export class RunWriter {
  private due = false
  private writing: Promise<void> | null = null
  private closed = false

  constructor(
    private readonly dir: string,
    private readonly saved: SavedRun,
  ) {}

  /** Something changed; it is on its way to disk. */
  changed(): void {
    if (this.closed) return
    this.due = true
    this.start().catch(() => {
      // Whoever next needs it on disk is told, by onDisk().
    })
  }

  /** Resolves once everything so far is on disk; rejects when it cannot be. */
  async onDisk(): Promise<void> {
    if (this.writing || this.due) await this.start()
  }

  /** The run is being deleted: write nothing more, whatever a call still in
   *  flight comes back with. */
  async close(): Promise<void> {
    this.closed = true
    this.due = false
    await this.writing?.catch(() => {})
  }

  /** It could not be deleted after all. */
  reopen(): void {
    this.closed = false
    this.changed()
  }

  private start(): Promise<void> {
    this.writing ??= this.write().finally(() => {
      this.writing = null
    })
    return this.writing
  }

  private async write(): Promise<void> {
    // Let the change that asked for this, and those made with it, finish.
    await Promise.resolve()
    while (this.due) {
      this.due = false
      try {
        await writeFileAtomic(runFile(this.dir, this.saved.id), JSON.stringify(this.saved))
      } catch (err) {
        this.due = true
        throw err
      }
    }
  }
}
