export type { SbvCue } from '../../contracts/captions.js'
import type { SbvCue } from '../../contracts/captions.js'
export type { RefusalRecord } from './refusalDetection.js'
import type { FallbackRecord, RefusalRecord } from './refusalDetection.js'
import type { SessionLedgerState } from '../../contracts/sessionLedger.js'
import type { LineHow } from '../../contracts/lineHow.js'
import type { Played } from '../../contracts/playedSession.js'

export type SbvRepairStatus = 'idle' | 'running' | 'done' | 'error'

export type SbvRepairState = {
  fileName: string
  originalCues: SbvCue[]
  cues: SbvCue[]
  status: SbvRepairStatus
  currentChunkIndex: number
  totalChunks: number
  countdownMs: number
  totalChanged: number
  /** Cues the AI gave nothing for. */
  skipped?: number
  lastError?: string
  updatedAt: string
}

export const initialSbvRepairState: SbvRepairState = {
  fileName: '',
  originalCues: [],
  cues: [],
  status: 'idle',
  currentChunkIndex: 0,
  totalChunks: 0,
  countdownMs: 0,
  totalChanged: 0,
  updatedAt: new Date(0).toISOString(),
}

export type DMQuestion = {
  id: string
  question: string
  context?: string
  /** Where in the story it is, and what the chronicle would get wrong without
   *  the answer ("Check questions against the whole session"). */
  moment?: string
  why?: string
  /** The session answered it, so the DM is told and not asked: the answer, and
   *  the line that says so. What the DM types over it counts instead. */
  settled?: { answer: string; line: string }
}

/** The questions the DM is asked, without those the session answered. */
export const toAsk = (questions: readonly DMQuestion[]): DMQuestion[] => questions.filter((q) => !q.settled)

export type DMAnswers = Record<string, string>

export type QuoteKind = 'funny' | 'stupid' | 'dark'

/** One turn of a multi-speaker exchange. */
export type QuoteTurn = {
  speaker: string
  line: string
  how?: LineHow
  /** Some of what was said between the turn before and this one is left out. */
  gap?: true
  /** The transcript's words, where the user put them right. */
  said?: string
}

/** What the user decided about a quote. See `shared/engine/pipeline/quoteChoices.ts`. */
export type QuoteChoice = 'favourite' | 'like' | 'out'

export type Quote = {
  speaker: string
  line: string
  /** Curated category. Defaults to 'funny' for legacy entries. */
  kind?: QuoteKind
  /** For a single line. An exchange has it on its turns. */
  how?: LineHow
  /** Set when the moment only lands as a back-and-forth: the ordered turns
   *  between two or more speakers. `speaker` then holds the participant list
   *  and `line` a flattened rendering, so consumers that only understand the
   *  flat shape still show readable text. See `shared/engine/pipeline/quotes.ts`. */
  exchange?: QuoteTurn[]
  /** One short sentence of setting for a reader who was not there: what was
   *  going on, who was being spoken to, what was at stake. Asked for on every
   *  quote; older ones have it only where the quote needed it. */
  context?: string
  /** The running joke of the evening it belongs to, by the name the last sort
   *  gave it. */
  joke?: string
  /** Outside the main set: folded under "More from this session". */
  more?: true
  /** Its place in the main set, from 1, the best first. It says what gives way
   *  when there is no room, not the order quotes are shown in. */
  rank?: number
  /** The first and last turn of the exchange that carry the joke, from 1. The
   *  exchange itself is kept whole. See `shared/engine/pipeline/mainQuotes.ts`. */
  short?: [number, number]
  choice?: QuoteChoice
  /** As it was found, where the user has changed its lines. */
  was?: Quote
  /** The two the user joined into this one, to be split again. */
  pieces?: [Quote, Quote]
  /** For a single line, as on a turn. */
  said?: string
}

export type ExtrasOutput = {
  jests: string[]
  gore: string[]
  quotes: Quote[]
  /** The lines spoken behind a jest or gore entry, under that entry's own
   *  text. Beside the lists rather than in them, so they stay plain text for
   *  sessions saved before this and for older versions opening newer ones.
   *  See `shared/engine/pipeline/momentLines.ts`. */
  exchanges?: Record<string, QuoteTurn[]>
  /** What the user took out of the lists, to be put back. See
   *  `shared/engine/pipeline/removedEntries.ts`. */
  removed?: RemovedEntry[]
  /** The user has gone through the quotes: each one's `choice` says what is
   *  kept, and one without any was found since. */
  chosen?: true
  /** Parts of the source the AI wouldn't read or answer for, so the lists
   *  hold nothing from them. Absent when every part was done. */
  declined?: DeclinedPart[]
  /** Last looks that the AI wouldn't or couldn't do, each with the lists it
   *  was for. Absent when both were done. */
  unchecked?: UncheckedLists
}

