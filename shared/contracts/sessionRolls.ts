// The dice of one session, read from the file Foundry saved and lined up with
// what was said at the table: what is stored for an evening and what
// crosses the wire at /api/session-rolls. The working out is in shared/rolls/.
//
// Nothing the file held is thrown away: its rows are stored as they came, and
// every roll in it ends up in exactly one turn or in `loose`, with the reason
// it was counted, left out or kept for review.

/** Where a Foundry name's rolls belong: a speaker label from the transcript
 *  ("PC-Alpha (Player-One)"), or the DM, who rolls for every monster. */
export const DM_OWNER = 'dm'

/** What the user settled for one campaign. Only choices are stored; a name
 *  that matches by itself is worked out again each time. */
export type RollNames = {
  /** Foundry name → speaker label or DM_OWNER. */
  links: Record<string, string>
  /** The DM's speaker label, when the transcript does not say who that is. */
  dm?: string
  /** Earlier ids of the campaign whose choices are in these. */
  joined?: string[]
}

/** One statement the AI found in the transcript, after code has checked that
 *  the quoted words really are on that line. */
export type TableFact = {
  /** attacks and hits count a whole go; hit and miss are one attack's result.
   *  reaction: Shield, Parry, Uncanny Dodge, Evasion, a resistance: something
   *  that can turn a hit into a miss or lower the damage. */
  fact: 'attacks' | 'hits' | 'hit' | 'miss' | 'damage' | 'spell' | 'reaction'
  number: number
  /** The words that prove it, as they stand in the transcript. */
  said: string
  /** Who said them (a speaker label), or null in a transcript without tags. */
  by: string | null
  /** Seconds into the transcript. */
  at: number
}

/** One go at attacking, as heard at the table. */
export type TableTurn = {
  /** The Foundry name whose turn it is. */
  who: string
  at: number
  facts: TableFact[]
}

/** How a stretch of the transcript was read. */
export type TableReading = {
  turns: TableTurn[]
  /** Parts sent to the AI. */
  parts: number
  /** Parts whose answer could not be used, even when asked again. */
  unread: number
  /** Statements dropped because their quote was not in the transcript. */
  rejected: number
  /** The connection and model that read it. */
  model: string
}

/** Why a turn was counted, or why it is waiting for a person. */
export type TurnReason =
  /** The hit points Foundry took off are exactly these dice. */
  | 'hit-points'
  /** The total said aloud is exactly these dice. */
  | 'said-total'
  /** As many damage rolls as hits, for as many attacks as were announced. */
  | 'said-hits'
  /** The saves in Foundry say that somebody took this damage. */
  | 'saving-throws'
  /** Everybody saved, and nobody lost hit points. */
  | 'all-saved'
  /** As many attacks beat the target's armour class as damage was rolled. */
  | 'beat-armour'
  /** None did, and nobody lost hit points. */
  | 'missed-armour'
  /** A monster's damage as the DM said it, whatever was rolled in Foundry. */
  | 'dm-said'
  /** The DM said nothing hit, and nobody lost hit points. */
  | 'said-missed'
  /** Attack rolls only: no damage was rolled, so there is none to count. The
   *  DM may also have rolled a monster's damage somewhere else. */
  | 'no-damage-rolled'
  /** Damage dice that nothing said or lost confirms. */
  | 'nothing-confirms'
  /** What was said and what the dice or hit points show do not agree. */
  | 'disagree'
  /** Shield, Parry or the like was used, and nothing says how it ended. */
  | 'reaction'
  /** More than one reading fits. */
  | 'unclear'
  /** Hit points were lost although no damage was rolled in Foundry. */
  | 'damage-not-rolled'
  /** As above, and a private roll the GM left out was made just then. */
  | 'hidden-roll'
  /** Damage was said aloud, but no dice in Foundry belong to it. */
  | 'only-said'
  /** The user settled some of these dice when they were another turn. */
  | 'settled-before'

export type RollTurn = {
  /** The id of the turn's first roll in the file: the same after a re-run. */
  id: string
  who: string
  /** Who `who` belongs to; null while the name is not matched. */
  owner: string | null
  /** Seconds since Foundry started recording. */
  seconds: number
  status: 'counted' | 'review'
  reason: TurnReason
  /** Every roll of this turn, in order. */
  rolls: string[]
  /** The damage rolls that counted. Null when their total is certain but two
   *  sets of dice give it; empty when none counted. */
  damageRolls: string[] | null
  /** Damage of the dice that counted. In a turn for review it is what all
   *  its damage dice add up to, and must not be added to a total. */
  rolled: number
  /** Hit points really lost to it. Null when Foundry's hit points don't say. */
  dealt: number | null
  /** The hit points lost to it. In a turn for review, those lost around then
   *  that could be its own. */
  lost: { id: string; target: string; lost: number }[]
  targets: string[]
  attacks: number | null
  hits: number | null
  /** What was heard at the table, for the review screen. */
  heard: TableTurn | null
}

/** What the user settled about one turn. It stands beside the result, never in
 *  it, so working the evening out again keeps it. */
export type TurnDecision = {
  /** The turn's rolls when it was settled. If they are later in a turn with
   *  other dice, that was another question, and it is asked again. */
  of: string[]
  /** The damage rolls that count. Null when the amount was typed in. */
  damageRolls: string[] | null
  rolled: number
}

export type LinedUpRolls = {
  turns: RollTurn[]
  /** Turns heard at the table that no dice in the file belong to. */
  unmatched: TableTurn[]
  /** Rolls that are not part of an attack, by why. */
  loose: { id: string; why: 'cancelled' | 'healing' | 'save' | 'other' | 'unknown' }[]
}

/** Where the transcript's times came from. order: it had none, so the numbers
 *  read aloud were matched to the dice by their order alone. */
export type RollTimes = 'recording' | 'file' | 'order'

/** One evening's dice and what came of them. */
export type SessionRollsRecord = {
  version: 1
  /** The saved chronicles of this evening: the first one and its reforges. */
  chronicleIds: string[]
  campaign: string
  /** Its lasting id. Without one, the name says which campaign it is. */
  campaignId?: string
  /** Foundry's own ids for the evening: more than one if a long break split
   *  it. The same evening added again replaces what was there. */
  foundrySessions: string[]
  startedAt: string | null
  /** The recorder's own tag for the campaign, when one Foundry game holds
   *  several. With the campaign above it says which one that is in Tomes. */
  foundryCampaign?: string
  fileName: string
  /** This evening's rows, exactly as they were in the file. */
  csv: string
  /** What was wrong with the file, such as missing rows. */
  warnings: string[]
  /** Everyone at the table, as the transcript labels them. */
  speakers: string[]
  times: RollTimes
  /** Transcript time minus Foundry time, in seconds. */
  offset: number
  reading: TableReading
  result: LinedUpRolls
  /** By turn id. Left out when the evening is read again, which keeps what
   *  was settled before. */
  decisions?: Record<string, TurnDecision>
  savedAt: string
}

export type SessionRollsSummary = Pick<SessionRollsRecord, 'chronicleIds' | 'campaign' | 'campaignId' | 'foundrySessions' | 'foundryCampaign' | 'startedAt' | 'fileName' | 'times' | 'savedAt'> & {
  id: string
  counted: number
  review: number
}
