import type { Response } from 'express'
import { RunRefused } from '../../server-runs/index.js'

/** Answers with what the work gives. What can't be done is said, not an error
 *  of the server's. */
export async function orRefused(res: Response, work: () => Promise<unknown>): Promise<void> {
  try {
    res.json(await work())
  } catch (err) {
    if (!(err instanceof RunRefused)) throw err
    res.status(err.status).json({ error: err.message })
  }
}
