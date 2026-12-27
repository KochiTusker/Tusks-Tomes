// An evening's turns as they stand: what the dice, the hit points and the
// words proved (lineUp.ts), and over it what the user settled by hand. Every
// total and every "to review" comes from here, on the server and the page.

import type { Roll } from './rollFile.js'
import { damageThrows } from './turns.js'
import { DM_OWNER, type RollTurn, type SessionRollsRecord, type TableTurn, type TurnDecision } from '../contracts/sessionRolls.js'

export type SettledTurn = RollTurn & {
  /** The user settled it, whatever Tomes made of it. */
  byHand: boolean
  /** The turn the answer was given for: another id than this one's when the
   *  words were since heard at another moment. */
  answeredAs?: string
}

type Evening = Pick<SessionRollsRecord, 'result' | 'offset' | 'decisions'>

const saidId = (who: string, seconds: number, amount: number) => `said|${who}|${Math.round(seconds)}|${amount}`
const readSaidId = (id: string) => {
  const [, who, seconds, amount] = /^said\|(.*)\|(-?\d+)\|(\d+)$/s.exec(id) ?? []
  return who === undefined ? null : { who, seconds: Number(seconds), amount: Number(amount) }
}

/** A turn that is words alone. */
const onlySaid = (id: string, who: string, seconds: number, amount: number, turns: readonly RollTurn[], heard: TableTurn | null): RollTurn => ({
  id,
  who,
  owner: turns.find((t) => t.who === who)?.owner ?? null,
  seconds,
  status: 'review',
  reason: 'only-said',
  rolls: [],
  damageRolls: [],
  rolled: amount,
  dealt: null,
  lost: [],
  targets: [],
  attacks: null,
  hits: null,
  heard,
})

/** Damage a player said aloud that no dice belong to: real dice, or a roll
 *  Foundry never saw. Without a word of damage there is nothing to count, and
 *  a monster's dice are the DM's own business wherever they were rolled. */
function saidTurns({ turns, unmatched }: SessionRollsRecord['result'], offset: number): RollTurn[] {
  const said = new Map<string, RollTurn>()
  for (const heard of unmatched) {
    const amount = heard.facts.filter((f) => f.fact === 'damage' && f.number > 0).at(-1)?.number
    if (!amount) continue
    let seconds = heard.at - offset
    while (said.has(saidId(heard.who, seconds, amount))) seconds += 1
    const id = saidId(heard.who, seconds, amount)
    const turn = onlySaid(id, heard.who, seconds, amount, turns, heard)
    if (turn.owner !== DM_OWNER) said.set(id, turn)
  }
  return [...said.values()]
}

const sameRolls = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i])

/** Another AI, or a recording's own times, can put the same words this far
 *  from where they were. */
const SAME_WORDS_SECONDS = 120

/** Every turn with the user's answers in place. An answer is never dropped
 *  unsaid: if its dice are now part of another turn, that turn is asked about
 *  again (unless the DM's word settles it), and one about words alone stands also when they are not heard again. */
