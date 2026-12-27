// A finished session as it leaves Tomes: on the page, in a file, or copied.
//
// A transcript tags each line "[Character (Player)]", and the quotes keep that
// tag, so a player's real name would travel with every file the user sends on.
// Everything that shows or exports a session passes through here, which leaves
// the characters' names and takes out the players', unless the user has asked
// for them. What is saved in the library is never changed.

import { removedFrom } from './removedEntries.js'
import { isDm, LABEL_RE, seatOf, type Seat } from '../../speakers/label.js'
import type { CondenseOutput, ExtrasOutput, Quote, QuoteChoice, QuoteTurn, RemovedEntry } from './types.js'
import { exchangeSpeakers, flattenExchange } from './quotes.js'
import { linesBehind } from './momentLines.js'
import { toldWithoutStrayJson } from './strayJson.js'
import { withoutTags } from './wholeAnswer.js'

export type FinishedSession = {
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
}

export type SharingChoices = {
  /** Keep "Character (Player)" as the transcript has it. */
  playerNames: boolean
  /** The session's transcript, which says who plays whom. Without it, the
   *  quotes' own labels are used. */
  transcript?: string | null
}

const NAMES_THE_DM_RE = /\b(?:dm|gm|dungeon master|game master)\b/i
const TAG_RE = /\[([^\]()\n]{1,60}?)\s*\(([^()\]\n]{1,60})\)\]/g

function everyTurn(extras: ExtrasOutput | null): { speaker: string }[] {
  if (!extras) return []
  const behind = [...extras.jests, ...extras.gore].flatMap((entry) => linesBehind(extras, entry))
  return [...extras.quotes.flatMap((q): { speaker: string }[] => q.exchange ?? [q]), ...behind]
}

function seatsAt(session: FinishedSession, transcript: string | null | undefined): Seat[] {
  const tagged = [...(transcript ?? '').matchAll(TAG_RE)].map((m) => seatOf(m[1], m[2]))
  const labelled = everyTurn(session.extras).flatMap(({ speaker }) => {
    const both = LABEL_RE.exec(speaker)
    // "(whispering)" is how it was said, not who said it.
    return both?.[1] && /^\p{Lu}/u.test(both[2]) ? [seatOf(both[1], both[2])] : []
  })
  const seats = (tagged.length ? tagged : labelled).filter((s) => s.player)
  // A tag may hold a full name that the table shortens.
  const all = seats.flatMap((s) => [s, { ...s, player: s.player.split(/\s+/)[0], of: s.player }])
  return [...new Map(all.map((s) => [`${s.shown}\n${s.player}\n${s.of ?? s.player}`, s])).values()]
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The character, or characters, a player's name stands for. The DM is the DM,
 *  whichever part they were speaking. */
function playedBy(player: string, seats: Seat[]): string[] {
  const theirs = seats.filter((s) => same(s.player, player))
  const shown = [...new Set(theirs.map((s) => s.shown))]
  // Two people at the table can share a first name, and only one is the DM.
  const people = new Set(theirs.flatMap((s) => (s.of ? [s.of.toLowerCase()] : [])))
  const dm = people.size < 2 && shown.find((name) => isDm(name))
  return dm ? [dm] : shown
}

/** One person's label without the player. */
function withoutPlayer(label: string, seats: Seat[]): string {
  const both = LABEL_RE.exec(label)
  const name = both?.[1] ? seatOf(both[1], both[2]).shown : label.replace(/^(?:the )?(?:dm|gm)[\s,]+(?=\S)/i, '')
  if (seats.some((s) => same(s.shown, name))) return name
  const played = playedBy(name, seats)
  if (played.length) return played.join('/')
  return both?.[1] ? name : label
}

/** Between two people in one label, "PC-Alpha (Name) & PC-Beta". */
const JOINED_RE = /(\s+(?:&|and)\s+|,\s+|\s*\/\s*)(?![^()]*\))/

/** Running text with the player's name after a character's, "Alpha (Name)",
 *  taken out. */
function withoutBrackets(text: string, { shown, player }: Seat): string {
  const [who, real] = [literal(shown), literal(player)]
  // The DM is tagged either way round, and "(DM)" alone would say nothing.
  if (isDm(shown)) text = text.replace(new RegExp(`${real} ?\\(${who}\\)`, 'g'), () => shown)
  return text.replace(new RegExp(`[ \\t]?\\(${real}\\)`, 'g'), '')
}

/** The same for a player named with no brackets: "Name laughs" is "Alpha
 *  laughs". */
