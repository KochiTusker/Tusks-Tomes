// Helpers the Chronicle tab's run flow shares: run-state checks, sizes and the
// warnings a new session raises.
import { toast } from 'sonner'
import { CODEX_DEFAULT } from '@shared/models/codex'
import type { RunSession } from '@/features/routing'
import type { Played } from '@shared/contracts/playedSession'
import type { PhaseId, PipelineStatus, RefinementState } from '@shared/engine/pipeline/types'

// phase6_condense is intentionally absent — RefinementTool catches it in its
// earlier `done || phase6_condense` render branch, so it never reaches this check.
const PIPELINE_RUNNING_PHASES = new Set<PipelineStatus>([
  'phase1_ground', 'phase2_audit', 'phase3_chronicle', 'phase4_extras', 'phase5_polish',
])

export function isRunningPhaseId(s: PipelineStatus): s is PhaseId {
  return PIPELINE_RUNNING_PHASES.has(s)
}

/** What a run that died with the page says for itself. Kept as a constant
 *  so the resume surfaces and the tests agree on the wording. */
export const INTERRUPTED_RUN_MESSAGE =
  'The run was interrupted — resume from the last checkpoint, or start again.'

export function fmtKbSize(chars: number): string {
  if (chars < 1024) return `${chars} chars`
  if (chars < 1024 * 1024) return `${(chars / 1024).toFixed(1)} KB`
  return `${(chars / (1024 * 1024)).toFixed(2)} MB`
}

/** Below this, a transcript is almost certainly a mistake — a stray
 *  keystroke or a failed paste. Real sessions run to tens of thousands of
 *  characters. Used only to warn; the run is never blocked. */
export const SHORT_TRANSCRIPT_CHARS = 500

/** Surface session-level warnings (modelAvailabilityWarning,
 *  modelSubstitutions, etc.) as toasts so the user knows the run is
 *  proceeding under a non-default config — vs. the silent-failure path
 *  where buildSession would just leave fields undefined and the user
 *  would discover the consequence mid-phase. */
export function reportSessionWarnings(session: RunSession | null): void {
  if (!session) return
  if (session.modelAvailabilityWarning) {
    const w = session.modelAvailabilityWarning
    toast.warning(
      `Gemini model availability couldn't load — auto-escalation to Paid for ` +
        `paid-only models is OFF for this run (${w.consequence}). ` +
        `If a phase uses a Gemini Pro model on a Free key, expect a verbose ` +
        `mid-phase error. Probe both Gemini slots in Settings → AI and models to fix.`,
    )
    console.warn(
      `[run-start] modelAvailabilityWarning: ${w.error} (consequence: ${w.consequence})`,
    )
  }
  // Model substitutions — buildSession swapped one or more phases'
  // configured model for something the Free probe says is accessible.
  // The user MUST be told: their UI showed gemini-2.5-flash but the
  // pipeline will actually call e.g. gemini-flash-lite-latest. We toast
  // each substitution individually so the user sees the exact swap and
  // its reason. Dubious swaps (lite / experimental / -latest variants)
  // get an extra-loud warning since they're rarely what the user meant.
  if (session.modelSubstitutions && session.modelSubstitutions.length > 0) {
    // One line for each retired Codex model, however many steps used it.
    const gone = session.modelSubstitutions.filter((sub) => sub.to === CODEX_DEFAULT)
    for (const reason of new Set(gone.map((sub) => sub.reason))) toast.info(reason, { duration: 12_000 })
    for (const sub of session.modelSubstitutions) {
      if (gone.includes(sub)) continue
      const dubious = sub.dubious === true
      const message =
        `${sub.phase} model swapped: ${sub.from} → ${sub.to}. Reason: ${sub.reason}.` +
        (dubious
          ? ` ⚠ ${sub.to} is a lite/experimental/latest variant — likely NOT what you picked. ` +
            `Open Plan & routing to pin a specific model, OR probe again.`
          : ' Open Plan & routing to override.')
      if (dubious) toast.warning(message, { duration: 12_000 })
      else toast.info(message, { duration: 8_000 })
      console.warn(`[run-start] modelSubstitution:`, sub)
    }
  }
}

/** The campaign and session number a run goes by: its own, or the ones in the
 *  page's boxes while it has none. One the server wrote without a campaign
 *  still has the number it was begun with: the boxes may have moved on. */
export function runIdentity(
  state: Pick<RefinementState, 'campaign' | 'sessionNumber' | 'ownIdentity' | 'serverRunId'>,
  page: { campaign: string; sessionNumber: number },
): { campaign: string; sessionNumber: number } {
  return {
    campaign: state.ownIdentity ? state.campaign : page.campaign,
    sessionNumber: state.ownIdentity || state.serverRunId ? state.sessionNumber : page.sessionNumber,
  }
}

/** Whether a finished chronicle can leave the page: it is in the library, with
 *  nothing left to repair. */
export const canLeavePage = ({ status, savedChronicleId, refusals }: RefinementState): boolean =>
  status === 'done' && !!savedChronicleId && !refusals?.some((r) => !r.repaired)

/** The page's state with a transcript sent over from another page. Beside a
 *  chronicle that is begun or finished it waits: that chronicle's own transcript
 *  is what it is written, begun again and repaired from. One still being written
 *  is there to be read first, so the transcript then waits to be asked for. */
export function takeTranscript(state: RefinementState, text: string, played?: Played): RefinementState {
  const finished = !!state.savedChronicleId || state.status === 'done' || state.status === 'phase6_condense'
  const arriving =
    finished || state.status !== 'idle'
      ? { waitingTranscript: text, waitingPlayed: played, waitingSkipWrapped: undefined, waitingUntilAsked: finished ? undefined : (true as const) }
      : { rawTranscript: text, played, skipWrapped: state.rawTranscript.trim() ? undefined : state.skipWrapped }
  return { ...state, ...arriving, updatedAt: new Date().toISOString() }
}

/** What waits beside a chronicle, for a state that takes that chronicle's place. */
export const stillWaiting = ({ waitingTranscript, waitingPlayed, waitingSkipWrapped, waitingUntilAsked }: RefinementState) => ({
  waitingTranscript,
  waitingPlayed,
  waitingSkipWrapped,
  waitingUntilAsked,
})

/** The same for a chronicle that arrives by itself, such as a finished reforge.
 *  A transcript that is on the page and not begun waits too: it may have no
 *  other copy. */
export const waitsBeside = (state: RefinementState, arriving: Pick<RefinementState, 'rawTranscript'>) => {
  const { status, savedChronicleId, rawTranscript, played, skipWrapped, waitingTranscript } = state
  const notBegun = (status === 'idle' || status === 'error') && !savedChronicleId && !!rawTranscript.trim()
  return notBegun && !waitingTranscript && rawTranscript !== arriving.rawTranscript
    ? { waitingTranscript: rawTranscript, waitingPlayed: played, waitingSkipWrapped: skipWrapped, waitingUntilAsked: true as const }
    : stillWaiting(state)
}

/** What waits, now that its turn has come. */
export const waitingOpened = ({ waitingTranscript, waitingPlayed, waitingSkipWrapped }: RefinementState) => ({
  rawTranscript: waitingTranscript ?? '',
  played: waitingPlayed,
  skipWrapped: waitingSkipWrapped,
})

/** A paused run's state as it is picked up again. One saved with no campaign
 *  name has none of its own, so it can still be given one on the page. */
export function resumedState(saved: RefinementState): RefinementState {
  return {
    ...saved,
    ownIdentity: saved.campaign.trim() !== '',
  }
}
