// Things that happened in a session, as an AI found them for Campaign Wrapped,
// one file per saved chronicle in {dataDir}/session-facts/moments/. The AI only
// points at lines. Code checks that the words it gives are there, and counts.

/** What Tomes looks for by itself. Always all of them, whichever rows are
 *  switched on, so that switching one on later costs nothing. */
export const MOMENT_KINDS = ['scene', 'crime', 'romance', 'argument', 'adopted', 'promise', 'last_words', 'misname', 'odd_line', 'down'] as const
export type MomentKind = (typeof MOMENT_KINDS)[number]
/** Only ever about a hero, so not looked for while no voice is known to be one's. */
export const ABOUT_HEROES: readonly MomentKind[] = ['crime', 'romance', 'down']
/** Those with a row of their own. A hero going down has one already. */
export type HappenedRow = Exclude<MomentKind, 'down'>

/** How bad a crime was, the least first. It goes by who came to harm. */
export const CRIME_GRADES = ['petty', 'serious', 'hanging', 'war'] as const
export type CrimeGrade = (typeof CRIME_GRADES)[number]

export type FoundMoment = {
  /** One of MOMENT_KINDS, or the id of a counter of the user's. */
  what: string
  /** Turns of the transcript that was read, counted from 0: the one that
   *  proves it, and the exchange around it. */
  at: number
  from: number
  to: number
  /** Heroes only. Empty for anybody else. */
  who: string[]
  /** How it ended: worked, failed, draw, a hero's name, for a hero going
   *  down fight or outside, and for a crime its grade. Null when the table didn't make it clear. */
  result: string | null
}

/** In how much of a session something was looked for: an AI may decline a part
 *  of it, or all. */
export type LookedIn = 'all' | 'some' | 'none'

export type FoundMoments = {
  version: 1
  savedAt: string
  /** The words that were read (textId in shared/wrapped/words.ts, of the transcript as it is saved). A session
   *  whose words are others by now has to be read again. */
  words: string
  /** By kind, and by counter of the user's. One that isn't here was not looked
   *  for, and like 'none' it is not known. */
  looked: Record<string, LookedIn>
  moments: FoundMoment[]
  /** Phrases that sounded like a running joke. */
  phrases: string[]
  /** Dollars charged to an API key for reading it: 0 for a plan. */
  usd?: number
}

/** Why no AI has read a session: the user left it out, or has none read; the
 *  AI would cost more than the yes was for; Tomes knows no hero in it; it has
 *  no transcript; the AI declined; or it was stopped, or failed. */
export type WhyUnread = 'left-out' | 'free' | 'asks' | 'no-heroes' | 'no-words' | 'declined' | 'stopped' | 'failed'

/** Where one session stands, for the page its chronicle is on. */
export type SessionReading =
  | { state: 'waiting' }
  | { state: 'reading' }
  /** By kind, or the name of a counter of the user's. `whole`: none of it was declined. */
  | { state: 'read'; found: { what: string; count: number }[]; whole: boolean; usd?: number }
  /** Null: nobody has begun, or Tomes was restarted since. `usd`: what an attempt cost.
   *  `campaign`: the one it is in, where the user can say who the heroes are.
   *  `letters`: how much would be read. `again`: it was read, and its words have changed since. */
  | { state: 'unread'; campaign: string; letters: number; again: boolean; why: WhyUnread | null; message: string | null; usd?: number }

/** The reading under way, or the last one since Tomes started. It goes on with
 *  the page closed, and each session is saved as soon as it is read. */
export type ReadingState = {
  campaign: string
  /** waiting: a chronicle is being written, and goes first. */
  state: 'waiting' | 'starting' | 'reading' | 'done' | 'stopped' | 'failed'
  sessions: { done: number; total: number }
  /** Of the session it is in. */
  parts: { done: number; total: number } | null
  /** Why it failed. */
  message: string | null
  spentUsd: number
  /** The chosen model is no longer offered, so another one read. */
  replaced?: { from: string; to: string }
}
