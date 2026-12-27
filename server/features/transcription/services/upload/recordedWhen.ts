// When a recording was made, from the info.txt a Craig zip carries. The time
// of the upload says nothing about it, so without that file it stays unknown.

import type { SessionManifest } from '../sessions/sessionManifest.js'

type Recorded = SessionManifest['recorded']

/** Craig's "Start time:" line, as an ISO time; null when it is not there. A
 *  time without its zone could be hours out, so it is not used. */
export function craigStart(info: string): string | null {
  const said = /^\s*Start time:\s*(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d))\s*$/im.exec(info)?.[1]
  const at = said ? Date.parse(said) : NaN
  return Number.isNaN(at) ? null : new Date(at).toISOString()
}

/** A session's recording with one more part added. The end is known only
 *  while every part says when it began: breaks fall between the parts. */
export function withPart(recorded: Recorded, isFirst: boolean, start: string | null, durationMs: number): Recorded {
  if (!isFirst && !recorded) return undefined
  if (!start) return recorded && { from: recorded.from }
  const end = new Date(Date.parse(start) + durationMs).toISOString()
  if (!recorded) return { from: start, to: end }
  const from = start < recorded.from ? start : recorded.from
  return recorded.to ? { from, to: end > recorded.to ? end : recorded.to } : { from }
}
