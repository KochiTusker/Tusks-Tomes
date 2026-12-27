// About how many lines an AI left out of the transcript it was asked to copy.
// An AI correcting names now and then drops a line, or writes "[omitted]" over
// it, and says nothing. This only counts: the AI's answer is never changed.

import { stripTranscriptMarkers } from '../../contracts/transcriptMarkers.js'

/** A line's number (speakerDetach.ts), or several an AI wrote as one. */
const NUMBER_RE = /«\d+[^»\n]{0,12}»\s*/g
/** "[PC-Alpha (Player 1)] ..." or "Mira: ...". */
const LABEL_RE = /^\s*(?:\[[^\]\n]+\](?=\s+\S)|\p{Lu}[\p{L}\p{M}' .-]{0,40}:(?=\s))/u
/** A line that is nothing but words in brackets: "[omitted]", "(laughs)". */
const ASIDE_RE = /^\s*(?:\[[^\]\n]*\]|\([^)\n]*\)|<[^>\n]*>|\*[^*\n]*\*)[.\s]*$/
/** "Omitted.", "Lines 3-6 removed." */
const GAP_RE = /^\W*(?:(?:lines?|content|text|passage)\s+(?:\d[\d\s–-]{0,12})?)?(?:omitted|redacted|censored|removed|skipped|deleted|left out)\W*$/iu

type Line = { at: number; words: string[] }

/** The lines of `text` that say something, without who says it. */
function read(text: string): Line[] {
  const lines = text.split('\n').flatMap((line) => {
    const said = stripTranscriptMarkers(line.replace(NUMBER_RE, '')).replace(LABEL_RE, '')
    if (ASIDE_RE.test(said) || GAP_RE.test(said)) return []
    const words = said.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)
    return words ? [words] : []
  })
  return lines.map((words, at) => ({ at, words }))
}

/** Words, each as often as it is there. */
type Bag = Map<string, number>
const add = (bag: Bag, words: readonly string[]) => words.forEach((w) => bag.set(w, (bag.get(w) ?? 0) + 1))

/** Takes `words` out of `bag` if it has half of them or more. Says which it did
 *  not have; null, and nothing is taken, when that is most of them. */
function take(bag: Bag, words: readonly string[]): string[] | null {
  const missing: string[] = []
  const taken: string[] = []
  for (const word of words) {
    const n = bag.get(word) ?? 0
    if (n > 0) {
      bag.set(word, n - 1)
      taken.push(word)
    } else missing.push(word)
  }
  if (taken.length * 2 >= words.length) return missing
  add(bag, taken)
  return null
}

/** The lines of `a` and of `b` that are not in both, word for word. */
function unlike(a: readonly Line[], b: readonly Line[]): [Line[], Line[]] {
  const key = (line: Line) => line.words.join(' ')
  const there: Bag = new Map()
  add(there, b.map(key))
  const onlyA = a.filter((line) => !take(there, [key(line)]))
  return [onlyA, b.filter((line) => take(there, [key(line)]))]
}

/** Where the numbers from `least` on begin in a sorted list. */
function from(sorted: readonly number[], least: number): number {
  let [low, high] = [0, sorted.length]
  while (low < high) {
    const mid = (low + high) >> 1
    if (sorted[mid] < least) low = mid + 1
    else high = mid
  }
  return low
}

/** How many lines from its own place a line is looked for. */
const REACH = 250
/** The lines of the answer most like a line that are tried for it. */
const TRIED = 12

/**
 * About how many lines of `raw` have no trace in `reply`, an AI's copy of it.
 * A line with a name put right, or merged into another, split or moved is there.
 * One line in other words makes up for one that is not found.
 */
export function missingLines(raw: string, reply: string): number {
  if (raw.trim() === reply.trim()) return 0
  const [said, heard] = unlike(read(raw), read(reply))
  if (!said.length) return 0

  // Which lines of the answer have words in common with each line.
  const linesWith = new Map<string, number[]>()
  heard.forEach(({ words }, h) => {
    for (const word of new Set(words)) {
      const lines = linesWith.get(word)
      if (lines) lines.push(h)
      else linesWith.set(word, [h])
    }
  })
  let first = 0
  const likely = said.flatMap(({ at, words }, r) => {
    while (first < heard.length && heard[first].at < at - REACH) first++
    const shared = new Map<number, number>()
    const own = new Set(words)
    for (const word of own) {
      const lines = linesWith.get(word) ?? []
      for (let i = from(lines, first); i < lines.length && heard[lines[i]].at <= at + REACH; i++) shared.set(lines[i], (shared.get(lines[i]) ?? 0) + 1)
    }
    return [...shared]
      .filter(([, n]) => n * 2 >= own.size)
      .map(([h, n]) => ({ r, h, n, far: Math.abs(heard[h].at - at) }))
      .sort((a, b) => b.n - a.n || a.far - b.far)
      .slice(0, TRIED)
  })

  // The most alike first, each word of the answer standing for one that was said.
  const left = heard.map(({ words }) => {
    const bag: Bag = new Map()
    add(bag, words)
    return bag
  })
  const found = new Set<number>()
  const used = new Set<number>()
  const lost: Bag = new Map()
  for (const { r, h } of likely.sort((a, b) => b.n - a.n || a.far - b.far)) {
    const missing = found.has(r) ? null : take(left[h], said[r].words)
    if (!missing) continue
    found.add(r)
    used.add(h)
    add(lost, missing)
  }

  // The rest of a line that was split is nothing new.
  const more = heard.filter((line, h) => !used.has(h) && !take(lost, line.words))
  // A line split into many, or put somewhere else altogether.
  const loose: Bag = new Map()
  for (const { words } of more) add(loose, words)
  const gone = said.filter((line, r) => !found.has(r) && !(line.words.length > 3 && take(loose, line.words)))
  return Math.max(0, gone.length - more.length)
}
