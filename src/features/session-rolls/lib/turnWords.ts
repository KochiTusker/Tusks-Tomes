// What the review screen says about a turn, in the words of the table.

import { DM_OWNER, type TurnReason } from '@shared/contracts/sessionRolls'
import { characterIn } from '@shared/speakers/label'
import type { SettledTurn } from '@shared/rolls/settledTurns'
import type { Roll } from '@shared/rolls/rollFile'
import { damageThrows, type DamageThrow } from '@shared/rolls/turns'

/** Somebody at the table as the page names them: the character, and the player
 *  too only when Settings keeps players' names in. */
export const ownerName = (owner: string, playerNames: boolean): string =>
  owner === DM_OWNER ? 'The DM' : playerNames ? owner : characterIn(owner)

/** Why a turn counted, or why it is open. No number to beat is ever named. */
export const WHY: Record<TurnReason, string> = {
  'hit-points': 'The hit points lost match these dice.',
  'said-total': 'The total said aloud matches these dice.',
  'said-hits': 'As many hits were heard as damage was rolled.',
  'saving-throws': 'The saving throws show that it did damage.',
  'all-saved': 'Everybody saved, and nobody lost hit points.',
  'beat-armour': 'The attacks were high enough to hit.',
  'missed-armour': 'No attack was high enough to hit.',
  'dm-said': 'The DM said how much it was.',
  'said-missed': 'The DM said that it missed.',
  'no-damage-rolled': 'It adds nothing to the damage rolled.',
  'nothing-confirms': 'Nothing said or lost shows whether this counted.',
  disagree: 'What was said and what Foundry shows do not agree.',
  reaction: 'Somebody used a reaction, and nothing shows how it ended.',
  unclear: 'More than one choice of dice fits.',
  'damage-not-rolled': 'It seems to have hit, but there is no damage roll in the file.',
  'hidden-roll': 'It seems to have hit, but there is no damage roll in the file.',
  'only-said': 'Damage was said aloud, but no dice belong to it.',
  'settled-before': 'You settled some of these dice before, when they were another turn. Please look again.',
}

/** "18, 12 and 23" */
export const inWords = (items: readonly (string | number)[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

export type TurnFacts = {
  title: string
  /** Against whom. Empty when Foundry didn't say. */
  against: string
  toHit: string
  /** Empty where the DM's word was taken instead of any dice. */
  damage: DamageThrow[]
  lost: string
  said: { by: string | null; text: string }[]
}

export function factsOf(turn: SettledTurn, rollOf: ReadonlyMap<string, Roll>): TurnFacts {
  const rolls = turn.rolls.flatMap((id) => rollOf.get(id) ?? [])
  const attacks = rolls.filter((r) => r.kind === 'attack')
  const cards = [...new Set(rolls.map((r) => r.card).filter(Boolean))]
  const quotes = new Map((turn.heard?.facts ?? []).map((f) => [`${f.at}|${f.said}`, { by: f.by, text: f.said }]))
  return {
    title: [turn.who, inWords(cards)].filter(Boolean).join(', '),
    against: inWords(turn.targets),
    toHit: inWords(attacks.map((r) => r.total)),
    damage: turn.reason === 'dm-said' ? [] : damageThrows(rolls),
    lost: turn.lost.map((l) => `${l.target || 'Somebody'} lost ${l.lost} hit points.`).join(' '),
    said: [...quotes.values()],
  }
}

/** An amount to start from where no dice were rolled, and where it is from. */
export function guessOf(turn: SettledTurn): { amount: number | null; from: string } {
  if (turn.byHand) return { amount: turn.rolled, from: 'Your own answer.' }
  const said = turn.heard?.facts.filter((f) => f.fact === 'damage').at(-1)
  if (said) return { amount: said.number, from: "Filled in from what was said. Change it if it's wrong." }
  const lost = turn.lost.reduce((n, l) => n + l.lost, 0)
  if (lost) return { amount: lost, from: "Filled in from the hit points lost. Change it if it's wrong." }
  return { amount: null, from: 'Type an amount if some damage did count.' }
}
