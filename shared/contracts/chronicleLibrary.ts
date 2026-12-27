// One saved session as the library lists it: no heavy content.

import type { Played } from './playedSession.js'

export type ChronicleSummary = {
  id: string
  createdAt: string
  campaign: string
  /** The campaign's lasting id, once it has one. */
  campaignId?: string
  sessionNumber: number
  provider?: string
  /** The chronicle's own title, when its first line is a heading. */
  title?: string
  wordCount: number
  hasExtras: boolean
  hasCondensed: boolean
  /** Whether the Phase 1 output survived with this record. It is what makes a
   *  later extras/condense reforge possible from the richer transcript source
   *  rather than re-extracting from the prose, so the list has to say whether
   *  it is there — a reforge that silently degrades is worse than one the UI
   *  refuses up front. */
  hasGroundedTranscript: boolean
  /** A record can exist with a transcript but no prose (an interrupted run).
   *  Distinguished from wordCount 0, which cannot tell empty from absent. */
  hasChronicle: boolean
  /** Asked for with `?find=`: the words around the first place it was found,
   *  when that was in the text. */
  found?: string
} & Played

/** How many words were spoken in a finished session, and how many its chronicle
 *  has: `GET /api/chronicle-library/lengths`, newest first. */
export type SessionLength = { spoken: number; chronicle: number }

/** A session as an Obsidian note: `GET /api/chronicle-library/:id/note`. */
export type SessionNoteFile = { name: string; text: string }
