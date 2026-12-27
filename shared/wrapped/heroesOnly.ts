// A tally may be shown to the whole table, on screen or as a spreadsheet, so
// it names heroes, never people: a player's name said aloud becomes their
// hero's, and a voice that is on nobody's list, which may be a Discord name,
// gets a number.

import type { MomentLine, Voice } from '../contracts/campaignTally.js'
import { ALSO_WORDS } from '../speakers/label.js'
import { escaped, plainly } from './tone.js'
import type { Table } from './voices.js'

export type HeroesOnly = { text: (said: string) => string; voice: (v: Voice) => Voice; lines: <T extends { lines: MomentLine[] }>(moment: T) => T }

const NOT_A_FIRST_NAME = /^(?:the|dm|gm|mr|mrs|ms|miss|dr|sir|dame|lady|lord|king|queen|prince|princess|captain|big|little|old|young|uncle|auntie?|players?|guests?|users?|one|two|three|four|five|six|seven|eight|nine|ten)$/i

/** What players are called at the table is their first name alone. Not where a
 *  hero is called that too. A last name alone stays: too many are words the
 *  game is full of, like King, Black or Hill. */
function firstNames(people: Table['people']): { name: string; as: string }[] {
  const heroes = new Set(people.flatMap((p) => plainly(p.hero).toLowerCase().split(/[^\p{L}\p{N}]+/u)))
  const first = people.filter((p) => p.real).flatMap(({ name, hero }) => {
    const parts = name.split(/[^\p{L}\p{M}\p{N}'’-]+/u).filter(Boolean)
    const called = parts.find((p) => !NOT_A_FIRST_NAME.test(p))
    return parts.length > 1 && called && called.length > 1 && !/\d/.test(called) && !heroes.has(plainly(called).toLowerCase()) ? [{ name: called, as: hero || 'a player' }] : []
  })
  // Two players may share one, and nobody knows which was meant.
  const isShared = (name: string) => new Set(first.filter((p) => plainly(p.name).toLowerCase() === plainly(name).toLowerCase()).map((p) => p.as)).size > 1
  return first.map((p) => ({ ...p, as: isShared(p.name) ? 'a player' : p.as }))
}

export function heroesOnly({ people }: Table, unlisted: readonly string[]): HeroesOnly {
  const numbered = (name: string) => `Unlisted speaker ${unlisted.indexOf(name) + 1}`
  const whole = [...people.map((p) => ({ name: p.name, as: p.hero || 'a player' })), ...unlisted.map((name) => ({ name, as: numbered(name) }))].filter((p) => p.name.length > 1)
  // A whole name is looked for before a part of one, and with or without its accents.
  const hidden = [...whole, ...firstNames(people)].flatMap((p) => [...new Set([p.name, plainly(p.name)])].map((name) => ({ ...p, name }))).sort((a, b) => b.name.length - a.name.length)
  const as = new Map([...hidden].reverse().map((p) => [p.name.toLowerCase(), p.as]))
  const names = hidden.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${hidden.map((p) => escaped(p.name)).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null
  const text = (said: string) =>
    names ? said.replace(names, (found) => (ALSO_WORDS.has(found) || /^\p{Ll}{2}$/u.test(found) ? found : (as.get(found.toLowerCase()) ?? ''))) : said
  const voice = (v: Voice): Voice => (v.kind === 'unlisted' ? { ...v, name: numbered(v.name) } : v)
  return { text, voice, lines: (moment) => ({ ...moment, lines: moment.lines.map((l) => ({ ...l, voice: voice(l.voice), text: text(l.text) })) }) }
}