export type RemovedEntry = {
  /** ISO time. */
  when: string
  /** Its place in its list, counting the removed ones too. */
  at: number
  /** The lines behind a jest or gore entry. */
  lines?: QuoteTurn[]
} & ({ list: 'quotes'; entry: Quote } | { list: 'jests' | 'gore'; entry: string })

/** The calls Phase 4 makes once its lists are filled: `sort` drops repeats and
 *  weak entries, `laughs` looks again at where the table laughed. */
export type ExtrasCheck = 'sort' | 'laughs'
export type UncheckedLists = Partial<Record<ExtrasCheck, ExtrasCategory[]>>

export type DeclinedPart = {
  /** 1-based, out of `of`. */
  part: number
  of: number
  /** The first words of that part, so the user knows which bit it was. */
  opening: string
  /** The lists with nothing from it, after a Reforge redid only some of
   *  them. Absent = all three. */
  lists?: ExtrasCategory[]
}

/** One of the lists Phase 4 extracts. A run may ask for only some of them
 *  (a Reforge that redoes the quotes and keeps the jests and gore); a run that
 *  names none asks for all three. */
export type ExtrasCategory = 'quotes' | 'jests' | 'gore'

/** Every extras category, in the order the UI lists them. */
export const EXTRAS_CATEGORIES: readonly ExtrasCategory[] = ['quotes', 'jests', 'gore']

export type CondenseOutput = {
  /** The key parts of the chronicle, retold to the length on the slider. */
  narrative: string
  /** Empty: a condensed version is prose. Older saved chronicles have some. */
  bulletPoints: string[]
  /** The quick recap, when asked for: one paragraph and a few bullets. With
   *  only this asked for, the two fields above are empty. */
  quickRecap?: { narrative: string; bulletPoints: string[] }
}

/** Whether Condense has written the condensed version, not only a quick
 *  recap. A record read back from disk may lack either field. */
export function hasCondensedVersion(condensed: Partial<CondenseOutput> | null | undefined): condensed is CondenseOutput {
  return !!condensed?.narrative?.trim() || !!condensed?.bulletPoints?.length
}

export type PhaseId =
  | 'phase1_ground'
  | 'phase2_audit'
  | 'phase3_chronicle'
  | 'phase4_extras'
  | 'phase5_polish'
  | 'phase6_condense'

export type PipelineStatus =
  | 'idle'
  | PhaseId
  | 'awaiting_dm'
  | 'awaiting_outputs' // the user has answered (or skipped) the DM questions
                       // and is now picking which of Chronicle / Extras /
                       // Condensed to generate. Sits between awaiting_dm
                       // and the actual phase_start.
  | 'done'
  | 'error'

/** Which of the post-Phase-2 outputs the user wants this run to produce.
 *  Selected via OutputPicker between awaiting_dm and the actual run. Each
 *  field is independent — `condensed` and `quickRecap` require `chronicle`
 *  (both are made from it), enforced in the picker UI. */
export type OutputSelection = {
  chronicle: boolean
  /** Phase 4 — quotes, jests, gore. Independent of chronicle. */
  extras: boolean
  /** Phase 6 — condensed narrative + bullets. Requires chronicle. */
  condensed: boolean
  /** v1.1.0 Condense Slider — desired condensed length as a percentage of
   *  the chronicle's word count (0-100, step 5). The actual target word
   *  count is computed at Phase 6 start time as
   *  `Math.round(chronicleWordCount * percentage / 100)`, so the user's
   *  preference holds even though the chronicle isn't known until Phase 3
   *  completes. Only consulted when `condensed === true`. */
  condensePercentage: number
  /** Phase 6 — the quick recap: a paragraph and a few bullets, always about
   *  the same length. Requires chronicle. Absent means not asked for. */
  quickRecap?: boolean
  /** Campaign Wrapped leaves this one session unread. Never kept for the next. */
  skipWrapped?: true
}

/** Default for a fresh run. Matches today's surfaced behaviour (chronicle +
 *  extras always; condense opt-in via button). Persisted to localStorage
 *  under LS_OUTPUT_SELECTION; a returning user gets their last selection.
 *  Default condensePercentage is 20 — produces a ~2,800-word condense on
 *  a typical 14,000-word 3-hour session, close to the legacy 2,000-word
 *  ceiling at typical session sizes.
 */
export const DEFAULT_OUTPUT_SELECTION: OutputSelection = {
  chronicle: true,
  extras: true,
  condensed: false,
  condensePercentage: 20,
}

