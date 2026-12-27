// Sends the screen's files and lists compressed. The app's code and the lore
// list run to megabytes, which a phone or another computer on the network
// otherwise waits for in full.

import compression from 'compression'
import type { RequestHandler } from 'express'

/** Only answers to reads are compressed: a POST may stream a run's output, and
 *  a live event stream must arrive line by line, not when a buffer fills. */
export function compressReplies(): RequestHandler {
  return compression({
    filter: (req, res) =>
      (req.method === 'GET' || req.method === 'HEAD') &&
      !String(res.getHeader('Content-Type') ?? '').includes('text/event-stream') &&
      compression.filter(req, res),
  })
}