function withoutBareName(text: string, { shown, player }: Seat): string {
  const dm = isDm(shown)
  const who = dm ? 'the DM' : shown
  const [character, real] = [literal(shown), `(?<![\\p{L}\\p{N}])${literal(player)}(?![\\p{L}\\p{N}])`]
  const sentence = '([.!?][ \\t\\n]+)?'
  const put = (_: string, start: string | undefined, at: number) =>
    start || at === 0 ? (start ?? '') + who[0].toUpperCase() + who.slice(1) : who
  // Where the text names both, the character is said once.
  const both = dm
    ? [`(?:[Tt]he )?${character},? ${real},?`]
    : [`${real}(?:['’]s |/| as | playing )${character}(?![\\p{L}\\p{N}])`, `${real} \\((?:as )?${character}\\)`, `${character}, played by ${real},?`]
  return [...both, real].reduce((out, re) => out.replace(new RegExp(sentence + re, 'gu'), put), text)
}

/** Whether a player's name can be told from every other word of the session:
 *  not shared with a character or a second player's seat, and not a word the
 *  table also says ("Will", "Grace"). */
function standsAlone({ shown, player }: Seat, seats: Seat[], transcript: string): boolean {
  const word = (name: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${literal(name)}(?![\\p{L}\\p{N}])`, flags)
  const played = playedBy(player, seats)
  return (
    player.length > 2 &&
    /^\p{Lu}/u.test(player) &&
    !seats.some((s) => word(player, 'iu').test(s.shown)) &&
    played.length === 1 &&
    played[0] === shown &&
    !word(player.toLowerCase(), 'u').test(transcript)
  )
}

/** Two words or more, so not one that the story may use for somebody else. */
const WHOLE_NAME_RE = /^\p{Lu}\S*(?:\s+\p{L}\S*)+$/u

/** What was said out loud, which stays word for word. */
const SPOKEN_RE = /("[^"\n]*"|“[^”\n]*”)/

/** Whether the story names this character, by any part of their name. A tag
 *  written "Player (Character)" puts the player here, whom no story names. */
function inStory({ shown }: Seat, story: string): boolean {
  const parts = shown.split(/\s+/).filter((part) => /^\p{Lu}/u.test(part) && part.length > 2)
  return parts.some((part) => new RegExp(`(?<![\\p{L}\\p{N}])${literal(part)}(?![\\p{L}\\p{N}])`, 'u').test(story))
}

function nameKeeper(seats: Seat[], transcript: string | null | undefined, story: string) {
  // Full names first, so a short one never leaves half of a long one behind.
  const alone = (transcript ? seats.filter((s) => standsAlone(s, seats, transcript)) : []).sort((a, b) => b.player.length - a.player.length)
  // A bare first name in the story can be anybody's; a player's name in full is theirs.
  // The DM's bracket may hold a part they played ("DM (Mayor)"), which stays.
  const whole = alone.filter((s) => !s.of && WHOLE_NAME_RE.test(s.player) && !NAMES_THE_DM_RE.test(s.shown) && inStory(s, story))
  const unbracketed = (t: string): string => seats.reduce(withoutBrackets, t)
  const described = (t: string): string => (t ? alone.reduce(withoutBareName, t) : t)
  return {
    speaker: (label: string): string =>
      label.trim().replace(/^\[(.*)\]$/, '$1').split(JOINED_RE).map((part, i) => (i % 2 ? part : withoutPlayer(part, seats))).join(''),
    text: (t: string): string => (t ? whole.reduce(withoutBareName, unbracketed(t)) : t),
    aboutTheTable: (t: string): string => {
      // The character's own name in brackets is dealt with before the player's.
      const parts = t.split(SPOKEN_RE)
      return unbracketed(parts.map((part, i) => (i % 2 ? part : described(unbracketed(part)))).join(''))
    },
  }
}

/** The characters who spoke at the table, in the order they first did, without
 *  the DM's. Empty when the transcript doesn't say who plays whom. A tag that
 *  could be a player's own ("Name (laughing)") is left out. */
export function charactersAt(transcript: string | null | undefined): string[] {
  // A long session has thousands of tags and only a few different ones.
  const tags = new Map([...(transcript ?? '').matchAll(TAG_RE)].map((m) => [m[0], m]))
  const seats = [...tags.values()]
    .filter((m) => /^[\p{Lu}\p{N}]/u.test(m[2].trim()))
    .map((m) => seatOf(m[1], m[2]))
  const first = (name: string) => name.trim().toLowerCase().split(/\s+/)[0]
  // "Player 1" and "Player 2" share a first word and are two people.
  const samePerson = (a: string, b: string) => same(a, b) || (first(a) === first(b) && (same(a, first(a)) || same(b, first(b))))
  const dms = seats.filter((s) => NAMES_THE_DM_RE.test(s.shown)).map((s) => s.player)
  const isPlayer = (name: string) => seats.some((s) => samePerson(s.player, name))
  const theirs = seats.filter((s) => !NAMES_THE_DM_RE.test(s.shown) && !dms.some((dm) => samePerson(dm, s.player)) && !isPlayer(s.shown))
  return [...new Set(theirs.map((s) => s.shown))]
}

/** Whether a text names one of the session's players, whole or by first name. */
export function namesPlayer(session: FinishedSession, transcript: string | null | undefined): (text: string) => boolean {
  const players = [...new Set(seatsAt(session, transcript).map((s) => literal(s.player)))]
  if (!players.length) return () => false
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${players.join('|')})(?![\\p{L}\\p{N}])`, 'iu')
  return (text) => re.test(text)
}

