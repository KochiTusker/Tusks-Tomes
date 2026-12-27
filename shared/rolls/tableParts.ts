// The parts of the transcript worth reading: where Foundry's own clock says
// dice were rolled. The rest of the evening is never sent to an AI.
//
// Every part is the same small size whichever model reads it, so a big model
// and a small one are asked exactly the same questions. A part ends just
// before somebody's dice, not in the middle of a turn, wherever it can.

import type { Cue } from './clock.js'
import type { DiceTurn } from './turns.js'

export type PartLine = { speaker: string | null; at: number; text: string }

export type TablePart = {
  /** What was said just before, for sense only. */
  before: PartLine[]
  /** The lines to read, numbered from 1 in the request. */
  lines: PartLine[]
  /** The Foundry names that rolled around here. */
  rollers: string[]
}

/** Fits a small local model's 4,096-token window with room for the answer. */
const PART_CHARS = 3_600
const LINE_CHARS = 280
/** Dice this far apart belong to different fights. */
const FIGHT_GAP = 240
const LEAD_IN = 45
const RUN_OUT = 75
const LINES_BEFORE = 4

const size = (l: PartLine) => l.text.length + (l.speaker?.length ?? 0) + 8

/** One speaker's cues in a row read as one line. */
function asLines(cues: readonly Cue[]): PartLine[] {
  const lines: PartLine[] = []
  let lastAt = -Infinity
  for (const cue of cues) {
    const last = lines.at(-1)
    const text = cue.text.replace(/\s+/g, ' ').trim()
    if (!text) continue
    if (last && last.speaker === cue.speaker && cue.at - lastAt < 8 && last.text.length + text.length < LINE_CHARS) last.text += ` ${text}`
    else lines.push({ speaker: cue.speaker, at: cue.at, text })
    lastAt = cue.at
  }
  return lines
}

export function tableParts(cues: readonly Cue[], turns: readonly DiceTurn[], offset: number): TablePart[] {
  const fights: { from: number; to: number }[] = []
  for (const t of turns) {
    const last = fights.at(-1)
    if (last && t.start - last.to <= FIGHT_GAP) last.to = Math.max(last.to, t.end)
    else fights.push({ from: t.start, to: t.end })
  }
  const parts: TablePart[] = []
  for (const fight of fights) {
    const lines = asLines(cues.filter((c) => c.at >= fight.from + offset - LEAD_IN && c.at <= fight.to + offset + RUN_OUT))
    const starts = turns.map((t) => t.start + offset)
    let from = 0
    while (from < lines.length) {
      let to = from
      let chars = 0
      while (to < lines.length && (to === from || chars + size(lines[to]) <= PART_CHARS)) chars += size(lines[to++])
      if (to < lines.length) {
        // The last quiet moment before someone's dice, in the later half.
        for (let cut = to; cut > from + (to - from) / 2; cut--) {
          if (starts.some((s) => s - 12 > lines[cut - 1].at && s - 12 <= lines[cut].at)) {
            to = cut
            break
          }
        }
      }
      const partLines = lines.slice(from, to)
      const [t0, t1] = [partLines[0].at, lines[to]?.at ?? Infinity]
      const rollers = new Set(turns.filter((t) => t.end + offset >= t0 - 30 && t.start + offset <= t1 + 30).map((t) => t.who))
      if (rollers.size) parts.push({ before: lines.slice(Math.max(0, from - LINES_BEFORE), from), lines: partLines, rollers: [...rollers] })
      from = to
    }
  }
  return parts
}
