// Chunker that prefers natural break points over hard substring cuts.
//
// Cascade of splitters, each with its own joiner:
//   1. Paragraphs (joined by \n\n) — preferred boundary.
//   2. Turns (joined by '\n') — used when a single paragraph overflows, so a
//      transcript with one speaker per line and no blank lines keeps its lines.
//   3. Sentences (joined by ' ') — used when a single turn overflows.
//   4. Any line (joined by '\n') — used when a single sentence overflows, as
//      in unpunctuated captions.
//   5. Hard substring cut at `target` — last resort.
//
// Choosing natural boundaries protects Phase 3 chronicle continuity by
// avoiding mid-sentence and mid-thought splits.

const SENTENCE_END_RE = /([.!?])(\s+)(?=[A-Z"'(\[])/g
/** A line that opens a new turn: a speaker tag, "Name:" or a time stamp. */
const TURN_START_RE = /^\s*(?:[[(«]|[A-Z][A-Za-z' .-]{1,40}:\s|\d{1,2}:\d{2})/
const LINE_ENDS_SENTENCE_RE = /[.!?…]["'”’)\]]*\s*$/

type Splitter = {
  split: (s: string) => string[]
  /** How to rejoin units of this kind when packing. */
  joiner: string
}

function splitOnSentences(text: string): string[] {
  const indices: number[] = []
  let m: RegExpExecArray | null
  SENTENCE_END_RE.lastIndex = 0
  while ((m = SENTENCE_END_RE.exec(text)) !== null) {
    indices.push(m.index + m[1].length + m[2].length)
  }
  if (!indices.length) return [text]
  const out: string[] = []
  let cursor = 0
  for (const idx of indices) {
    out.push(text.slice(cursor, idx))
    cursor = idx
  }
  out.push(text.slice(cursor))
  return out.map((s) => s.trim()).filter(Boolean)
}

function splitOnLines(text: string): string[] {
  return text.split(/\r?\n/).filter((l) => l.trim())
}

/** Lines, except that a line wrapped mid-sentence (pasted prose) stays with
 *  the one before it, so a cut does not fall inside a sentence. */
function splitOnTurns(text: string): string[] {
  const units: string[] = []
  for (const line of splitOnLines(text)) {
    const last = units.length - 1
    if (last < 0 || TURN_START_RE.test(line) || LINE_ENDS_SENTENCE_RE.test(units[last])) units.push(line)
    else units[last] += `\n${line}`
  }
  return units
}

/** A name and a player's name in brackets, at their longest. */
const LABEL_MAX_CHARS = 170

/** `at`, or the start of the speaker's label it would cut in two. */
export function besideLabel(text: string, at: number): number {
  let depth = 0
  let start = at
  for (let i = Math.max(0, at - LABEL_MAX_CHARS); i < at; i++) {
    if (text[i] === '\n') depth = 0
    else if (text[i] === '[' && depth++ === 0) start = i
    else if (text[i] === ']' && depth > 0) depth--
  }
  const end = depth ? text.slice(start, start + LABEL_MAX_CHARS).search(/[\]\n]/) : -1
  return end >= 0 && text[start + end] === ']' ? start : at
}

function hardCut(text: string, target: number): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; ) {
    const beside = besideLabel(text, i + target)
    const end = beside > i ? beside : i + target
    out.push(text.slice(i, end))
    i = end
  }
  return out
}

function pack(units: string[], target: number, joiner: string, fallbacks: Splitter[]): string[] {
  const chunks: string[] = []
  let current = ''
  const push = () => {
    if (current.length > 0) {
      chunks.push(current)
      current = ''
    }
  }
  for (const unit of units) {
    if (unit.length > target) {
      push()
      if (fallbacks.length === 0) {
        for (const c of hardCut(unit, target)) chunks.push(c)
        continue
      }
      const [next, ...rest] = fallbacks
      const subChunks = pack(next.split(unit), target, next.joiner, rest)
      for (const c of subChunks) chunks.push(c)
      continue
    }
    const candidate = current ? current + joiner + unit : unit
    if (candidate.length > target) {
      push()
      current = unit
    } else {
      current = candidate
    }
  }
  push()
  return chunks
}

export function chunkText(text: string, target: number): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.length <= target) return [trimmed]

  const paragraphs = trimmed.split(/\n\n+/)
  return pack(paragraphs, target, '\n\n', [
    { split: splitOnTurns, joiner: '\n' },
    { split: splitOnSentences, joiner: ' ' },
    { split: splitOnLines, joiner: '\n' },
  ])
}

// Scene-break cuts (pipeline goal G5, with the session ledger on). The
// chronicle reads better when a part ends where a scene does, so its chunks
// are cut, where one falls in the last quarter of a chunk's room, at the turn
// that starts a new scene. No chunk grows past `target`, and a transcript
// with no scene breaks is cut by chunkText exactly as before. A DM the
// transcript tags only by first name is not recognised as the DM here.

/** A chunk ends at a scene break only when the break leaves it at least this
 *  full, so cutting at scenes never means many more, smaller chunks. */
export const SCENE_BAND = 0.75

/** The DM's speaker tag: "[DM (Name)]" as grounding writes it, "(DM)", or "DM:". */
const DM_LINE_RE = /^(?:\[(?:DM|GM|Dungeon Master)\b[^\]]*\]|\((?:DM|GM|Dungeon Master)\b[^)]*\)|(?:DM|GM|Dungeon Master):)\s*/i
const ANY_TAG_RE = /^(?:\[[^\]\n]{1,60}\]|\([^)\n]{1,60}\)|[A-Z][A-Za-z' .-]{1,40}:)\s/m
/** What a DM says when the story moves on. */
const SCENE_PHRASE_RE =
  /\b(?:meanwhile|later that (?:day|night|evening|morning)|the (?:next|following) (?:morning|day|evening|night)|that (?:night|evening)|(?:a few|several|some|a couple of|two|three) (?:hours|days|weeks) later|hours later|days later|(?:after|take|taking) a (?:long|short) rest|when you (?:wake|awake)|cut to|fast[- ]forward|time skip)\b/i
/** Arrival moves the scene only when the turn opens with it: "you reach for
 *  your sword" later in a line is narration. */
const ARRIVAL_RE = /^(?:(?:and|so|eventually|finally),?\s+)?you (?:arrive|reach|make your way)\b/i
/** A divider line ("---", "* * *") or a heading. */
const DIVIDER_RE = /^(?:[-*_](?:\s*[-*_]){2,}|#{1,6}\s+\S.*)$/
/** "[1:02:03]" or "01:02:03" at a line's start. */
const STAMP_RE = /^\[?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\]?/
/** A silence this long between two time-stamped lines is a scene break. */
const PAUSE_SECONDS = 120

/** Where each utterance starts: every line, and every speaker tag inside a
 *  line (chunkText joins a transcript with no blank lines into long lines,
 *  so after grounding one line can hold many turns). */
const TAG_START_RE = /(?<=\s)(?:\[[^\]\n]{1,60}\]|\([^)\n]{1,60}\))(?=\s)/g

