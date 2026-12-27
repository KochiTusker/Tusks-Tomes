// What one evening's dice say about each hero: damage dealt and taken, healing,
// natural 20s and 1s, and going down.
//
// Dealt is what the hero ROLLED in the turns that counted, never the hit
// points a monster lost: those add up to the monster's hit points, which are
// the GM's secret. Nothing here gives away a monster's name, hit points or
// armour, and tally.test.ts changes all three to prove it.

import { DM_OWNER, type RollNames, type SessionRollsRecord } from '../contracts/sessionRolls.js'
import type { DownPlace } from '../contracts/campaignTally.js'
import { matchNames, plainName, speakersAtTable } from '../rolls/names.js'
import { readKeptRows, type RollFile } from '../rolls/rollFile.js'
import { settledTurns } from '../rolls/settledTurns.js'
import type { Table } from './voices.js'

const MINUTE = 60
/** Death saves within this long belong to one time down. */
const ONE_DOWN = 10 * MINUTE
/** Hit points put back to what they were this soon were probably a slip. */
const SLIP = MINUTE
const FIGHT_NEAR = 3 * MINUTE
const NO_FIGHT_NEAR = 10 * MINUTE

export type HeroDown = { id: string; hero: string; place: DownPlace; check: boolean }

export type EveningDice = {
  dealt: Map<string, number>
  taken: Map<string, number>
  /** The most each dealt in one turn. */
  best: Map<string, number>
  healed: Map<string, number>
  /** Natural 20s, natural 1s and d20s; nobody, where the file has no faces. */
  naturals: Map<string, { twenties: number; ones: number; rolled: number }>
  /** Heroes whose rolls are in the file under a name matched to them. For
   *  anyone else nothing is known, which is not zero. */
  dealtKnown: ReadonlySet<string>
  /** The same for hit points: nobody, at a table that never changed a hero's
   *  in Foundry. */
  takenKnown: ReadonlySet<string>
  downs: HeroDown[]
  /** Whether a hero going down would show: hit points or death saves are in it. */
  downsKnown: boolean
  toReview: number
  /** Rolls or hit points are missing from the record. */
  atLeast: boolean
}

/** The Foundry names that are the heroes themselves. A pet, a summoned
 *  creature or a beast form belongs to a hero too, but going down as one is
 *  not going down. */
function heroNames(file: RollFile, record: SessionRollsRecord, names: RollNames, heroOf: (label: string) => string | null): { own: Map<string, string>; owners: Map<string, string> } {
  const speakers = speakersAtTable(record.speakers.map((speaker) => ({ speaker })), [])
  const matches = matchNames(file.rolls, speakers, names)
  const byHero = new Map<string, typeof matches>()
  const owners = new Map<string, string>()
  for (const m of matches) {
    const hero = m.owner && m.owner !== DM_OWNER ? heroOf(m.owner) : null
    if (!hero) continue
    byHero.set(hero, [...(byHero.get(hero) ?? []), m])
    owners.set(m.name, hero)
  }
  const own = new Map<string, string>()
  for (const [hero, all] of byHero) {
    const same = all.filter((m) => m.how === 'same' || plainName(m.name) === plainName(hero))
    const close = all.filter((m) => m.how === 'close')
    const chosen = all.filter((m) => m.how === 'chosen')
    const self = [same, close, chosen].find((l) => l.length) ?? []
    if (self === same || self.length === 1) for (const m of self) own.set(m.name, hero)
  }
  // A hero who only lost hit points and never rolled is known by name alone.
  for (const target of new Set([...file.losses, ...file.gains].map((h) => h.target))) {
    const speaker = own.has(target) ? undefined : speakers.find((s) => plainName(s.character) === plainName(target))
    const hero = speaker ? heroOf(speaker.label) : null
    if (hero) own.set(target, hero)
  }
  return { own, owners }
}

