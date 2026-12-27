// Running backups and restores for the app: one at a time, by themselves once
// the person has backed up once, and remembered across restarts.
//
// Nothing is written anywhere before the first "Back up now" or, where the app
// keeps everything in its own storage, before a folder is named for the copy.
// After that a backup starts when finished work has been quiet for a few
// minutes, and at least once a day. A failure is kept in the status until a
// backup succeeds.

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  BackupConsent,
  BackupJob,
  BackupOutcome,
  BackupPoint,
  BackupProblem,
  BackupStatus,
} from '../../../../shared/contracts/backup.js'
import type { StartedWith } from '../../../../shared/contracts/keptInside.js'
import { writeJson } from '../../../platform/appData.js'
import { keepDamagedCopy, parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { startJob } from '../../../platform/statusLines.js'
import { backUp, both, hasTwin, unsavedWork, type BackupAs, type PlaceMemory } from './backUp.js'
import { isAmong } from './compare.js'
import { BackupStop, throwIfDiskFull } from './files.js'
import { takeLock } from './lock.js'
import { readFolderIdentity, readRecord, type BackupRecord } from './record.js'
import { carryOnFrom, listPoints, previewRestore, restore, type RestoreRun } from './restore.js'
import type { BackupPlace } from './sources.js'

export interface AppPlaces {
  /** Where the person's backup goes: one place today, one more for each
   *  campaign with a folder of its own. */
  main: BackupPlace[]
  /** The app's own second copy of finished work that lives in the picked
   *  folder, so that folder is never its only home. Not called a backup on any
   *  screen: it is on the same computer. */
  spare: BackupPlace | null
  /** The backup sits in the folder finished work is saved to. */
  sameFolder: boolean
}

export interface BackupApp {
  app: string
  appName: string
  appVersion: () => string
  /** Where this installation keeps what it remembers. */
  stateFile: () => string
  /** Where it keeps the versions a restore replaced. */
  earlierDir: () => string
  places: (installId: string) => Promise<AppPlaces>
  /** Set where everything is kept in the app's own storage. */
  inside: () => StartedWith | null
  leftOut: string[]
  /** Told after each finished backup, with its record. What it does is extra: the
   *  backup is finished whether it succeeds or not. */
  afterBackup?: (place: BackupPlace, record: BackupRecord) => Promise<void>
}

interface Memory {
  version: 1
  installId: string
  on: boolean
  lastFinishedAt: string | null
  lastTriedAt: string | null
  problem: BackupProblem | null
  places: Record<string, PlaceMemory>
  /** The folder of the last backup, as its owner knows it, where the app's own
   *  storage needs one named at every start. */
  copyFolder: string
}

const FIRST_LOOK_MS = 60_000
const LOOK_EVERY_MS = 10 * 60_000
const QUIET_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** How long a daily backup waits for files that are being worked on. */
const BUSY_LIMIT_MS = 2 * 60 * 60_000
const RETRY_MS = 60 * 60_000
const OVERDUE_MS = 3 * DAY_MS
/** Work that takes longer than this no longer hides that a backup is overdue: it
 *  may be waiting for a drive that never answers. */
const SLOW_MS = 2 * 60 * 60_000
/** A date further ahead than this came from a clock that was wrong. */
const CLOCK_SLACK_MS = 5 * 60_000

/** How long ago; forever for a date that is missing or yet to come. */
const since = (at: string | null): number => {
  const ms = at ? Date.now() - Date.parse(at) : NaN
  return ms > -CLOCK_SLACK_MS ? ms : Infinity
}

export interface RestoreAsk {
  place: string
  record: string
  includeRemoved?: boolean
  includeOlder?: boolean
}

export interface BackupService {
  status(): Promise<BackupStatus>
  points(): Promise<BackupPoint[]>
  startBackup(consent: BackupConsent, thorough: boolean): void
  startPreview(ask: RestoreAsk): void
  startRestore(ask: RestoreAsk & { token: string; acceptMissing?: boolean }): void
  stop(): void
  /** Look now and then whether a backup is due. */
  watch(): void
  /** Run this after every restore, also one that stopped part way. */
  whenRestored(tell: () => Promise<void>): void
}

export function createBackupService(app: BackupApp): BackupService {
  let running: { job: BackupJob; stop: AbortController; since: number; done: number; total: number } | null = null
  let outcome: BackupOutcome | null = null
  /** Since the app started it has been found out whether anything is unsaved. */
  let looked = false
  let restored: () => Promise<void> = async () => {}

  async function remember(): Promise<Memory> {
    const file = app.stateFile()
    const saved = await readSavedFile(file, parseJsonObject)
    if (saved.state === 'unreadable') {
      throw new BackupStop('failed', "The app can't open its own notes about your backup right now, so it stopped before changing anything. Try again in a minute.")
    }
    const raw = (saved.state === 'ok' ? saved.value : {}) as Partial<Memory>
    const memory: Memory = {
      version: 1,
      installId: typeof raw.installId === 'string' && /^[0-9a-f-]{36}$/.test(raw.installId) ? raw.installId : randomUUID(),
      // The file is there only because a backup was asked for once, so a damaged
      // one never quietly ends the backups.
      on: raw.on === true || saved.state === 'damaged',
      lastFinishedAt: raw.lastFinishedAt ?? null,
      lastTriedAt: raw.lastTriedAt ?? null,
      problem: raw.problem ?? null,
      places: raw.places && typeof raw.places === 'object' ? raw.places : {},
      copyFolder: typeof raw.copyFolder === 'string' ? raw.copyFolder : '',
    }
    if (saved.state === 'damaged') {
      await keepDamagedCopy(file)
      await save(memory)
    }
    return memory
  }

  const save = (memory: Memory) => writeJson(app.stateFile(), memory)
  const as = (memory: Memory): BackupAs => ({ app: app.app, appName: app.appName, appVersion: app.appVersion(), installId: memory.installId })

  /** Run one job; whoever started it may have gone, so it never throws. */
  function start(job: BackupJob, label: string, asked: boolean, work: (signal: AbortSignal, onProgress: (done: number, total: number) => void) => Promise<Omit<BackupOutcome, 'job'>>): void {
    if (running) throw new BackupStop('busy', 'A backup or restore is already running. Wait for it to finish, or stop it first.')
    const mine = { job, stop: new AbortController(), since: Date.now(), done: 0, total: 0 }
    running = mine
    if (asked) outcome = null
    const line = startJob(label, { unit: 'parts', quietUnderMs: asked ? undefined : 5_000 })
    const onProgress = (done: number, total: number) => {
      Object.assign(mine, { done, total })
      line.progress(done, total)
    }
    void alone(job, () => work(mine.stop.signal, onProgress))
      .then(
        (ended) => {
          line.finish()
          return ended
        },
        (err: unknown) => {
          line.fail()
          return { problem: problemOf(err) }
        },
      )
      .then((ended) => {
        if (asked) outcome = { job, ...ended }
        // What an earlier press ended in no longer says how things stand.
        else if (outcome?.job === 'backup') outcome = null
        running = null
      })
  }

  /** A second copy of the app on the same storage waits its turn, or is told. */
  async function alone<T>(job: BackupJob, work: () => Promise<T>): Promise<T> {
    if (job === 'preview') return work()
    const unlock = await takeLock(`${app.stateFile()}.lock`)
    try {
      return await work()
    } finally {
      await unlock()
    }
  }

  async function runBackup(consent: BackupConsent, thorough: boolean, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<Omit<BackupOutcome, 'job'>> {
    const memory = await remember()
    const wasOn = memory.on
    memory.lastTriedAt = new Date().toISOString()
    memory.copyFolder = app.inside()?.copyFolder || memory.copyFolder
    // Before anything is copied: what a stopped backup left is found again by
    // this installation's id.
    await save(memory)
    let first: BackupOutcome['backup']
    let partly: BackupStop | undefined
    try {
      await takeOwnName(memory, consent)
      const { main, spare } = await app.places(memory.installId)
      for (const place of main) {
        const onFolder = async (known: PlaceMemory) => {
          memory.places[place.id] = known
          // From here on files are being copied, so one that stops is tried again.
          memory.on = true
          await save(memory)
        }
        const done = await backUp({ place, as: as(memory), memory: memory.places[place.id] ?? null, consent, thorough, onFolder, signal, onProgress })
        memory.places[place.id] = done.memory
        partly = both(partly, done.problem)
        // Saved after each place: what one has done outlives a failure in the next.
        memory.on = true
        await save(memory)
        await tellFinished(place, done.memory)
        first ??= done.result
      }
      if (partly) memory.problem = partly.toProblem()
      else Object.assign(memory, { lastFinishedAt: new Date().toISOString(), problem: null })
      await save(memory)
      if (spare) await backUpSpare(memory, spare, partly?.files ?? [], thorough, signal)
      await save(memory)
      return { backup: first, ...(partly ? { problem: partly.toProblem() } : {}) }
    } catch (err) {
      const stopped = problemOf(err)
      // What the finished part had to say is said only once, so it goes along.
      const all = partly && stopped.code !== 'stopped' ? both(new BackupStop(stopped.code, stopped.message, stopped.files), partly)! : err
      const problem = problemOf(all)
      // A first backup the person stopped is not one they want repeated.
      if (problem.code === 'stopped' && !wasOn && !first) memory.on = false
      if (memory.on && problem.code !== 'stopped') memory.problem = problem
      await save(memory).catch((e: Error) => console.error(`[backup] could not save the result: ${e.message}`))
      throw all
    }
  }

  async function tellFinished(place: BackupPlace, { record: at }: PlaceMemory): Promise<void> {
    try {
      const record = app.afterBackup && at ? await readRecord(place.root, at, app.app) : null
      if (record) await app.afterBackup!(place, record)
    } catch (err) {
      console.error(`[backup] finished, but what follows it failed: ${(err as Error).message}`)
    }
  }

  /** Sharing a folder with a computer that has a copy of this one's settings
   *  takes a name of its own, or each would read the other's backups as its. */
  async function takeOwnName(memory: Memory, consent: BackupConsent): Promise<void> {
    if (!consent.join) return
    const { main } = await app.places(memory.installId)
    for (const place of main) {
      const known = memory.places[place.id]
      if (known && (await hasTwin(place, as(memory), known).catch(() => false))) {
        memory.installId = randomUUID()
        return save(memory)
      }
    }
  }

  /** The app made and owns this folder, so there is nobody to ask about it.
   *  `named`: what the backup itself has already said it could not copy. */
  async function backUpSpare(memory: Memory, place: BackupPlace, named: string[], thorough: boolean, signal: AbortSignal): Promise<void> {
    try {
      await fs.mkdir(place.root, { recursive: true })
      const known = memory.places[place.id] ?? null
      const lost = known !== null && (await readFolderIdentity(place.root))?.id !== known.folderId
      const done = await backUp({ place, as: as(memory), memory: lost ? null : known, consent: { join: true, manyGone: true }, thorough, signal })
      memory.places[place.id] = done.memory
      // A folder that is away was named by the backup itself.
      const isKnown = (key: string) => isAmong([...named, ...(place.away ?? []).map((a) => a.key)], key)
      if (done.problem && !done.problem.files?.every(isKnown)) throw done.problem
    } catch (err) {
      const { code } = problemOf(err)
      if (code === 'stopped') throw err
      throw new BackupStop(code, `The backup in your folder is finished, but ${app.appName} could not make its own second copy of your finished work${code === 'disk-full' ? ' because this computer is full' : ''}. It tries again in an hour.`)
    }
  }

  async function restoreRun(ask: RestoreAsk, memory: Memory, signal: AbortSignal, onProgress: RestoreRun['onProgress']): Promise<RestoreRun> {
    const { main, spare } = await app.places(memory.installId)
    const place = [...main, ...(spare ? [spare] : [])].find((p) => p.id === ask.place)
    if (!place) throw new BackupStop('no-backup', "That backup isn't there any more. Choose another one from the list.")
    return {
      place,
      as: as(memory),
      record: ask.record,
      includeRemoved: ask.includeRemoved,
      includeOlder: ask.includeOlder,
      lastRecord: memory.places[place.id]?.record,
      spareRoots: spare && spare !== place ? [spare.root] : [],
      earlierDir: app.earlierDir(),
      signal,
      onProgress,
    }
  }

  async function look(): Promise<void> {
    if (running) return
    const memory = await remember()
    // Naming a folder for the copy asked for it: nothing else has to be pressed.
    if (!memory.on && !memory.lastTriedAt && app.inside()?.copyFolder) {
      memory.on = true
      await save(memory)
    }
    if (!memory.on || running) return
    if (!(await isDue(memory)) || running) return
    start('backup', 'Backing up your work', false, (signal, onProgress) => runBackup({}, false, signal, onProgress))
  }

  async function isDue(memory: Memory): Promise<boolean> {
    if (memory.problem) return since(memory.lastTriedAt) >= RETRY_MS
    const age = since(memory.lastFinishedAt)
    if (age >= DAY_MS + BUSY_LIMIT_MS) return true
    // A folder that can't be reached is for the backup itself to report.
    const places = await app.places(memory.installId).catch(() => null)
    if (!places) return true
    const work = await Promise.all([...places.main, ...(places.spare ? [places.spare] : [])].map((p) => (memory.places[p.id] ? unsavedWork(p, app.app, memory.places[p.id], QUIET_MS).catch(() => 'ready' as const) : 'ready')))
    if (work.includes('busy')) return false
    return age >= DAY_MS || work.includes('ready')
  }

  return {
    async status() {
      const memory = await remember()
      // A computer that was off for a week has nothing unsaved until the first
      // look says so.
      const atWork = running !== null && Date.now() - running.since < SLOW_MS
      const late = (looked || !memory.lastFinishedAt) && !atWork && since(memory.lastFinishedAt) > OVERDUE_MS
      const places = await app.places(memory.installId).catch(() => null)
      const inside = app.inside()
      return {
        inside: inside && { ...inside, copyFolderBefore: inside.copyFolder ? '' : memory.copyFolder },
        on: memory.on,
        running: running?.job ?? null,
        progress: running?.total ? { done: running.done, total: running.total } : null,
        outcome,
        lastFinishedAt: memory.lastFinishedAt,
        overdue: memory.on && (late || memory.problem !== null),
        sameFolder: places?.sameFolder ?? false,
        problem: memory.problem,
        leftOut: app.leftOut,
      }
    },

    async points() {
      const memory = await remember()
      const { main, spare } = await app.places(memory.installId)
      const lists: BackupPoint[][] = []
      for (const place of [...main, ...(spare ? [spare] : [])]) lists.push(await listPoints(place, as(memory)))
      return lists.flat()
    },

    startBackup(consent, thorough) {
      start('backup', 'Backing up your work', true, (signal, onProgress) => runBackup(consent, thorough, signal, onProgress))
    },

    startPreview(ask) {
      start('preview', 'Checking a backup', true, async (signal, onProgress) => {
        return { preview: await previewRestore(await restoreRun(ask, await remember(), signal, onProgress)) }
      })
    },

    startRestore(ask) {
      start('restore', 'Bringing a backup back', true, async (signal, onProgress) => {
        const memory = await remember()
        const run = await restoreRun(ask, memory, signal, onProgress)
        const result = await restore({ ...run, token: ask.token, acceptMissing: ask.acceptMissing }).finally(() =>
          restored().catch((err: Error) => console.error(`[backup] the app did not take up what came back: ${err.message}`)),
        )
        // The next backup here carries on from what was brought back.
        const next = await carryOnFrom(run, memory.places[run.place.id] ?? null, result)
        if (next) {
          memory.places[run.place.id] = next
          await save(memory)
        }
        return { restore: result }
      })
    },

    stop() {
      running?.stop.abort()
    },

    watch() {
      const tick = () =>
        void look()
          .catch((err: Error) => console.error(`[backup] could not look for unsaved work: ${err.message}`))
          .finally(() => (looked = true))
      setTimeout(tick, FIRST_LOOK_MS).unref()
      setInterval(tick, LOOK_EVERY_MS).unref()
    },

    whenRestored(tell) {
      restored = tell
    },
  }
}

function problemOf(err: unknown): BackupProblem {
  try {
    throwIfDiskFull(err)
  } catch (full) {
    return (full as BackupStop).toProblem()
  }
  if (err instanceof BackupStop) return err.toProblem()
  console.error(`[backup] failed: ${(err as Error).message}`)
  return { code: 'failed', message: 'Something went wrong and it stopped. What was finished before is still good. Try again, and restart the app if it keeps happening.' }
}

/** The app's copies folder inside its own storage. */
export const spareRoot = (dir: string) => path.join(dir, 'folder-copy')
