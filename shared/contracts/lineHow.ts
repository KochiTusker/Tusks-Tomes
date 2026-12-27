/** How a line was said when it is not a character speaking: a player telling
 *  what their character does or the DM describing ('narrated'), or people
 *  talking as themselves ('table'). Absent = speech, and in every session
 *  saved before this was asked. */
export type LineHow = 'narrated' | 'table'

/** The field as a model or a saved session gives it. Anything unknown reads
 *  as speech, as it always did. */
export function readHow(raw: unknown): { how?: LineHow } {
  const how = typeof raw === 'string' ? raw.trim().toLowerCase() : raw
  return how === 'narrated' || how === 'table' ? { how } : {}
}

/** What follows the speaker's name. */
export const howNote = (how: LineHow | undefined): string =>
  how === 'narrated' ? ' (narrating)' : how === 'table' ? ' (table talk)' : ''