export function heroDice(record: SessionRollsRecord, names: RollNames, table: Table): EveningDice {
  const file = readKeptRows(record.csv)
  const heroOf = (label: string): string | null => {
    const voice = table.voiceOf(label)
    return voice.kind === 'hero' ? voice.name : null
  }
  const { own, owners } = heroNames(file, record, names, heroOf)
  const turns = settledTurns(record)

  const dealt = new Map<string, number>()
  const best = new Map<string, number>()
  for (const t of turns) {
    const hero = t.status === 'counted' && t.owner && t.owner !== DM_OWNER ? heroOf(t.owner) : null
    // Damage to one's own side is no score.
    if (!hero || (t.lost.length > 0 && t.lost.every((l) => own.has(l.target)))) continue
    dealt.set(hero, (dealt.get(hero) ?? 0) + t.rolled)
    best.set(hero, Math.max(best.get(hero) ?? 0, t.rolled))
  }

  const healed = new Map<string, number>()
  const naturals: EveningDice['naturals'] = new Map()
  for (const r of file.rolls) {
    if (r.cancelled) continue
    const healer = r.kind === 'healing' ? owners.get(r.who) : undefined
    if (healer) healed.set(healer, (healed.get(healer) ?? 0) + r.total)
    const hero = r.natural === null ? undefined : own.get(r.who)
    if (!hero) continue
    const { twenties, ones, rolled } = naturals.get(hero) ?? { twenties: 0, ones: 0, rolled: 0 }
    naturals.set(hero, { twenties: twenties + Number(r.natural === 20), ones: ones + Number(r.natural === 1), rolled: rolled + 1 })
  }

  const losses = file.losses.filter((l) => own.has(l.target))
  const gains = file.gains.filter((g) => own.has(g.target))
  const taken = new Map<string, number>()
  for (const l of losses) taken.set(own.get(l.target)!, (taken.get(own.get(l.target)!) ?? 0) + l.lost)

  return {
    dealt,
    taken,
    best,
    healed,
    naturals,
    dealtKnown: new Set([...owners.values(), ...dealt.keys()]),
    takenKnown: new Set(losses.length + gains.length > 0 ? own.values() : []),
    downs: timesDown(file, own),
    downsKnown: losses.length + gains.length > 0 || file.rolls.some((r) => own.has(r.who) && isDeathSave(r)),
    toReview: turns.filter((t) => t.status === 'review').length,
    atLeast: file.gaps.length + file.hidden.length + record.warnings.length > 0,
  }
}

const isDeathSave = (r: RollFile['rolls'][number]) => !r.cancelled && (/^death$/i.test(r.note) || /\bdeath sav/i.test(r.card))

function timesDown(file: RollFile, own: ReadonlyMap<string, string>): HeroDown[] {
  const downs: (HeroDown & { seconds: number })[] = []
  const fights = file.rolls.filter((r) => r.kind === 'attack' && !r.cancelled).map((r) => r.seconds)
  const near = (times: readonly number[], at: number, within: number) => times.some((t) => Math.abs(t - at) <= within)
  const placeOf = (at: number): DownPlace => {
    if (near(fights, at, FIGHT_NEAR)) return 'fight'
    return near([...fights, ...file.hidden, ...file.gaps], at, NO_FIGHT_NEAR) ? 'unclear' : 'outside'
  }
  for (const l of file.losses) {
    const hero = own.get(l.target)
    // Already down: being hit there is not going down again.
    if (!hero || !l.toZero || l.from === 0) continue
    const undone = file.gains.some((g) => g.target === l.target && g.to !== null && g.to === l.from && g.seconds >= l.seconds && g.seconds - l.seconds <= SLIP)
    const healed = file.rolls.some((r) => r.kind === 'healing' && r.seconds >= l.seconds && r.seconds - l.seconds <= SLIP)
    downs.push({ id: `down:${l.id}`, hero, place: placeOf(l.seconds), check: undone && !healed, seconds: l.seconds })
  }
  // A table that keeps hit points elsewhere still rolls death saves.
  const last = new Map<string, number>()
  for (const r of file.rolls) {
    const hero = own.get(r.who)
    if (!hero || !isDeathSave(r)) continue
    const known = near(downs.filter((d) => d.hero === hero).map((d) => d.seconds), r.seconds, ONE_DOWN) || r.seconds - (last.get(hero) ?? -Infinity) <= ONE_DOWN
    last.set(hero, r.seconds)
    if (!known) downs.push({ id: `down:${r.id}`, hero, place: placeOf(r.seconds), check: false, seconds: r.seconds })
  }
  return downs.sort((a, b) => a.seconds - b.seconds).map(({ seconds: _, ...down }) => down)
}
