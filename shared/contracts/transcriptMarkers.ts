// Inline markers the transcript can carry from import to the extras step.
//
// `[loud]` ends a line a player said well above their own normal level in
// that session (measured from their audio track on the server; see
// server/features/transcription/services/reactions/loudness.ts). It is a
// hint for Phase 4, which turns it into a "the table reacted here" pointer.
// Phase 1 is told to keep it, the audit's fixes cannot touch it, and it is
// stripped from anything quoted, so it never reaches the reader.

export const LOUD_MARKER = '[loud]'

/** Remove every marker from a piece of text, tidying the space it leaves. */
export function stripTranscriptMarkers(text: string): string {
  return text.split(LOUD_MARKER).join(' ').replace(/[ \t]{2,}/g, ' ').trim()
}
