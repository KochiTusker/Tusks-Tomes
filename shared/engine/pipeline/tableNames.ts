// What the table calls a speaker whose label has the whole name: "Gamma
// Stone" is "Gamma" when that is what people say. Read from the transcript,
// and only where it leaves no doubt; any other label stays as it is.

import type { KnownNote } from './noteLinks.js'
import type { ExtrasOutput, QuoteTurn } from './types.js'

/** Said this often, a short form is a habit and not a slip. */
const OFTEN_ENOUGH = 3

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const asWord = (s: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${literal(s)}(?![\\p{L}\\p{N}])`, flags)
const times = (text: string, name: string) => [...text.matchAll(asWord(name, 'gu'))].length

/** Who is speaking, in each way a transcript says it: a tag in brackets, or a
 *  name and a colon at the start of a line. */
const SPEAKER = /[[(][^\])\n]{0,120}(?:\)[^\])\n]{0,120})?[\])]|^[ \t]*(?:\d[\d:.]*[ \t]+|\[[\d:.]+\][ \t]*)?\*{0,2}\p{Lu}[^:\n]{0,60}:/gmu

/** Between the names in a label two people share, and the player after one. */
const BETWEEN = /(\s*[&,/]\s*|\s+and\s+|\s*\([^)]*\)\s*)/

/** A first and last name: no "Mayor of Place-One", no "Gamma's Mother". */
const FULL_NAME = /^\p{Lu}[\p{L}\p{N}-]*(?: \p{Lu}[\p{L}\p{N}-]*)+$/u

/** What somebody is, which more than one person can be called. */
const TITLES = [
  'Abbess|Abbot|Admiral|Agent|Archmage|Aunt|Baron|Baroness|Big|Bishop|Bosun|Brother|Captain|Cardinal|Chancellor|Chief|Colonel|Commander',
  'Constable|Corporal|Count|Countess|Dame|Deacon|Detective|Doctor|Druid|Duchess|Duke|Elder|Emperor|Empress|Father|General|Governor',
  'Grandfather|Grandma|Grandmother|Grandpa|Guard|Guildmaster|High|House|Inspector|Judge|Justice|King|Knight|Lady|Lieutenant|Little|Lord',
  'Madam|Magister|Major|Marshal|Master|Mayor|Miss|Mister|Mistress|Mother|Officer|Old|Priest|Priestess|Prince|Princess|Private|Professor',
  'Quartermaster|Queen|Ranger|Reverend|Saint|Senator|Seneschal|Sergeant|Sheriff|Sir|Sister|The|Uncle|Viscount|Warden|Wizard|Young',
].join('|')
const TITLE = new RegExp(`^(?:${TITLES})$`)

/** The first name, where that is what the table says, or null. Never the last
 *  name: a family or a house shares it. */
function shortForm(name: string, said: string, others: readonly string[], notes: readonly KnownNote[]): string | null {
  const [first, next] = name.split(' ')
  if (first.length < 3 || TITLE.test(first)) return null
  const whole = times(said, name)
  // "Gamma's Rest" may be a place, so it doesn't count as calling somebody that.
  const owned = [...said.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${literal(first)}['’]s\\s+\\p{Lu}`, 'gu'))].length
  const alone = times(said, first) - whole - owned
  if (alone < OFTEN_ENOUGH || alone <= whole) return null
  // "the hope" is a word, and a name another person has is not theirs alone.
  if (times(said, first.toLowerCase()) || new RegExp(`(?<![\\p{L}\\p{N}])(?:the|an?)\\s+${literal(first)}(?![\\p{L}\\p{N}])`, 'iu').test(said)) return null
  const otherNotes = notes.filter((n) => !n.forms.includes(name)).flatMap((n) => n.forms)
  const elsewhere = [...others.map((other) => other.replace(asWord(name, 'gu'), ' ')), ...otherNotes]
  if (elsewhere.some((other) => asWord(first, 'iu').test(other))) return null
  // Nor when it is part of a longer name: "Lord Gamma", "Gamma Hill",
  // "Gamma-Rho", "Gamma of Northgate", "Gamma the Red".
  if (new RegExp(`(?:\\p{L}-|(?<![\\p{L}\\p{N}])(?:${TITLES}|Castle|Fort|Mount|Port)\\s+)${literal(first)}(?![\\p{L}\\p{N}])`, 'u').test(said)) return null
  const longer = new RegExp(
    `(?<![\\p{L}\\p{N}])${literal(first)}(?:-\\p{L}|\\s+(?:(?:of|the|von|van|der|den|de|del|della|di|du|la|le)\\s+)*(?:d['’])?(\\p{Lu}(?:[\\p{L}\\p{N}'’-]+|\\.)))`,
    'gu',
  )
  return [...said.matchAll(longer)].every(([, after]) => after?.replace(/['’]s$/, '') === next) ? first : null
}

/** `extras` with each speaker called what the table calls them. The lines
 *  themselves stay word for word. */
export function withTableNames(extras: ExtrasOutput, transcript: string | null | undefined, notes: readonly KnownNote[] = []): ExtrasOutput {
  if (!transcript) return extras
  const turns = [...extras.quotes.flatMap((q): QuoteTurn[] => q.exchange ?? [q]), ...Object.values(extras.exchanges ?? {}).flat()]
  const speakers = [...new Set([...turns, ...extras.quotes].flatMap((t) => t.speaker.split(BETWEEN)))]
  const others = [...new Set([...speakers, ...[...transcript.matchAll(SPEAKER)].map(([tag]) => tag)])]
  const said = transcript.replace(SPEAKER, '. ')
  const short = new Map(speakers.filter((name) => FULL_NAME.test(name)).map((name) => [name, shortForm(name, said, others, notes) ?? name]))
  const called = <T extends { speaker: string }>(t: T): T => ({ ...t, speaker: t.speaker.split(BETWEEN).map((name) => short.get(name) ?? name).join('') })
  return {
    ...extras,
    quotes: extras.quotes.map((q) => ({ ...called(q), ...(q.exchange ? { exchange: q.exchange.map(called) } : {}) })),
    ...(extras.exchanges ? { exchanges: Object.fromEntries(Object.entries(extras.exchanges).map(([entry, lines]) => [entry, lines.map(called)])) } : {}),
  }
}
