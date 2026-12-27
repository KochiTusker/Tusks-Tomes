// One backup or restore at a time, also between two copies of the app that
// share an installation: a second window of a dev server, or a settings folder
// copied to another computer.
//
// Whoever holds the lock keeps touching it. One that stays untouched was left
// by an app that was stopped, and is taken over. Watching for a change rather
// than comparing dates works between computers whose clocks disagree.

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { BackupStop, errorCode } from './files.js'

const TOUCH_EVERY_MS = 3_000
const LEFT_BEHIND_MS = 15_000
const LOOK_EVERY_MS = 500

const busy = () => new BackupStop('busy', 'Another window of this app is backing up or restoring right now. Wait for it to finish, then try again.')

/** Take the lock, or stop with `busy`. Answers how to let go of it. */
export async function takeLock(file: string, leftBehindMs = LEFT_BEHIND_MS): Promise<() => Promise<void>> {
  const mine = randomUUID()
  while (!(await create(file, mine))) await waitUntilLeft(file, leftBehindMs)
  // Two may have taken over the same leftover: the last to write has it.
  if ((await fs.readFile(file, 'utf8').catch(() => '')) !== mine) throw busy()
  const touch = setInterval(() => {
    const now = new Date()
    void fs.utimes(file, now, now).catch(() => undefined)
  }, TOUCH_EVERY_MS)
  touch.unref()
  return async () => {
    clearInterval(touch)
    if ((await fs.readFile(file, 'utf8').catch(() => '')) === mine) await fs.rm(file, { force: true }).catch(() => undefined)
  }
}

async function create(file: string, mine: string): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    try {
      await fs.writeFile(file, mine, { flag: 'wx' })
      return true
    } catch (err) {
      if (errorCode(err) === 'EEXIST') return false
      // Another computer tidied the folder away in between.
      if (errorCode(err) !== 'ENOENT' || attempt === 3) throw err
    }
  }
}

/** Watch a lock someone has. Removes one nobody has touched for a while. */
async function waitUntilLeft(file: string, leftBehindMs: number): Promise<void> {
  const look = async () => {
    const stat = await fs.stat(file).catch(() => null)
    return stat && `${stat.mtimeMs} ${stat.ino}`
  }
  const first = await look()
  for (let waited = 0; waited < leftBehindMs; waited += LOOK_EVERY_MS) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS))
    const now = await look()
    if (now === null) return
    if (now !== first) throw busy()
  }
  await fs.rm(file, { force: true })
}
