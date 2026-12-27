// Saved session ledgers and the starter ledger (pipeline goal G7).
//
// With "Carry the ledger to the next session" on, a chronicle run that keeps
// a session ledger (G5) saves what it settled when it finishes, filed by
// campaign and session number in Tomes' own app data (never in the lore
// folder, never exported). The next session's run starts its ledger from
// that, so its first part already knows where the party stopped and who is
// who.
//
// Only the session just before is read, never a chain of older ones, and a
// run saves only what it settled itself (not the lines it started from), so
// nothing travels more than one session. A re-run of a session replaces its
// saved ledger. Every carried line passes the misheard-name check again when
// it is read, so a name corrected since is dropped rather than carried on.
//
// When the session before has no saved ledger, the run starts from that
// session's condensed chronicle in the chronicle library (its "previously"
// catch-up): one small AI call turns it into a starter ledger, saved in its
// place so the call is made once. If the call fails, the catch-up points are
// used as they are. With neither, the run starts empty, as it does with the
// switch off.
//
// Pure and isomorphic: the server chooses the seed, the run builds and saves.

/** What a saved ledger holds. */
export type SavedLedger = {
  campaign: string
  sessionNumber: number
  /** 'run': what a chronicle run settled; 'starter': built from the condensed chronicle. */
  kind: 'run' | 'starter'
  lines: string[]
  savedAt: string
  /** The saved session it came to this campaign with, when that was moved. */
  cameWith?: string
}

/** What a run of session N starts its ledger from. */
export type LedgerSeed =
  | { kind: 'saved'; fromSession: number; lines: string[] }
  | { kind: 'brief'; fromSession: number; narrative: string; bulletPoints: string[] }
  | { kind: 'none' }

/** About 400 tokens: the carried lines never crowd the session's own. */
export const SEED_MAX_CHARS = 1_600
/** The most lines one saved ledger keeps, and the size of each. */
export const SAVED_LEDGER_MAX_LINES = 40
export const SAVED_LINE_MAX_CHARS = 400
/** The condensed narrative sent for a starter: about 5k tokens at most. */
export const STARTER_NARRATIVE_MAX_CHARS = 16_000
/** The most lines a starter keeps. */
export const STARTER_MAX_LINES = 10

/** The same campaign whatever its spacing or case. */
export function campaignKey(campaign: string): string {
  return campaign.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** A session number Tomes files by: a whole number from 1. */
export function isSessionNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 9999
}

/** Lines fit to save: text only, trimmed, capped in count and size. */
export function cleanLedgerLines(lines: unknown): string[] {
  if (!Array.isArray(lines)) return []
  return lines
    .filter((l): l is string => typeof l === 'string')
    .map((l) => l.replace(/\s+/g, ' ').replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
    .map((l) => (l.length > SAVED_LINE_MAX_CHARS ? `${l.slice(0, SAVED_LINE_MAX_CHARS - 1)}…` : l))
    .slice(0, SAVED_LEDGER_MAX_LINES)
}

/**
 * The seed for session `sessionNumber`: session `sessionNumber - 1` of the same
 * campaign, its saved ledger if it has one, else its condensed chronicle,
 * else nothing. An older session is never used in place of a missing one,
 * so a gap (a session never chronicled in Tomes) starts empty.
 */
export function chooseLedgerSeed(args: {
  sessionNumber: number
  saved: readonly Pick<SavedLedger, 'sessionNumber' | 'lines'>[]
  /** Library chronicles of the same campaign, newest first; `condensed` as saved. */
  library: readonly { sessionNumber: number; condensed?: unknown }[]
}): LedgerSeed {
  const from = args.sessionNumber - 1
  if (!isSessionNumber(from)) return { kind: 'none' }
  const saved = args.saved.find((s) => s.sessionNumber === from && s.lines.length)
  if (saved) return { kind: 'saved', fromSession: from, lines: cleanLedgerLines(saved.lines) }
  for (const c of args.library.filter((x) => x.sessionNumber === from)) {
    const condensed = (c.condensed && typeof c.condensed === 'object' ? c.condensed : {}) as Record<string, unknown>
    const narrative = typeof condensed.narrative === 'string' ? condensed.narrative.trim() : ''
    // Older condensed versions had catch-up points; since then the quick recap has them.
    const recap = condensed.quickRecap as { bulletPoints?: unknown } | undefined
    const ownPoints = cleanLedgerLines(condensed.bulletPoints)
    const bulletPoints = ownPoints.length ? ownPoints : cleanLedgerLines(recap?.bulletPoints)
    if (narrative || bulletPoints.length) {
      return { kind: 'brief', fromSession: from, narrative: narrative.slice(0, STARTER_NARRATIVE_MAX_CHARS), bulletPoints }
    }
  }
  return { kind: 'none' }
}

/** The one AI call that turns a condensed chronicle into a starter ledger. */
export function starterLedgerPrompt(seed: Extract<LedgerSeed, { kind: 'brief' }>): string {
  return [
    `You are preparing a ledger for the chronicler of a tabletop role-playing campaign. Below is the condensed chronicle of the session before this one (session ${seed.fromSession}).`,
    `Write at most ${STARTER_MAX_LINES} short lines, one fact per line, each starting with "- ", that a chronicler would need to pick the story up: where the party is at the end, who is with them, what is unresolved, and who the people they will meet again are. Use only names and facts the text below states; invent nothing and add nothing else.`,
    '',
    '# CONDENSED CHRONICLE',
    seed.narrative || '(none)',
    '',
    '# CATCH-UP POINTS',
    ...(seed.bulletPoints.length ? seed.bulletPoints.map((b) => `- ${b}`) : ['(none)']),
  ].join('\n')
}

/** The starter's lines from the model's reply: its "- " lines, capped. */
export function parseStarterReply(reply: string): string[] {
  const lines = reply
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-*•]\s+\S/.test(l))
  return cleanLedgerLines(lines).slice(0, STARTER_MAX_LINES)
}

/** The lines a run's ledger starts with, from what it was seeded with. */
export function seedLines(fromSession: number, lines: readonly string[]): string[] {
  return cleanLedgerLines(lines).map((l) => `Last session (Session ${fromSession}): ${l}`)
}