/** Offsets of the utterances that start a new scene (never 0). */
export function sceneBreakOffsets(text: string): number[] {
  const tagged = ANY_TAG_RE.test(text)
  const starts = new Set<number>([0])
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.add(at + 1)
  for (const m of text.matchAll(TAG_START_RE)) starts.add(m.index)
  const sorted = [...starts].filter((o) => o < text.length).sort((a, b) => a - b)
  const out: number[] = []
  let lastStamp: number | null = null
  sorted.forEach((offset, i) => {
    const t = text.slice(offset, sorted[i + 1] ?? text.length).trim()
    const stamp = t.match(STAMP_RE)
    const seconds = stamp ? Number(stamp[1] ?? 0) * 3600 + Number(stamp[2]) * 60 + Number(stamp[3]) : null
    const paused = seconds !== null && lastStamp !== null && seconds - lastStamp >= PAUSE_SECONDS
    if (seconds !== null) lastStamp = seconds
    const dm = DM_LINE_RE.test(t)
    // In a tagged transcript only the DM moves the scene; in plain text a
    // line that opens with the phrase does.
    // Near the start of the turn: "you reach for your sword" later in a
    // DM line is narration, not a new scene.
    const said = dm ? t.replace(DM_LINE_RE, '') : t
    const opens = SCENE_PHRASE_RE.test(said.slice(0, 60)) || ARRIVAL_RE.test(said)
    const phrase = dm ? opens : !tagged && opens
    if (offset > 0 && (paused || DIVIDER_RE.test(t) || phrase)) out.push(offset)
  })
  return out
}

/** chunkText, but a chunk ends at a scene break where one falls late enough
 *  in it. Between breaks it cuts at the last blank line, line, speaker turn
 *  or sentence end in the second half of the chunk's room, so no part is
 *  left as a sliver. A transcript with no scene break is cut by chunkText. */
export function chunkTextAtScenes(text: string, target: number): string[] {
  const trimmed = text.trim()
  if (trimmed.length <= target) return chunkText(trimmed, target)
  const breaks = sceneBreakOffsets(trimmed)
  if (!breaks.length) return chunkText(trimmed, target)
  return cutAt(trimmed, chunkCuts(trimmed, target, breaks)).filter(Boolean)
}

/** Where `text` is cut into parts of at most `target`: at the last of `breaks`
 *  in the end of a part's room, else at the last natural place in its second
 *  half, so no part but the final one is a sliver. */
export function chunkCuts(text: string, target: number, breaks: readonly number[] = []): number[] {
  const cuts: number[] = []
  let pos = 0
  while (text.length - pos > target) {
    const hi = pos + target
    const lo = pos + Math.floor(target * SCENE_BAND)
    pos = breaks.filter((b) => b > lo && b <= hi).pop() ?? naturalCut(text, pos + Math.floor(target / 2), hi)
    cuts.push(pos)
  }
  return cuts
}

/** `text` in parts, cut at each of `cuts`. */
export function cutAt(text: string, cuts: readonly number[]): string[] {
  return [0, ...cuts].map((from, i) => text.slice(from, cuts[i] ?? text.length).trim())
}

/** The last natural place to cut in text[lo, hi): a blank line, a line, a
 *  speaker turn, a sentence end; `hi` when there is none. */
function naturalCut(text: string, lo: number, hi: number): number {
  const win = text.slice(lo, hi)
  for (const sep of ['\n\n', '\n']) {
    // One that starts right at `hi` still ends a part that fits.
    const i = text.slice(lo, hi + sep.length).lastIndexOf(sep)
    if (i >= 0) return lo + i + sep.length
  }
  const tags = [...win.matchAll(TAG_START_RE)]
  if (tags.length) return lo + tags[tags.length - 1].index
  const ends = [...win.matchAll(/[.!?]\s+/g)]
  if (ends.length) {
    const m = ends[ends.length - 1]
    return lo + m.index + m[0].length
  }
  return hi
}