export function settledTurns({ result, offset, decisions = {} }: Evening): SettledTurn[] {
  const said = saidTurns(result, offset)
  const open = new Map(Object.entries(decisions))
  const answers = new Map<RollTurn, TurnDecision & { id: string }>()
  const give = (turn: RollTurn, id: string) => {
    const decision = open.get(id)
    if (!decision || answers.has(turn) || !sameRolls(decision.of, turn.rolls)) return
    answers.set(turn, { ...decision, id })
    open.delete(id)
  }
  for (const t of [...result.turns, ...said]) give(t, t.id)
  // The same words heard at another moment, the closest pair first.
  const pairs = [...open.keys()].flatMap((id) => {
    const words = readSaidId(id)
    return said
      .filter((t) => words?.who === t.who && words.amount === t.rolled)
      .map((turn) => ({ turn, id, apart: Math.abs(words!.seconds - turn.seconds) }))
  })
  for (const { turn, id, apart } of pairs.sort((a, b) => a.apart - b.apart)) if (apart <= SAME_WORDS_SECONDS) give(turn, id)

  const askAgain = new Set<RollTurn>()
  const kept: RollTurn[] = []
  for (const [id, decision] of open) {
    const words = decision.of.length ? null : readSaidId(id)
    const now = result.turns.filter((t) =>
      words
        ? t.who === words.who && Math.abs(t.seconds - words.seconds) <= SAME_WORDS_SECONDS && t.heard?.facts.some((f) => f.fact === 'damage' && f.number === words.amount)
        : t.rolls.some((r) => decision.of.includes(r)),
    )
    now.forEach((t) => t.reason !== 'dm-said' && askAgain.add(t))
    if (!words || now.length || !decision.rolled) continue
    const turn = onlySaid(id, words.who, words.seconds, words.amount, result.turns, null)
    kept.push(turn)
    answers.set(turn, { ...decision, id })
  }

  // Hit points are lost once, so they are credited once: first to the turns
  // they are known to belong to, then to an answer that is exactly them.
  const all = [...result.turns, ...said, ...kept].sort((a, b) => a.seconds - b.seconds)
  const asBefore = (t: RollTurn) => t.status === 'counted' && (answers.has(t) ? answers.get(t)!.rolled === t.rolled : !askAgain.has(t))
  const credited = new Set(all.flatMap((t) => (asBefore(t) && t.dealt !== null ? t.lost.map((l) => l.id) : [])))
  return all.map((t): SettledTurn => {
    const answer = answers.get(t)
    if (!answer) return askAgain.has(t) ? { ...t, status: 'review', reason: 'settled-before', byHand: false } : { ...t, byHand: false }
    const { damageRolls, rolled } = answer
    const own = t.lost.filter((l) => !credited.has(l.id))
    const exact = own.reduce((n, l) => n + l.lost, 0) === rolled
    if (!asBefore(t) && exact) own.forEach((l) => credited.add(l.id))
    return { ...t, status: 'counted', damageRolls, rolled, dealt: asBefore(t) ? t.dealt : exact ? rolled : null, byHand: true, answeredAs: answer.id }
  })
}

/** Damage per owner from the turns that counted, and what is still open. */
export type OwnerTotal = {
  owner: string
  counted: number
  rolled: number
  /** Hit points really lost, where Foundry shows them. */
  dealt: number
  review: number
}

export function totalsByOwner(turns: readonly RollTurn[]): OwnerTotal[] {
  const totals = new Map<string, OwnerTotal>()
  for (const t of turns) {
    const owner = t.owner ?? t.who
    const row = totals.get(owner) ?? { owner, counted: 0, rolled: 0, dealt: 0, review: 0 }
    if (t.status === 'review') row.review += 1
    else {
      row.counted += 1
      row.rolled += t.rolled
      row.dealt += t.dealt ?? 0
    }
    totals.set(owner, row)
  }
  return [...totals.values()].sort((a, b) => Number(a.owner === DM_OWNER) - Number(b.owner === DM_OWNER) || b.rolled - a.rolled)
}

/** The players' best moments: their biggest single hit that counted, and who
 *  rolled a natural 20 to hit. Nothing here is ever about the DM's dice. */
export function worthAMention(turns: readonly RollTurn[], rollOf: ReadonlyMap<string, Roll>) {
  const rollsOf = (ids: readonly string[]) => ids.flatMap((id) => rollOf.get(id) ?? [])
  const players = turns.filter((t) => t.owner !== DM_OWNER)
  let biggest: { turn: RollTurn; card: string; total: number } | null = null
  const twenties = new Map<string, number>()
  for (const t of players) {
    const owner = t.owner ?? t.who
    const count = rollsOf(t.rolls).filter((r) => r.kind === 'attack' && r.natural === 20).length
    if (count) twenties.set(owner, (twenties.get(owner) ?? 0) + count)
    if (t.status === 'review' || !t.damageRolls) continue
    for (const hit of damageThrows(rollsOf(t.damageRolls))) {
      if (hit.total > (biggest?.total ?? 0)) biggest = { turn: t, card: hit.rolls[0].card, total: hit.total }
    }
  }
  return { biggest, twenties: [...twenties].map(([owner, count]) => ({ owner, count })) }
}
