// Which saved recording an older chronicle was written from. Its own transcript
// has its names corrected and no times; the recording's captions have both the
// words as they were said and how long they went on.

import { turnsIn } from './voices.js'

/** Words said in a row, which two evenings hardly ever share. */
const RUN = 6
/** Runs of words looked for in each part of a chronicle's transcript. */
const PROBES = 60
/** They must be heard in the beginning, the middle and the end. */
const PARTS = 5
/** Correcting names breaks some runs in every part, never most of them. */
const HEARD = 0.3
/** And there must be about as many words in both, or a recording of two
 *  evenings, or of most of one, would pass for the whole of it. */
const AS_LONG = 0.85

function runsOf(transcript: string): string[] {
  const words = turnsIn(transcript).map((t) => t.text).join(' ').toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []
  return words.slice(0, Math.max(0, words.length - RUN + 1)).map((_, i) => words.slice(i, i + RUN).join(' '))
}

/** Runs from all through a transcript, each with the part it is in. */
function probesOf(runs: readonly string[]): Map<string, number> {
  const wanted = Math.min(runs.length, PROBES * PARTS)
  return new Map(Array.from({ length: wanted }, (_, i) => [runs[Math.floor((i * runs.length) / wanted)], Math.floor((i * PARTS) / wanted)]))
}

/** Looks at one recording at a time, so that a year of them need not be in
 *  memory together. */
export function recordingFinder(chronicles: readonly { id: string; transcript: string }[] = []) {
  const wanted = new Map<string, { id: string; part: number }[]>()
  const probes: { id: string; inPart: number[]; length: number }[] = []
  const add = ({ id, transcript }: { id: string; transcript: string }) => {
    const runs = runsOf(transcript)
    const own = probesOf(runs)
    for (const [run, part] of own) wanted.set(run, [...(wanted.get(run) ?? []), { id, part }])
    const inPart = Array.from({ length: PARTS }, (_, p) => [...own.values()].filter((x) => x === p).length)
    probes.push({ id, inPart, length: runs.length })
  }
  chronicles.forEach(add)
  return {
    /** One more chronicle: many of them are a lot to take in at once. */
    add,
    /** The chronicles this recording holds all of, and how well (0 to 1). */
    heardIn(captions: string): { id: string; share: number }[] {
      const heard = new Map(probes.map(({ id }) => [id, new Array<number>(PARTS).fill(0)]))
      const runs = runsOf(captions)
      for (const run of new Set(runs)) for (const { id, part } of wanted.get(run) ?? []) heard.get(id)![part] += 1
      return probes.flatMap(({ id, inPart, length }) => {
        const shares = heard.get(id)!.map((n, p) => (inPart[p] ? n / inPart[p] : 0))
        const share = Math.min(...shares)
        const asLong = Math.min(length, runs.length) / Math.max(length, runs.length, 1)
        return share >= HEARD && asLong >= AS_LONG ? [{ id, share }] : []
      })
    },
  }
}
