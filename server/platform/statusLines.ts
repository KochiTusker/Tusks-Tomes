// Plain-English lines about what the server is doing, for whoever is watching
// its window or container log: what is running, how far along it is, and
// whether stopping now would interrupt it. One line per message and no cursor
// movement, because Docker Desktop's log view shows exactly what was printed.
//
// Every label is a fixed phrase written here or at the call site, plus counts.
// Never pass a file name, a session name, an error message or anything a user
// typed: these lines get copied into support messages. Detail for debugging
// stays in the ordinary log lines around them.
//
// Work that moves to the server later reports here the same way:
//   const job = startJob('Writing your chronicle', { unit: 'parts' })
//   job.progress(done, total)
//   job.finish()

import type { Response } from 'express'

const APP = "Tusk's Tomes"
const KEEP_RUNNING = `Keep ${APP} running.`
/** What can be claimed when the server is doing nothing: with server
 *  runs turned off a chronicle is written in the browser, where the server
 *  can't see it. */
const IDLE =
  'Nothing is running on the server. If you turned off "Keep runs going when ' +
  `the page closes", look at the page before you stop ${APP}: that work does not show here.`

const IDLE_AFTER_MS = 10_000
const PROGRESS_EVERY_MS = 30_000
const HEARTBEAT_MS = 60_000

export type StatusJob = {
  progress: (done: number, total: number) => void
  /** A stage with no count, such as loading a model. */
  stage: (text: string) => void
  /** `note` is added to the line, for counts such as "2 clips failed". */
  finish: (note?: string) => void
  fail: () => void
}

let running = 0
let idleTimer: NodeJS.Timeout | undefined
/** A line has said something is under way, so the idle line is still to come. */
let idleOwed = false

function oweIdle(): void {
  clearTimeout(idleTimer)
  if (running > 0 || !idleOwed) return
  idleTimer = setTimeout(() => {
    idleOwed = false
    say(idleLine())
  }, IDLE_AFTER_MS).unref()
}

function say(text: string): void {
  // eslint-disable-next-line no-console
  console.log(`[status] ${text}`)
}

/** How to stop the app, when whatever started the server says (the Docker
 *  version does); otherwise nothing, since it depends on how it was started. */
function idleLine(): string {
  const stop = process.env.TUSKS_STOP_HINT?.trim()
  return stop ? `${IDLE} ${stop}` : IDLE
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const min = Math.round(s / 60)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

/** One line about something that is waiting rather than working, such as a run
 *  that needs the DM. A fixed phrase, like every label. */
export function sayWaiting(text: string): void {
  idleOwed = true
  say(text)
  oweIdle()
}

/** The line shown once start-up is over. */
export function announceReady(): void {
  idleOwed = running > 0
  say(`Ready. ${running ? KEEP_RUNNING : idleLine()}`)
}

/** Said at start-up when a restart cut transcriptions off. */
export function announceCutOff(count: number): void {
  if (count === 0) return
  const what = count === 1 ? '1 transcription was' : `${count} transcriptions were`
  say(`${what} cut off by a restart. Open Library > Recordings in ${APP} and press Process or Resume to carry on; finished tracks are kept.`)
}

/**
 * Report a piece of work from start to end. With `quietUnderMs`, work that
 * ends sooner than that prints nothing at all.
 */
export function startJob(label: string, opts: { unit?: string; quietUnderMs?: number } = {}): StatusJob {
  const startedAt = Date.now()
  let saidAt = startedAt
  let announced = false
  let over = false
  let done = 0
  let total = 0
  let tenth = 0
  let stageText = ''
  running += 1
  clearTimeout(idleTimer)

  const announce = () => {
    announced = true
    idleOwed = true
    saidAt = Date.now()
    say(`${label}: started. ${KEEP_RUNNING}`)
  }
  const report = () => {
    if (!announced) return
    saidAt = Date.now()
    const where =
      total > 0
        ? `${done} of ${total} ${opts.unit ?? 'steps'} (${Math.floor((done * 100) / total)}%)`
        : stageText || 'still working'
    say(`${label}: ${where}, ${duration(saidAt - startedAt)} so far. ${KEEP_RUNNING}`)
  }

  let delayed: NodeJS.Timeout | undefined
  if (opts.quietUnderMs) delayed = setTimeout(announce, opts.quietUnderMs).unref()
  else announce()
  const beat = setInterval(() => {
    if (Date.now() - saidAt >= HEARTBEAT_MS) report()
  }, HEARTBEAT_MS / 4).unref()

  const end = (outcome: string) => {
    if (over) return
    over = true
    clearTimeout(delayed)
    clearInterval(beat)
    running -= 1
    if (announced) say(`${label}: ${outcome}`)
    oweIdle()
  }

  return {
    progress(nextDone, nextTotal) {
      if (over || nextTotal <= 0 || (nextDone === done && nextTotal === total)) return
      done = nextDone
      total = nextTotal
      const nextTenth = Math.floor((done * 10) / total)
      if (done < total && (nextTenth > tenth || Date.now() - saidAt >= PROGRESS_EVERY_MS)) {
        tenth = nextTenth
        report()
      }
    },
    stage(text) {
      if (over || text === stageText) return
      stageText = text
      report()
    },
    finish: (note) => end(`finished after ${duration(Date.now() - startedAt)}${note ? `, ${note}` : ''}.`),
    fail: () => end(`did not finish (${duration(Date.now() - startedAt)}). The lines above may say why.`),
  }
}

/** A job that lasts as long as one request: finished when the answer is sent
 *  without an error, otherwise (an error, or the caller left) not. */
export function jobForResponse(res: Response, label: string, opts: { quietUnderMs?: number } = {}): void {
  // Nothing to follow if the caller has already gone: 'close' will not fire again.
  if (res.destroyed) return
  const job = startJob(label, opts)
  res.once('close', () => (res.writableFinished && res.statusCode < 400 ? job.finish() : job.fail()))
}
