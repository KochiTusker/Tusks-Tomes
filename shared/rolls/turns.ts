// Dice as turns: one character's attack rolls and the damage that follows.
//
// At the table a player says how many times they attack, rolls to hit for all
// of them, hears which hit, then rolls damage for only those. So the dice of
// one turn are that character's rolls in a row, with no other side's attacks
// between them. The saves against them are other creatures' rolls, tied to
// the spell's card.

import type { Roll } from './rollFile.js'

/** One hit's damage: the dice of one chat card, whatever their damage types. */
export type DamageThrow = { rolls: Roll[]; total: number }

export type DiceTurn = {
  who: string
  start: number
  end: number
  rolls: Roll[]
  attacks: Roll[]
  damage: DamageThrow[]
  /** Creatures save against it, instead of being rolled to hit. */
  spell: boolean
  /** The saving throws made against its damage, where Foundry links them. */
  saves: Roll[]
}

/** A character who has not rolled for this long is on a new turn. */
const TURN_GAP_SECONDS = 90

/** The same card, or, in a file that does not say, the same second, weapon
 *  and character but another damage type. */
function sameThrow(hit: DamageThrow, roll: Roll): boolean {
  const first = hit.rolls[0]
  if (first.cardId === roll.cardId) return true
  const untold = first.cardId === first.id && roll.cardId === roll.id
  return untold && first.seconds === roll.seconds && first.card === roll.card && hit.rolls.every((r) => r.note !== roll.note)
}

function addDamage(damage: DamageThrow[], roll: Roll): void {
  const hit = damage.find((d) => sameThrow(d, roll))
  if (hit) {
    hit.rolls.push(roll)
    hit.total += roll.total
  } else damage.push({ rolls: [roll], total: roll.total })
}

/** The damage among one turn's rolls, hit by hit. */
export function damageThrows(rolls: readonly Roll[]): DamageThrow[] {
  const damage: DamageThrow[] = []
  for (const roll of rolls) if (roll.kind === 'damage') addDamage(damage, roll)
  return damage
}

/** A save without a link belongs to a spell this close with its number. */
const SAVE_SECONDS = 60

/** Whose damage a save is about. A CON save without a link may as well be to
 *  keep concentration. */
function savedAgainst(save: Roll, turns: readonly DiceTurn[]): DiceTurn | undefined {
  if (save.cardId !== save.id) return turns.find((t) => t.rolls.some((r) => r.id === save.cardId || r.cardId === save.cardId))
  if (save.against === null || save.card === 'CON') return undefined
  const apart = (t: DiceTurn) => Math.abs(t.start - save.seconds)
  return turns
    .filter((t) => t.spell && apart(t) <= SAVE_SECONDS && t.damage[0].rolls.some((r) => r.against === save.against))
    .sort((a, b) => apart(a) - apart(b))[0]
}

export function diceTurns(rolls: readonly Roll[], ownerOf: (who: string) => string): DiceTurn[] {
  const attackCards = new Set(rolls.flatMap((r) => (r.kind === 'attack' ? [r.cardId] : [])))
  const savedCards = new Set(rolls.flatMap((r) => (r.kind === 'save' && r.cardId !== r.id ? [r.cardId] : [])))
  const bySave = (r: Roll) => r.kind === 'damage' && !attackCards.has(r.cardId) && (r.onSave !== null || savedCards.has(r.cardId))
  const turns: DiceTurn[] = []
  const open = new Map<string, DiceTurn>()
  for (const roll of rolls) {
    if (roll.cancelled || (roll.kind !== 'attack' && roll.kind !== 'damage')) continue
    let turn = open.get(roll.who)
    const others = turn && turns.slice(turns.indexOf(turn) + 1).some((t) => t.attacks.length && ownerOf(t.who) !== ownerOf(roll.who))
    // Such a spell is a go of its own, whatever else its caster does.
    const apart = turn && (turn.spell || bySave(roll)) && !(turn.damage[0] && sameThrow(turn.damage[0], roll))
    const isNew = !turn || apart || roll.seconds - turn.end > TURN_GAP_SECONDS || (roll.kind === 'attack' && turn.damage.length > 0 && others)
    if (!turn || isNew) {
      turn = { who: roll.who, start: roll.seconds, end: roll.seconds, rolls: [], attacks: [], damage: [], spell: bySave(roll), saves: [] }
      open.set(roll.who, turn)
      turns.push(turn)
    }
    turn.end = roll.seconds
    turn.rolls.push(roll)
    if (roll.kind === 'attack') turn.attacks.push(roll)
    else addDamage(turn.damage, roll)
  }
  for (const roll of rolls) if (roll.kind === 'save' && !roll.cancelled) savedAgainst(roll, turns)?.saves.push(roll)
  return turns
}

/** The dice roll damage with every attack, hit or not (a Beyond20 setting).
 *  Much more is then left for a person to settle, so the user is told. */
export function rollsDamageByItself(rolls: readonly Roll[]): boolean {
  const attacks = new Set(rolls.flatMap((r) => (r.kind === 'attack' ? [r.cardId] : [])))
  const damage = rolls.filter((r) => r.kind === 'damage')
  return attacks.size >= 5 && damage.filter((r) => attacks.has(r.cardId)).length > damage.length / 2
}
