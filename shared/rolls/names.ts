// Which speaker a Foundry name belongs to.
//
// Tomes already knows who is who: every line of a transcript carries a
// "Character (Player)" label made from the Speakers list. This matches the
// names in the roll file to those labels. Where the names agree it settles
// the match itself; a choice the user made for the campaign always wins; and
// a name it cannot place is left for the user, never put on the likeliest.

import { DM_OWNER, type RollNames } from '../contracts/sessionRolls.js'
import type { Speaker } from '../contracts/speakers.js'
import type { Cue } from './clock.js'
import { DM_WORDS, type Roll } from './rollFile.js'

export type TableSpeaker = { label: string; character: string; player: string }

export type NameMatch = {
  /** The name as it is in Foundry. */
  name: string
  /** Its rolls in this file. */
  rolls: number
  /** A speaker label, DM_OWNER, or null when only the user can say. */
  owner: string | null
  /** chosen: by the user. same / close: the names agree. player: rolled by a
   *  player whose other character is matched (a second character, a summoned
   *  creature). dm: rolled by the GM. */
  how: 'chosen' | 'same' | 'close' | 'player' | 'dm' | null
}

/** A name without case, accents or punctuation, for comparing. */
export const plainName = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

function fromLabel(label: string): TableSpeaker {
  const both = /^(.*?)\s*\(([^()]*)\)$/.exec(label)
  return { label, character: both ? both[1].trim() : label, player: both ? both[2].trim() : '' }
}

/** Everyone who speaks in the transcript, then anyone else in the Speakers
 *  list (a player whose track was missing still rolled dice). */
export function speakersAtTable(lines: readonly Pick<Cue, 'speaker'>[], known: readonly Speaker[]): TableSpeaker[] {
  const labels = new Set(lines.flatMap((c) => (c.speaker ? [c.speaker] : [])))
  for (const s of known) {
    const character = s.characterName.trim()
    const player = s.playerName.trim()
    if (character) labels.add(player ? `${character} (${player})` : character)
  }
  return [...labels].map(fromLabel)
}

/** The DM's label: the user's choice, or the one speaker labelled as DM. */
export function dmLabel(speakers: readonly TableSpeaker[], chosen: string | undefined): string | null {
  if (chosen && speakers.some((s) => s.label === chosen)) return chosen
  const labelled = speakers.filter((s) => DM_WORDS.test(s.character) || DM_WORDS.test(s.player))
  return labelled.length === 1 ? labelled[0].label : null
}

function oneSlipApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return Math.max(a.length, b.length) - i - j <= 1
}

/** "Ser Alpha the Bold" and "Alpha"; "Alfa" and "Alpha" is too short to say. */
function closeNames(a: string, b: string): boolean {
  if (!a || !b) return false
  // Two names that differ in a digit are two creatures.
  if (a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return false
  const [short, long] = [a.split(' '), b.split(' ')].sort((x, y) => x.length - y.length)
  const within = short.every((w) => long.includes(w)) && short.some((w) => w.length >= 3)
  return within || oneSlipApart(a, b)
}

const only = <T>(list: readonly T[]): T | null => (list.length === 1 ? list[0] : null)

export function matchNames(allRolls: readonly Roll[], speakers: readonly TableSpeaker[], names: RollNames): NameMatch[] {
  const byName = new Map<string, Roll[]>()
  for (const r of allRolls) {
    if (!r.who) continue
    const own = byName.get(r.who)
    if (own) own.push(r)
    else byName.set(r.who, [r])
  }
  const dm = dmLabel(speakers, names.dm)
  const players = speakers.filter((s) => s.label !== dm)

  const matches: NameMatch[] = [...byName].map(([name, rolls]) => {
    const match = (owner: string | null, how: NameMatch['how']): NameMatch => ({ name, rolls: rolls.length, owner, how })
    const chosen = Object.hasOwn(names.links, name) ? names.links[name] : undefined
    if (chosen === DM_OWNER || speakers.some((s) => s.label === chosen)) return match(chosen === dm ? DM_OWNER : chosen!, 'chosen')
    const same = only(players.filter((s) => plainName(s.character) === plainName(name)))
    if (same) return match(same.label, 'same')
    // The GM's "Skeleton of PC-Alpha" is a monster, whatever it is called.
    if (rolls.every((r) => r.byGm)) return match(DM_OWNER, 'dm')
    const close = only(players.filter((s) => closeNames(plainName(s.character), plainName(name))))
    if (close) return match(close.label, 'close')
    return match(null, null)
  })

  // Who rolled settles the rest: a player's unmatched creature belongs with
  // that player's matched character.
  const usersOf = (name: string) => new Set(byName.get(name)!.map((r) => r.player).filter(Boolean))
  const ownersOf = (user: string) =>
    new Set(matches.filter((m) => m.how && m.how !== 'player' && m.owner !== DM_OWNER && usersOf(m.name).has(user)).map((m) => m.owner!))
  return matches.map((m) => {
    const user = m.how ? null : only([...usersOf(m.name)])
    if (!user) return m
    const owner = only([...ownersOf(user)]) ?? only(players.filter((s) => plainName(s.player) === plainName(user)))?.label
    return owner ? { ...m, owner, how: 'player' } : m
  })
}

/** Foundry name → owner, for the names that have one. */
export function ownersByName(matches: readonly NameMatch[]): Map<string, string> {
  return new Map(matches.flatMap((m) => (m.owner ? [[m.name, m.owner] as const] : [])))
}
