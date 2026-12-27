// Inline markers the transcript can carry from import to the extras step.
//
// `[loud]` ends a line a player said well above their own normal level in
// that session (measured from their audio track on the server; see
// server/features/transcription/services/reactions/loudness.ts). It is a
// hint for Phase 4, which turns it into a "the table reacted here" pointer.
//
// `[table laughed]` ends the last line said before several people laughed
// together (reactions/laughter.ts, off by default). Phase 4 picks as if it
// were not there, then takes a second look at those moments.
//
// Phase 1 is told to keep both, the audit's fixes cannot touch them, and the
// saved transcript holds them so that Extras can be written again. Anything
// quoted goes through `stripTranscriptMarkers`, and a transcript that is shown,
// searched or exported through `transcriptToRead`.

export const LOUD_MARKER = '[loud]'
export const TABLE_LAUGHED_MARKER = '[table laughed]'

/** Remove every marker from a piece of text, tidying the space it leaves. */
export function stripTranscriptMarkers(text: string): string {
  return text
    .split(LOUD_MARKER)
    .join(' ')
    .split(TABLE_LAUGHED_MARKER)
    .join(' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/** The transcript as it reads without the laugh finder. */
export function stripTableLaughed(transcript: string): string {
  return transcript.replace(/[ \t]*\[table laughed\]/gi, '')
}

/** A whole transcript as a person reads it, line for line. */
export function transcriptToRead(transcript: string): string {
  return stripTableLaughed(transcript).replace(/[ \t]*\[loud\]/gi, '')
}
