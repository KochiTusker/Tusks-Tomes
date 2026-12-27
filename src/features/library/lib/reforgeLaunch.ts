// Handing a saved session to the Reforge panel, and what it can do there.

/** The job a session is sent to when it is to be written again. */
export const REWRITE_JOB = 'rewrite'

/** The panel loads the full record itself: the list only carries summaries,
 *  and the transcript is far too large to keep in every row. */
export function launchReforge(id: string): void {
  window.dispatchEvent(new CustomEvent('sbts:reforge-chronicle', { detail: { id } }))
  document.querySelector('[data-reforge-panel]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** What a reforge of this record can and cannot do, in one line.
 *
 *  The grounded transcript is the load-bearing artefact: with it, extras can be
 *  re-extracted from what was actually said and the chronicle can be rewritten
 *  from scratch. Without it, a reforge is limited to re-reading its own prose,
 *  which is lossier — so the row says which of the two it is BEFORE the run,
 *  rather than letting the user discover it in the output. */
export function reforgeHint(it: {
  hasGroundedTranscript: boolean
  hasChronicle: boolean
}): string {
  if (it.hasGroundedTranscript && it.hasChronicle) {
    return 'Re-run any phase: extras and condense from the chronicle, or rewrite the chronicle from the grounded transcript.'
  }
  if (it.hasGroundedTranscript) {
    return 'No chronicle saved — a reforge will rewrite it from the grounded transcript first, then extras and condense are available.'
  }
  return 'No grounded transcript saved — extras can only be re-extracted from the chronicle prose (lossier), and the chronicle cannot be rewritten.'
}
