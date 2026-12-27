import type { ChronicleSummary } from '@shared/contracts/chronicleLibrary'

export const sessionName = (s: { campaign: string; sessionNumber: number }): string =>
  s.campaign?.trim() ? `${s.campaign.trim()}, session ${s.sessionNumber}` : `Session ${s.sessionNumber}`

/** A record holding neither the prose nor the Phase 1 output can be neither
 *  read nor reforged, so it is not listed. */
export const canBeRead = (s: ChronicleSummary): boolean => s.hasChronicle || s.hasGroundedTranscript

/** A page of the Library: a session, one of its jobs, or the list (null). */
export type LibraryPlace = { chronicleId: string | null; job?: string }

/** A page to open, a session at one of its tabs. A new object asks again. */
export type OpenAt = (LibraryPlace & { tab?: string }) | null