export type RefinementState = {
  campaign: string
  sessionNumber: number
  rawTranscript: string
  groundedTranscript: string
  dmQuestions: DMQuestion[]
  dmAnswers: DMAnswers
  /** The user's own rough notes on moments they found funny, given beside
   *  the output picker. Steers Phase 4; absent on runs saved before it. */
  funnyMoments?: string
  chronicle: string
  extras: ExtrasOutput | null
  /** Phase 6 output. Optional — only produced if the user runs the
   * Condense pass. null until then. */
  condensed: CondenseOutput | null
  status: PipelineStatus
  currentPhase: PhaseId | null
  currentChunkIndex: number
  totalChunks: number
  partialOutput: string
  lastError?: string
  countdownMs: number
  updatedAt: string
  /** What this run's user opted to generate. Persisted on the state so the
   *  checkpoint captures it for resume. Defaults match
   *  DEFAULT_OUTPUT_SELECTION. */
  outputSelection: OutputSelection
  /** Id of this run's record in the Saved Chronicles library (server disk
   *  store). Set once the finished run is auto-saved; used to UPDATE (not
   *  duplicate) the record when extras/condensed are generated afterwards.
   *  Cleared by reset() so the next run gets its own library entry — the
   *  previous one stays on disk (auto-keep-both). */
  savedChronicleId?: string
  /** Refusals that were NOT repaired in-run (failsafe off, no
   *  Gemini key, or Gemini also failed). Each carries enough context to
   *  re-process just that chunk later via the Review & Repair panel. Survives
   *  reloads (persisted) and rides along in the Saved Chronicle. Absent on
   *  older state / clean runs. */
  refusals?: RefusalRecord[]
  /** The parts Claude Code refused and another AI wrote instead, for the user
   *  to read over. Absent when there were none. */
  fallbacks?: FallbackRecord[]
  /** About how many lines the corrected transcript seems to be missing. Absent
   *  when there were none. */
  missingLines?: number
  /** "Keep a session ledger" (G5) was on for this run's audit: the
   *  listener's questions it raised. Its presence turns the ledger and
   *  scene-break cuts on for the chronicle, including after a resume. Absent
   *  when it was off. */
  sessionLedger?: SessionLedgerState
  /** The run goes by `campaign` and `sessionNumber` above, whatever the page's
   *  boxes say: the ones on the page when it began, or saved with a paused run
   *  or a reforge. Unset while a run that began with no campaign name is still
   *  going; it takes what the page says once its chronicle is on screen. See
   *  `runIdentity` in `refinementRun.ts`. */
  ownIdentity?: boolean
  /** A transcript sent over while this chronicle was being written, or was
   *  finished and still on the page. It opens when the chronicle leaves, and is never read as this run's own. */
  waitingTranscript?: string
  /** When the session in `waitingTranscript` was played. */
  waitingPlayed?: Played
  /** Whether that session is left out of Campaign Wrapped. */
  waitingSkipWrapped?: true
  /** It was there before the chronicle was, so it doesn't open by itself:
   *  the chronicle that took its place is to be read first. */
  waitingUntilAsked?: true
  /** The run on the server these outputs came from, on a page that took them
   *  up: they are not fetched again over later changes. */
  serverRunId?: string
  /** When the session in `rawTranscript` was played, handed over with its
   *  recording's transcript. Absent for any other text. */
  played?: Played
  /** The user left the session in `rawTranscript` out of what Campaign Wrapped
   *  has read. */
  skipWrapped?: true
  /** When it was played, as it was when this run began: what its chronicle is saved
   *  with, whatever transcript has been loaded since. */
  runPlayed?: Played
  /** The file in the Output folder this run's chronicle was last saved to, the
   *  only one a later save may write over. */
  savedFile?: string
  /** The server's mark for what that save wrote, sent back with the next one.
   *  It tells an edit the user made in the file from Tomes' own text. */
  savedFileMark?: string
  /** A reforge's own file name ending, so it never lands on the original's. */
  savedFileVariant?: string
}

export const initialRefinementState: RefinementState = {
  campaign: '',
  sessionNumber: 1,
  rawTranscript: '',
  groundedTranscript: '',
  dmQuestions: [],
  dmAnswers: {},
  chronicle: '',
  extras: null,
  condensed: null,
  status: 'idle',
  currentPhase: null,
  currentChunkIndex: 0,
  totalChunks: 0,
  partialOutput: '',
  countdownMs: 0,
  updatedAt: new Date(0).toISOString(),
  outputSelection: DEFAULT_OUTPUT_SELECTION,
  refusals: [],
}