const list = <T>(v: readonly T[] | undefined): T[] => (Array.isArray(v) ? v.filter((x) => x != null) : [])
/** A list of text, whatever else is in it. */
const texts = (v: readonly string[] | undefined): string[] => list(v).filter((x) => typeof x === 'string')
const whole = <T extends { narrative: string; bulletPoints: string[] }>(v: T): T => ({ ...v, narrative: v.narrative ?? '', bulletPoints: texts(v.bulletPoints) })

const CHOICES: readonly unknown[] = ['favourite', 'like', 'out'] satisfies QuoteChoice[]
/** A quote with its words, and only the marks Tomes can read. */
function readableQuote({ choice, was, pieces, ...q }: Quote): Quote {
  const isWhole = (one: Quote | undefined) => typeof one?.speaker === 'string' && typeof one.line === 'string'
  const [a, b] = Array.isArray(pieces) ? pieces : []
  const joined = isWhole(a) && isWhole(b) && { pieces: [readableQuote(a!), readableQuote(b!)] as [Quote, Quote] }
  return { ...q, speaker: q.speaker ?? '', line: q.line ?? '', ...(isWhole(was) && { was: readableQuote(was!) }), ...joined, ...(CHOICES.includes(choice) && { choice }) }
}

/** The outputs of a saved session with every list there, since a file changed
 *  by hand can lack one and it must still open. */
export function readable({ extras, condensed }: { extras?: ExtrasOutput | null; condensed?: CondenseOutput | null }): Pick<FinishedSession, 'extras' | 'condensed'> {
  return {
    extras: extras ? { ...extras, quotes: list(extras.quotes).map(readableQuote), jests: texts(extras.jests), gore: texts(extras.gore) } : null,
    condensed: condensed ? { ...whole(condensed), ...(condensed.quickRecap ? { quickRecap: whole(condensed.quickRecap) } : {}) } : null,
  }
}

const AS_IT_IS = { speaker: (s: string) => s, text: (t: string) => t, aboutTheTable: (t: string) => t }

/** The session without players' real names, unless they were asked for, and
 *  without leftovers of the AI's own format or the tags Repair looks for. */
export function readyToShare(session: FinishedSession, { playerNames, transcript }: SharingChoices): FinishedSession {
  const { chronicle, extras, condensed } = session
  const recap = condensed?.quickRecap
  const story = [chronicle, ...[condensed, recap].flatMap((c) => (c ? [c.narrative, ...c.bulletPoints] : []))].join('\n')
  const names = playerNames ? AS_IT_IS : nameKeeper(seatsAt(session, transcript), transcript, story)
  const told = <T extends { narrative: string; bulletPoints: string[] }>(saved: T): T => {
    const read = toldWithoutStrayJson(saved)
    return { ...read, narrative: names.text(read.narrative), bulletPoints: read.bulletPoints.map(names.text) }
  }
  const turn = (t: QuoteTurn): QuoteTurn => ({ ...t, speaker: names.speaker(t.speaker) })
  const quote = (q: Quote): Quote => {
    const context = {
      ...(q.context && { context: names.aboutTheTable(q.context) }),
      ...(q.joke && { joke: names.aboutTheTable(q.joke) }),
      ...(q.was && { was: quote(q.was) }),
      ...(q.pieces && { pieces: q.pieces.map(quote) as [Quote, Quote] }),
    }
    if (!q.exchange?.length) return { ...q, ...context, speaker: names.speaker(q.speaker) }
    const exchange = q.exchange.map(turn)
    return { ...q, ...context, exchange, speaker: exchangeSpeakers(exchange), line: flattenExchange(exchange) }
  }

  return {
    chronicle: names.text(withoutTags(chronicle)),
    extras: extras && {
      ...extras,
      quotes: extras.quotes.map(quote),
      jests: extras.jests.map(names.aboutTheTable),
      gore: extras.gore.map(names.aboutTheTable),
      ...(extras.removed && {
        removed: removedFrom(extras).map((r): RemovedEntry =>
          r.list === 'quotes' ? { ...r, entry: quote(r.entry) } : { ...r, entry: names.aboutTheTable(r.entry), ...(r.lines && { lines: r.lines.map(turn) }) },
        ),
      }),
      // The lines are kept under their entry's text, which may have changed.
      ...(extras.exchanges && {
        exchanges: Object.fromEntries(
          [...extras.jests, ...extras.gore].flatMap((entry) => {
            const turns = linesBehind(extras, entry)
            return turns.length ? [[names.aboutTheTable(entry), turns.map(turn)]] : []
          }),
        ),
      }),
    },
    condensed: condensed && {
      ...told(condensed),
      ...(condensed.quickRecap && { quickRecap: told(condensed.quickRecap) }),
    },
  }
}
