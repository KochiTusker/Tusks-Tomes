// Campaign Wrapped: what one campaign's sessions add up to, as it crosses the
// wire at /api/campaign-wrapped, and the two small files behind it. The
// working out is in shared/wrapped/. Totals are never stored: they are worked
// out from the saved sessions each time, so correcting, moving or deleting a
// session can't leave one wrong.
//
// A tally may end up in front of the whole table. No number in it gives away a
// monster's name, hit points or armour, or the DM's dice, and it names heroes,
// not players. A line or an entry from the Extras is shown as it was written,
// but for the names of people.

import type { LineHow } from './lineHow.js'

/** Where to look. */
export type TallySources = 'both' | 'transcripts' | 'dice'

/** Something said that the user wants counted, in any of its wordings. */
export type WordCounter = {
  id: string
  name: string
  wordings: string[]
  /** Only when this hero says it; null for anyone. */
  hero: string | null
  /** An AI looks for it happening, by its name, and no words are counted. */
  happens?: boolean
}

/** The rows Tomes knows by itself. */
export const BUILT_IN_ROWS = ['attendance', 'hours', 'gaps', 'talk', 'quotes', 'highlights', 'laughs', 'damage', 'naturals', 'downs'] as const
export type BuiltInRow = (typeof BUILT_IN_ROWS)[number]

/** What one campaign tracks: a file per campaign. */
export type TallyList = {
  version: 1
  sources: TallySources
  /** Ids of rows and counters that are switched off. */
  off: string[]
  counters: WordCounter[]
  /** Voices from the transcripts that are not in the Speakers list, with the
   *  hero the user said they are. */
  heroes: Record<string, string>
  /** Names of those the user took back: what an AI found of them is not a
   *  hero's either. */
  notHeroes?: string[]
  /** Earlier ids of the campaign whose list is in this one. */
  joined?: string[]
  /** Phrases Tomes suggested that the user doesn't want to see again. */
  notJokes?: string[]
  /** Topics no card of a Wrapped may touch on. */
  never?: string[]
}

/** On the list from the start, and otherwise a counter like any other. */
const SWEARING: WordCounter = {
  id: 'swearing',
  name: 'Swearing',
  wordings: [
    'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'motherfucker', 'shit', 'shits', 'shitty', 'bullshit',
    'bastard', 'bastards', 'bitch', 'arse', 'arsehole', 'ass', 'asshole', 'bollocks', 'crap', 'damn', 'goddamn', 'piss', 'pissed', 'wanker', 'twat',
  ],
  hero: null,
}

/** The list of a campaign nobody has changed. */
export const FIRST_LIST: TallyList = { version: 1, sources: 'both', off: [], counters: [SWEARING], heroes: {} }

/** One change to it, so that two tabs can't undo each other's. */
export type ListChange =
  | { kind: 'sources'; sources: TallySources }
  | { kind: 'track'; id: string; on: boolean }
  /** A new one. */
  | { kind: 'counter'; counter: WordCounter }
  | { kind: 'wording'; id: string; wording: string; on: boolean }
  | { kind: 'saidBy'; id: string; hero: string | null }
  | { kind: 'happens'; id: string; on: boolean }
  | { kind: 'notJoke'; phrase: string }
  | { kind: 'never'; topics: string[] }
  | { kind: 'remove'; id: string }
  /** Voices, with the hero each one is; null for one that is no hero after all. */
  | { kind: 'heroes'; heroes: Record<string, string | null> }

export type DownPlace = 'fight' | 'outside' | 'unclear'

/** What the user corrected about one session: a file per saved chronicle, the
 *  same in every copy of a session. */
export type SessionFacts = {
  version: 1
  savedAt: string
  /** Moments that don't count, by id. */
  removed: string[]
  /** Hero to whether they were there. */
  attendance: Record<string, boolean>
  /** Moment id to where the hero went down, or that they didn't. */
  downs: Record<string, DownPlace | 'no'>
  /** The user wanted no AI to read this one by itself. */
  leftOut?: true
}

/** One change to them. A null takes the user's answer back. */
export type FactsChange =
  | { kind: 'moment'; id: string; counts: boolean }
  | { kind: 'attendance'; hero: string; there: boolean | null }
  | { kind: 'down'; id: string; place: DownPlace | 'no' | null }

/** Which sessions to add up. */
export type TallyRange =
  | { kind: 'all' }
  | { kind: 'last'; count: number }
  | { kind: 'numbers'; from: number; to: number }
  | { kind: 'dates'; from: string; to: string }

export type TallySession = {
  /** The newest of its saved chronicles. */
  id: string
  sessionNumber: number
  playedOn?: string
  minutes: number | null
  /** Those are of the recording: breaks between its parts are not in them. */
  recorded: boolean
  /** The words before names were corrected, the corrected ones, or none. */
  words: 'original' | 'corrected' | 'none'
  dice: boolean
}

/** Who said a line: a hero, the GM, a voice that is not on the Speakers list,
 *  or nobody the transcript names. */
export type Voice = { kind: 'hero' | 'gm' | 'unlisted' | 'unknown'; name: string }

/** A stretch of a transcript. `counted` marks the line it is here for. */
export type MomentLine = { voice: Voice; text: string; counted: boolean; how?: LineHow }

