// Laughs found in a session's per-person tracks (experimental, off by
// default). Saved as `laughter.json` in the session folder and served at
// GET /api/sessions/:id/laughter.
//
// Written by server/features/transcription/services/reactions/laughter.ts.
// Read by the hand-off to the chronicle, by the Sessions list, and by
// anything that counts laughs per person or per session.
//
// These are soft signals. The finder misses laughs under talk and on quiet or
// distant microphones, so a count compares sessions better than it compares
// people: it is not a fair ranking of who laughs most.

export type Laugh = {
  /** The participant's `discordUserId` in the session manifest. */
  userId: string
  /** On the session's own clock, like the cues in session.sbv. */
  startMs: number
  endMs: number
  /** 0 to 1. Everything from 0.1 is kept, so a reader can be stricter. */
  score: number
}

/** A moment the table laughed at. */
export type TableLaugh = {
  startMs: number
  endMs: number
  /** Who laughed, in the order they started. Two or more people, except on a
   *  recording with one track, where nobody can be told apart. */
  userIds: string[]
}

export type LaughterReport = {
  version: 1
  /** The manifest's `processing.transcribedAt` this was made for. */
  transcribedAt: string | null
  /** Everyone whose track was listened to. Someone in here with no laughs was
   *  heard not laughing; someone missing was not heard at all. */
  listened: string[]
  /** One track holds everyone: a laugh is the table's, not that person's. */
  oneTrack: boolean
  laughs: Laugh[]
  tableLaughs: TableLaugh[]
}

export type LaughterAnswer = {
  /** `off`: switched off, and nothing was found earlier. `looking`: being
   *  worked on now. `none`: not looked at yet. */
  state: 'off' | 'none' | 'looking' | 'ready'
  report: LaughterReport | null
}

/** A shared laugh needs surer laughs than the list does: two people's false
 *  alarms landing together would otherwise read as the table laughing. */
export const TABLE_LAUGH_MIN_SCORE = 0.15
/** Laughs this close together are one moment. */
export const TABLE_LAUGH_GAP_MS = 2_000

/** The moments the table laughed at, in time order. */
export function findTableLaughs(laughs: readonly Laugh[], oneTrack: boolean): TableLaugh[] {
  const moments: TableLaugh[] = []
  const sure = laughs.filter((l) => l.score >= TABLE_LAUGH_MIN_SCORE).sort((a, b) => a.startMs - b.startMs)
  for (const laugh of sure) {
    const last = moments[moments.length - 1]
    if (last && laugh.startMs - last.endMs <= TABLE_LAUGH_GAP_MS) {
      last.endMs = Math.max(last.endMs, laugh.endMs)
      if (!last.userIds.includes(laugh.userId)) last.userIds.push(laugh.userId)
    } else {
      moments.push({ startMs: laugh.startMs, endMs: laugh.endMs, userIds: [laugh.userId] })
    }
  }
  return oneTrack ? moments : moments.filter((m) => m.userIds.length > 1)
}
