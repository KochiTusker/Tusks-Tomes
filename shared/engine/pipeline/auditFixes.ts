// Phase 2's transcript fixes: the small corrections the audit may propose
// alongside its DM questions, and the guard every one must pass before it
// touches the grounded transcript.
//
// The audit reads the transcript a few lines at a time, checking that each
// reply follows from what came before. Where one plainly does not, and the
// cause is a misheard word or name whose right form is obvious, it may emit a
// fix. The grounded transcript is mostly right and everything downstream
// (chronicle, extras, the saved library copy) reads it, so a fix is held to
// a strict, deterministic standard here rather than trusted because a model
// proposed it:
//
//  - it replaces text that occurs exactly once, inside the chunk the audit
//    was reading, so it cannot land somewhere the model was not looking;
//  - it stays on one line and leaves speaker tags and line markers alone;
//  - it changes only a few words and leaves most of the text as it was.
//
// A fix that fails any of these is not applied. The audit's DM questions are
// the route for anything uncertain; a rejected fix is simply dropped.

/** What the model proposes, after tolerant parsing. */
export type ProposedFix = {
  original: string
  corrected: string
  reason?: string
}

export type AppliedFix = ProposedFix & { chunkIndex: number }

/** Most words a single fix may change. */
export const MAX_FIX_CHANGED_WORDS = 3

/** Most fixes taken from one audit chunk. A chunk asking for more than this
 *  is rewriting, not fixing slips; the first ones are kept. */
export const MAX_FIXES_PER_CHUNK = 6

const MIN_ORIGINAL_CHARS = 6

/** Tolerant parse of the `{"fix": {...}}` items in an audit response array.
 *  Question items, and anything malformed, are ignored. */
export function parseProposedFixes(items: unknown[]): ProposedFix[] {
  const out: ProposedFix[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const fix = (item as Record<string, unknown>).fix
    if (!fix || typeof fix !== 'object') continue
    const rec = fix as Record<string, unknown>
    if (typeof rec.original !== 'string' || typeof rec.corrected !== 'string') continue
    const reason = typeof rec.reason === 'string' && rec.reason.trim() ? { reason: rec.reason.trim() } : {}
    out.push({ original: rec.original, corrected: rec.corrected, ...reason })
  }
  return out
}

function countOccurrences(haystack: string, needle: string): number {
  let n = 0
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) n++
  return n
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean)

/** Words of `a` not kept, in order, in `b` (via LCS), and vice versa — the
 *  larger of the two is how many words the edit changed. */
function changedWords(a: string[], b: string[]): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] =
        a[i].toLowerCase() === b[j].toLowerCase() ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const kept = dp[0][0]
  return Math.max(a.length - kept, b.length - kept)
}

// Speaker tags ([Name (Player)]) and detach markers («N») are structure, and
// a fix must never move or rename them.
const STRUCTURE_RE = /[[\]«»]/

/** Why a fix is refused, or null when it may be applied to `text`. */
export function rejectFix(fix: ProposedFix, chunk: string, text: string): string | null {
  const { original, corrected } = fix
  if (original.trim().length < MIN_ORIGINAL_CHARS) return 'too short to place'
  if (!corrected.trim()) return 'would delete text'
  if (original === corrected) return 'no change'
  if (/[\r\n]/.test(original) || /[\r\n]/.test(corrected)) return 'spans lines'
  if (STRUCTURE_RE.test(original) || STRUCTURE_RE.test(corrected)) return 'touches a speaker tag'
  const a = words(original)
  const b = words(corrected)
  const changed = changedWords(a, b)
  if (changed > MAX_FIX_CHANGED_WORDS) return 'changes too many words'
  if (changed * 2 > Math.max(a.length, b.length)) return 'rewrites most of the text'
  if (!chunk.includes(original)) return 'not in the chunk the audit read'
  if (countOccurrences(text, original) !== 1) return 'not unique in the transcript'
  return null
}

/**
 * Apply the fixes each audit chunk proposed, in chunk order, to the grounded
 * transcript. Each fix is checked against the text as it stands after the
 * ones before it, so two fixes can never compound into a bigger edit.
 */
export function applyAuditFixes(
  groundedTranscript: string,
  proposedByChunk: ReadonlyArray<{ chunkIndex: number; chunk: string; fixes: ProposedFix[] }>,
): { text: string; applied: AppliedFix[]; rejected: number } {
  let text = groundedTranscript
  const applied: AppliedFix[] = []
  let rejected = 0
  for (const { chunkIndex, chunk, fixes } of proposedByChunk) {
    fixes.forEach((fix, i) => {
      if (i >= MAX_FIXES_PER_CHUNK || rejectFix(fix, chunk, text) !== null) {
        rejected++
        return
      }
      text = text.replace(fix.original, () => fix.corrected)
      applied.push({ ...fix, chunkIndex })
    })
  }
  return { text, applied, rejected }
}