export type Moment = {
  id: string
  session: string
  voice: Voice
  lines: MomentLine[]
  /** Of something that happened: the heroes it is about, and how it ended
   *  where that was clear (FoundMoment in foundMoments.ts). */
  who?: string[]
  result?: string
}

export type DownMoment = Moment & {
  from: 'dice' | 'words'
  place: DownPlace
  /** Not counted until the user says so. */
  check: boolean
  /** Settled by the user. */
  byHand: boolean
}

/** A quote from a session's Extras, and the heroes who speak in it. */
/** `kind`: what the Extras called it, where they did. */
export type Quoted = { session: string; heroes: string[]; lines: MomentLine[]; kind?: string }

/** A jest or a gory moment from a session's Extras, with the lines behind it
 *  where they were kept. */
export type Highlight = { session: string; kind: 'jest' | 'gore'; text: string; lines: MomentLine[] }

/** Moments added up. */
export type MomentsTally = {
  total: number
  /** Most first. */
  byVoice: { voice: Voice; count: number }[]
  /** Newest first, and no more than MAX_MOMENTS of them. */
  moments: Moment[]
}

/** Something an AI looked for: a kind of its own or a counter of the user's.
 *  A moment counts once for every hero in it. */
export type HappenedTally = MomentsTally & {
  id: string
  /** Sessions it was looked for in. About the others nothing is known. */
  known: number
  results: { result: string; count: number }[]
}

/** How far an AI has read these sessions. */
export type ReadingTally = {
  /** Sessions it read, whole or in part. */
  read: number
  /** Those it can still read, with how much there is to read. `again`: its
   *  words changed since, so what was found in it no longer counts.
   *  `leftOut`: the user wanted that. */
  toRead: { session: string; letters: number; again: boolean; leftOut: boolean }[]
  /** Sessions it declined, all of them or in part. */
  declined: { session: string; letters: number; whole: boolean }[]
  /** No voice is known to be a hero's, so what needs a hero can't be found. */
  noHeroes: boolean
  /** Then, who was heard, but for the DM: the one who said most first. */
  heard: string[]
}

export type CounterTally = MomentsTally & {
  id: string
  /** Other endings heard in the transcripts ("nerds" for "nerd"). */
  alsoHeard: { wording: string; count: number }[]
}

export const MAX_MOMENTS = 200

/** ask: said so little that they may only have been listening. */
export type Presence = 'here' | 'away' | 'ask' | 'unknown'

export type HeroTally = {
  name: string
  /** One per session since the first they were heard in. */
  attendance: { session: string; state: Presence; byHand: boolean }[]
  /** Null: no dice, or a table that doesn't keep hit points in Foundry. */
  dealt: number | null
  taken: number | null
  /** Dealt minus taken, over the sessions where both are known. */
  net: number | null
  /** The most dealt in one turn. */
  best: { amount: number; session: string } | null
  /** What their healing dice added up to. */
  healed: number | null
  /** Of the d20s they rolled in Foundry. */
  naturals: { twenties: number; ones: number; rolled: number } | null
  /** Said in these sessions. */
  words: number
  downs: Record<DownPlace, number>
}

export type CampaignTally = {
  campaign: string
  list: TallyList
  /** In order. */
  sessions: TallySession[]
  /** Outside no range, but without the number or day it goes by. */
  leftOut: TallySession[]
  heroes: HeroTally[]
  hours: { minutes: number; known: number; longest: { session: string; minutes: number } | null }
  /** Days since the session before, where both days are known. */
  gaps: { session: string; days: number }[]
  quotes: {
    total: number
    /** Most first. An exchange counts once for each hero in it. */
    byHero: { hero: string; count: number }[]
    /** Newest first, and no more than MAX_MOMENTS of them. */
    quoted: Quoted[]
  }
  /** Said by the GM. */
  gmWords: number
  highlights: {
    jests: number
    gore: number
    /** Newest first, and no more than MAX_MOMENTS of them. */
    shown: Highlight[]
  }
  downs: DownMoment[]
  counters: CounterTally[]
  /** The whole table laughing, where Tomes listened for it. A session where
   *  none was heard may not have been listened to, so it is not known. */
  laughs: MomentsTally & { known: number }
  happened: HappenedTally[]
  reading: ReadingTally
  /** Phrases that may be running jokes, with the sessions they are said in. */
  jokes: { phrase: string; sessions: number }[]
  /** Files behind it that could not be read, so what they hold is missing. */
  unread: number
  /** Some saved sessions are in a folder that can't be reached now. */
  outOfReach: boolean
  /** Voices that are on nobody's list. */
  unlisted: string[]
  dice: {
    /** Turns nobody has checked yet, which are in no total. */
    toReview: number
    /** Some rolls or hit points were not recorded, so damage is "at least". */
    atLeast: boolean
    /** Sessions with dice, those that say which number a d20 showed, and
     *  those that would show a hero going down. */
    sessions: number
    faces: number
    downs: number
  }
}

/** What looking for older sessions in the saved recordings came to. */
export type FoundRecordings = { found: number; missing: number }

export type TallyCampaign = { name: string; sessions: number }

/** The page: every campaign there is, and one of them added up. Null when
 *  there is nothing to add up. */
export type WrappedView = { campaigns: TallyCampaign[]; tally: CampaignTally | null }
