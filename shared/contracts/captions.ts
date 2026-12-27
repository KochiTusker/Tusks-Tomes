// One caption cue: what Caption Repair parses, and what a chronicle run carries
// for a captions transcript.

export type SbvCue = {
  startMs: number
  endMs: number
  /** Original timestamp strings — preserved verbatim for round-trip output. */
  startStr: string
  endStr: string
  /** Cue body. May contain internal newlines if the original cue spanned lines. */
  text: string
}

/** The line above each caption in an .sbv or .srt file. */
const CUE_TIMES = /^\s*\d+:\d\d:\d\d[.,]\d{3}\s*(?:,|-->)\s*(\d+):(\d\d):(\d\d)[.,]\d{3}\s*$/

/** The words alone. */
export const withoutCueTimes = (text: string): string => text.split(/\r?\n/).filter((l) => !CUE_TIMES.test(l)).join('\n')

/** Whole minutes up to the last word; undefined for a text without times. */
export function minutesInCaptions(text: string): number | undefined {
  const ends = text.split(/\r?\n/).flatMap((line) => {
    const time = CUE_TIMES.exec(line)
    return time ? [Number(time[1]) * 60 + Number(time[2]) + Number(time[3]) / 60] : []
  })
  return ends.length ? Math.round(ends.reduce((a, b) => Math.max(a, b))) : undefined
}
