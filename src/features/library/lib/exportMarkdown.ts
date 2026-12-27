// What a saved session's Markdown is made from, and the partial export from the
// rate-limit dialog. The Markdown itself: shared/engine/pipeline/chronicleMarkdown.ts.

import { transcriptToRead } from '@shared/contracts/transcriptMarkers'
import { readyToShare } from '@shared/engine/pipeline/readyToShare'
import { buildMarkdown, type MarkdownArgs } from '@shared/engine/pipeline/chronicleMarkdown'
import type { SavedChronicle } from './chronicleLibrary'
import type { RefinementState } from '@/features/pipeline'

/** What a saved session's files are made from. */
export const written = ({ campaign, sessionNumber, chronicle, extras, condensed }: Pick<SavedChronicle, 'campaign' | 'sessionNumber' | 'chronicle' | 'extras' | 'condensed'>): MarkdownArgs => ({
  campaign,
  sessionNumber,
  chronicle,
  extras: extras ?? null,
  condensed: condensed ?? null,
})

/** Highest pipeline phase that has produced output in the current state.
 *  Used by the partial-export header so the reader knows where the run
 *  was stopped. */
export function lastCompletedPhase(state: RefinementState): 0 | 1 | 2 | 3 | 4 | 6 {
  if (state.condensed) return 6
  if (state.extras) return 4
  if (state.chronicle.trim()) return 3
  if (state.dmQuestions.length > 0) return 2
  if (state.groundedTranscript.trim()) return 1
  return 0
}

/**
 * Render the in-progress state as markdown. Includes whatever phases
 * completed plus the grounded transcript when no chronicle exists yet
 * (so even a phase-1-only stop produces something usable). `playerNames` keeps
 * the players' names in a finished chronicle's parts; a transcript has them.
 */
export function buildPartialMarkdown(state: RefinementState, playerNames: boolean): string {
  const last = lastCompletedPhase(state)
  const header = [
    `# ${state.campaign || 'Campaign'} — Session ${state.sessionNumber}`,
    '',
    `_(partial export — pipeline stopped after Phase ${last || '0 (nothing produced yet)'}.)_`,
    '',
  ]

  // Phase 3+ uses the same renderer as the full export so the layout
  // matches a completed chronicle.
  if (last >= 3) {
    return [
      header[0],
      header[2],
      '',
      buildMarkdown({
        campaign: state.campaign,
        sessionNumber: state.sessionNumber,
        ...readyToShare(state, { playerNames, transcript: state.groundedTranscript }),
      })
        // strip the duplicate title the full renderer adds back
        .split('\n')
        .slice(1)
        .join('\n'),
    ].join('\n')
  }

  // Phase 1 / 2 — emit the grounded transcript (and any DM questions
  // raised so far) so the user can at least eyeball the grounded text.
  const lines: string[] = [...header]
  if (state.groundedTranscript.trim()) {
    lines.push('## Grounded Transcript (Phase 1 output)')
    lines.push('')
    lines.push(transcriptToRead(state.groundedTranscript.trim()))
  } else {
    lines.push('## Raw Transcript')
    lines.push('')
    lines.push(transcriptToRead(state.rawTranscript.trim()) || '_(empty)_')
  }
  if (state.dmQuestions.length > 0) {
    lines.push('')
    lines.push('## DM Clarifications (Phase 2)')
    state.dmQuestions.forEach((q, i) => {
      lines.push(`${i + 1}. **${q.question}**`)
      if (q.moment) lines.push(`   ${q.moment}`)
      if (q.context) lines.push(`   _"${q.context}"_`)
      const answer = state.dmAnswers[q.id]
      if (answer) lines.push(`   → ${answer}`)
      else if (q.settled) lines.push(`   → ${q.settled.answer} (from the session: "${q.settled.line}")`)
    })
  }
  return lines.join('\n')
}

export function downloadMarkdownFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: 'text/markdown' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
