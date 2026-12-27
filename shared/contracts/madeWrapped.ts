// A Wrapped the user made: cards worked out from a campaign's tally once, and
// kept as they were, whatever happens to the sessions later. One file each in
// {dataDir}/session-facts/made/. What is saved are facts and choices; the
// words on a card are put together from them each time (shared/wrapped/tell.ts),
// so leaving someone out or changing the tone needs nothing worked out again.

import type { MomentLine, Voice } from './campaignTally.js'
import type { CrimeGrade } from './foundMoments.js'
import type { HumourIdea, HumourLevel } from './humourTaste.js'
import type { CloudProvider, GeminiTier } from './providers.js'

export const CARD_KINDS = [
  'open', 'guess', 'scene', 'laugh', 'jest', 'quote', 'joke', 'own', 'crime', 'last_words', 'romance', 'argument', 'kill', 'best_turn', 'adopted', 'swearing', 'misname', 'damage', 'odd_line',
  'naturals', 'quoted', 'then', 'attendance', 'heroes', 'gm_year', 'gm_promises',
] as const
export type CardKind = (typeof CARD_KINDS)[number]

/** `of`: out of how many, or how many of them worked (romance).
 *  `gravest`: the worst of their crimes, where the AI graded any. */
export type CardRow = { name: string; count: number; of?: number; gravest?: CrimeGrade }
export type RowEvent = { who: string[]; worked: boolean; grade?: CrimeGrade; line?: MomentLine; notFamily?: true }
export type SaidLine = { when: string; voice: Voice; text: string }
/** What a hero did more of than anyone else. What it is called goes by the tone. */
export type HeroTitle = 'hitter' | 'medic' | 'lucky' | 'quotable' | 'joke' | 'there' | 'horse'
export type HeroCard = { hero: string; title: HeroTitle; facts: string[]; quote: string | null }

/** What a card shows beside its words. */
export type CardBody =
  | { is: 'numbers'; numbers: { label: string; count: number }[] }
  /** Most first. `events`: who was in each, where several can share one, and
   *  the line it was found by. `notFamily`: that
   *  line was said in a romance or a gory moment. */
  | { is: 'rows'; rows: CardRow[]; events?: RowEvent[] }
  /** Empty for a jest that was saved without its lines. */
  | { is: 'exchange'; lines: MomentLine[] }
  /** `total`: how many there are, where these are only the latest. */
  | { is: 'said'; lines: SaidLine[]; total?: number }
  | { is: 'pegs'; sessions: { name: string; count: number }[] }
  | { is: 'guess'; choices: { what: string; sessions: number }[]; sessions: number }
  | { is: 'vote'; nominees: { name: string; what: string }[] }
  | { is: 'heroes'; heroes: HeroCard[] }

export type WrappedCard = {
  id: string
  kind: CardKind
  body: CardBody
  /** The joke that is counted, the jest as the Extras put it. */
  what?: string
  /** Who all of it is about: with one of them left out it goes. */
  heroes: string[]
  /** Lower goes in first. */
  rank: number
  /** Where it was found, for everybody to read. */
  source: string
  /** The lines behind it, for the GM alone. */
  behind: { session: string; lines: MomentLine[] }[]
  /** An AI judged it, so the GM says yes before anybody sees it. */
  ask?: string
  /** Somebody flirts or bleeds in it. */
  notFamily?: true
  /** Somebody flirts in it, as an AI found. */
  flirts?: true
  /** For the GM's eyes only. */
  gm?: true
  /** Some of it may be missing, so the number is "at least". */
  atLeast?: true
}

/** With {placeholders} that Tomes fills in. */
export type CardWords = { headline: string; under: string }

/** What it was made to suit (shared/wrapped/humour.ts), as it was then. */
export type MadeHumour = {
  /** The tone it starts in. */
  level: HumourLevel
  /** From the user's setting, from how the table's own moments go, or neither. */
  from: 'setting' | 'table' | 'none'
  /** What it was about the table. */
  why: string
  /** The kinds of joke they like. */
  ideas: HumourIdea[]
  /** Words from the user's notes; a moment with one in it goes first. */
  words: string[]
}

export type MadeWrapped = {
  version: 1
  id: string
  campaign: string
  campaignId?: string
  madeAt: string
  /** "Sessions 1 to 12". */
  covers: string
  /** Chronicle ids, in order. */
  sessions: string[]
  tone: HumourLevel
  humour: MadeHumour
  /** Everybody in it. */
  heroes: string[]
  /** What the table asked never to be joked about, as it was then. */
  never: string[]
  /** Heroes left out. */
  out: string[]
  cards: WrappedCard[]
  /** By card, where the user decided. */
  show: Record<string, boolean>
  /** By card, the places in its body of what the user dropped: a line of an
   *  exchange, something to vote for, a hero's quote. */
  dropped?: Record<string, number[]>
  /** By tone and card, where Tomes' own words were changed. */
  words: Partial<Record<HumourLevel, Record<string, CardWords & { by: 'ai' | 'you' }>>>
  /** By tone, the cards the AI that was asked last would not word. */
  refused?: Partial<Record<HumourLevel, string[]>>
}

export type MadeSummary = Pick<MadeWrapped, 'id' | 'covers' | 'madeAt'>

/** One change to it. */
export type MadeChange =
  | { kind: 'show'; card: string; on: boolean }
  | { kind: 'piece'; card: string; piece: number; on: boolean }
  | { kind: 'tone'; tone: HumourLevel }
  | { kind: 'out'; hero: string; out: boolean }
  /** Null goes back to Tomes' own words. */
  | { kind: 'words'; card: string; words: CardWords | null }

/** Another of the user's AIs, for the cards theirs would not word. No model:
 *  the one their Settings have for it. */
export type OtherAi = { provider: CloudProvider; geminiTier?: GeminiTier; model?: string }

/** What an AI did with the words: how many of the cards it was asked about have
 *  words of its own now, and what that cost where it is known. */
export type Worded = { made: MadeWrapped; worded: number; asked: number; spentUsd: number }

/** Longer than this doesn't fit a phone. */
export const MAX_HEADLINE = 140
export const MAX_UNDER = 180
