// One upload at a time is added to a session, and nothing else changes the
// session while it is: unpacking a long recording takes minutes.

import type { Response } from 'express'

const adding = new Map<string, Promise<unknown>>()

/** True while audio is being added to the session, or is waiting to be. */
export function isAddingAudio(sessionId: string): boolean {
  return adding.has(sessionId)
}

/** Run `task` after any earlier addition to the same session has ended. */
export function addingAudio<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
  const run = (adding.get(sessionId) ?? Promise.resolve()).then(task, task)
  adding.set(sessionId, run)
  const release = () => {
    if (adding.get(sessionId) === run) adding.delete(sessionId)
  }
  void run.then(release, release)
  return run
}

/** Answers 409 and returns true while audio is being added to the session. */
export function rejectWhileAddingAudio(sessionId: string, res: Response): boolean {
  if (!isAddingAudio(sessionId)) return false
  res.status(409).json({ error: 'Audio is still being added to this session. Try again when it has finished.' })
  return true
}
