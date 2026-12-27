// Sessions that arrived from Foundry, until the user has read their dice.
//
// Each is two files in {dataDir}/session-rolls/from-foundry/, named by a hash of
// Foundry's session id, so nothing from outside becomes a path. Nothing here is
// ever deleted by a new arrival, by reading the dice or by leaving one out:
// only when the user clears it.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { sessionRollsDir, writeFileAtomic, writeJson } from '../../../platform/appData.js'
import { parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { changesRows, copiesIn, mergeCopies } from '../../../../shared/rolls/copies.js'
import { foundryId, readRollFile } from '../../../../shared/rolls/rollFile.js'
import type { ClearReceived, ReceivedSession, ReceivedSessionFile, ReceivedState, SessionReceipt } from '../../../../shared/contracts/foundryLink.js'

/** Years of evenings. Beyond it something is wrong, and the disk is the user's. */
const MAX_STORED_BYTES = 250_000_000
const MAX_SESSIONS = 2_000

const dir = () => path.join(sessionRollsDir(), 'from-foundry')
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32)
const about = (id: string) => path.join(dir(), `${id}.json`)
const rows = (id: string) => path.join(dir(), `${id}.csv`)
export const isReceivedId = (id: string) => /^[0-9a-f]{32}$/.test(id)

/** One change at a time: the same session can arrive from two GM screens at once. */
let lastChange: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const mine = lastChange.then(work, work)
  lastChange = mine.catch(() => {})
  return mine
}

const fileNames = () => fs.readdir(dir()).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? [] : Promise.reject(err)))

/** Null when it isn't there or is damaged, and then it is simply sent again.
 *  One that can't be opened just now is an error, so nothing is written over it. */
async function read<T>(file: string, parse: (text: string) => T | null): Promise<T | null> {
  const saved = await readSavedFile(file, parse)
  if (saved.state === 'unreadable') throw new Error(`a session from Foundry can't be read: ${saved.reason}`)
  return saved.state === 'ok' ? saved.value : null
}
const known = (id: string) => read(about(id), (text) => parseJsonObject(text) as ReceivedSession | null)

export async function listReceived(): Promise<ReceivedSession[]> {
  const ids = (await fileNames()).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter(isReceivedId)
  const all: ReceivedSession[] = []
  for (const id of ids) {
    const session = await known(id).catch(() => null)
    if (session) all.push(session)
  }
  return all.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
}

export async function getReceived(id: string): Promise<ReceivedSessionFile | null> {
  return oneAtATime(async () => {
    const session = await known(id)
    return session && { ...session, csv: await fs.readFile(rows(id), 'utf8') }
  })
}

const NOT_ONE_SESSION = 'This is not one session of the Tusk dice recorder.'

export type Arrival = { ok: true; receipt: SessionReceipt } | { ok: false; status: 422 | 507; error: string }

/** Store one session. The receipt is only given once it is on disk, because
 *  Foundry counts the session as handed over from then on. `speaksFor` says
 *  whether this website may correct what another address sent before. */
export async function receive(text: string, origin: string, speaksFor: (owner: string) => Promise<boolean>): Promise<Arrival> {
  const copies = copiesIn(text)
  const check = copies?.length === 1 ? readRollFile(text) : null
  if (!copies || !check) return { ok: false, status: 422, error: NOT_ONE_SESSION }
  if (!check.ok) return { ok: false, status: 422, error: check.reason }
  const [arrived] = copies
  // Whose session it is goes by this name, so whoever reads the file later has
  // to find the same one in it.
  if (check.sessions.some((s) => foundryId(s) !== arrived.session)) return { ok: false, status: 422, error: NOT_ONE_SESSION }
  const id = hash(arrived.session)

  return oneAtATime(async () => {
    const before = await known(id)
    const kept = before && (await read(rows(id), (text) => copiesIn(text)?.[0] ?? null))
    // Another website can add to a session, but never change a row it has. It
    // is told so, because a receipt would end its asking.
    const sameSite = !before || before.origin === origin || (await speaksFor(before.origin))
    if (kept && !sameSite && changesRows(kept, arrived)) {
      return { ok: false, status: 422, error: 'This session came from another Foundry address, which is still linked. Correct it from there.' }
    }
    const copy = !kept ? arrived : sameSite ? mergeCopies(kept, arrived) : mergeCopies(arrived, kept)
    const digest = hash(copy.csv)
    const receipt = { session: arrived.session, rows: arrived.ids.length }
    if (kept && before.digest === digest) return { ok: true, receipt }

    const merged = readRollFile(copy.csv)
    if (!merged.ok) return { ok: false, status: 422, error: merged.reason }

    const names = await fileNames()
    let bytes = copy.csv.length
    for (const f of names) bytes += await fs.stat(path.join(dir(), f)).then((s) => s.size, () => 0)
    if (bytes > MAX_STORED_BYTES || (!before && names.length >= 2 * MAX_SESSIONS)) {
      return { ok: false, status: 507, error: 'Tomes is holding too many sessions from Foundry.' }
    }
    const test = merged.sessions.every((s) => s.test !== null)
    // Left out as a test, and then a game was played in it.
    const stillLeftOut = before?.state === 'left-out' && !(before.test && !test)
    const session: ReceivedSession = {
      id,
      session: arrived.session,
      origin: kept && !sameSite ? before.origin : origin,
      receivedAt: new Date().toISOString(),
      digest,
      state: stillLeftOut ? 'left-out' : 'waiting',
      test,
    }
    // The rows first: without the second file they are simply sent again.
    await writeFileAtomic(rows(id), copy.csv)
    await writeJson(about(id), session)
    return { ok: true, receipt }
  })
}

/** Remove these for good. One that a longer copy replaced meanwhile stays,
 *  because the user has not seen it. Says how many went. */
export function clear(sessions: ClearReceived['sessions']): Promise<number> {
  return oneAtATime(async () => {
    let cleared = 0
    for (const { id, digest } of sessions) {
      if ((await known(id))?.digest !== digest) continue
      // The rows last: left alone they are written over if it is sent again.
      await fs.rm(about(id), { force: true })
      await fs.rm(rows(id), { force: true })
      cleared += 1
    }
    return cleared
  })
}

/** What the user did with it. Refused when a longer copy came in meanwhile,
 *  which they have not seen. */
export function settle(id: string, digest: string, state: ReceivedState): Promise<boolean> {
  return oneAtATime(async () => {
    const session = await known(id)
    if (!session || session.digest !== digest) return false
    await writeJson(about(id), { ...session, state })
    return true
  })
}
