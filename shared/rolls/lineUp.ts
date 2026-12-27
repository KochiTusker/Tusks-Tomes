// Which dice counted.
//
// Three things are known about a turn, each from its own source: the dice in
// Foundry, the hit points Foundry took off, and what was said at the table.
// A turn is counted only when two of them agree exactly. Everything else is
// kept for a person to look at; nothing here picks the likelier answer.

import { DM_OWNER, type LinedUpRolls, type RollTurn, type TableTurn, type TurnReason } from '../contracts/sessionRolls.js'
import { settled } from './askTable.js'
import { madeIt, type HitPointLoss, type RollFile } from './rollFile.js'
import { diceTurns, type DamageThrow, type DiceTurn } from './turns.js'

export type LineUpInput = {
  file: RollFile
  /** Empty when the transcript was not read: the dice and hit points alone. */
  heard: readonly TableTurn[]
  offset: number
  /** Foundry name → owner. */
  owners: ReadonlyMap<string, string>
  dm: string | null
}

/** Hit points come off within this long of the damage roll. */
const APPLY_SECONDS = 150
/** More damage throws than this in one turn are not taken apart. */
const MAX_THROWS = 10

const totalOf = (hits: readonly DamageThrow[]) => hits.reduce((n, d) => n + d.total, 0)

// ── What was said, next to whose dice ──────────────────────────────────────

/** The best pairing that keeps both lists in order, as when two texts are
 *  compared line by line. */
function pairInOrder(heard: readonly TableTurn[], turns: readonly DiceTurn[], input: LineUpInput): Map<DiceTurn, TableTurn> {
  const SKIP = -2
  const ownerOf = (who: string) => input.owners.get(who) ?? who
  const score = (t: TableTurn, d: DiceTurn): number => {
    if (ownerOf(t.who) !== ownerOf(d.who)) return -Infinity
    const apart = Math.max(0, d.start + input.offset - t.at - 30, t.at - (d.end + input.offset) - 30)
    if (apart > 180) return -Infinity
    const { attacks, hits } = settled(t, input.dm)
    let s = 3 - apart / 45 - (t.who === d.who ? 0 : 2)
    if (attacks !== null && attacks === d.attacks.length) s += 2
    if (hits !== null && hits === d.damage.length) s += 1
    const said = t.facts.filter((f) => f.fact === 'damage').map((f) => f.number)
    if (said.some((n) => n === totalOf(d.damage) || d.damage.some((x) => x.total === n))) s += 4
    return s
  }
  const S = Array.from({ length: heard.length + 1 }, (_, i) =>
    Array.from({ length: turns.length + 1 }, (_, j) => (i + j) * SKIP),
  )
  for (let i = 1; i <= heard.length; i++) {
    for (let j = 1; j <= turns.length; j++) {
      S[i][j] = Math.max(S[i - 1][j - 1] + score(heard[i - 1], turns[j - 1]), S[i - 1][j] + SKIP, S[i][j - 1] + SKIP)
    }
  }
  const pairs = new Map<DiceTurn, TableTurn>()
  for (let i = heard.length, j = turns.length; i > 0 && j > 0; ) {
    if (S[i][j] === S[i - 1][j] + SKIP) i--
    else if (S[i][j] === S[i][j - 1] + SKIP) j--
    else pairs.set(turns[--j], heard[--i])
  }
  return pairs
}

// ── Dice against hit points and spoken totals ──────────────────────────────

/** Every choice of `count` throws (any number when null). */
function choices(damage: readonly DamageThrow[], count: number | null): DamageThrow[][] {
  if (damage.length > MAX_THROWS) return count === null || count === damage.length ? [[...damage]] : []
  const out: DamageThrow[][] = []
  for (let mask = 1; mask < 1 << damage.length; mask++) {
    const pick = damage.filter((_, i) => mask & (1 << i))
    if (count === null || pick.length === count) out.push(pick)
  }
  return out
}

/** The losses these throws account for to the last point, whether they were
 *  taken off in one go, hit by hit, or from several creatures. */
function exactLosses(hits: readonly DamageThrow[], losses: readonly HitPointLoss[]): HitPointLoss[] | null {
  if (!hits.length) return []
  const [first, ...rest] = losses
  if (!first) return null
  for (const group of choices(hits, null)) {
    if (totalOf(group) !== first.lost) continue
    const others = exactLosses(hits.filter((h) => !group.includes(h)), rest)
    if (others) return [first, ...others]
  }
  return exactLosses(hits, rest)
}

const halfOf = (n: number) => Math.floor(n / 2)

/** One damage roll that creatures save against, instead of attack rolls. */
function isSaved(turn: DiceTurn, heard: TableTurn | null): boolean {
  if (turn.damage.length !== 1 || turn.attacks.length) return false
  const known = turn.saves.length > 0 || turn.damage[0].rolls.some((r) => r.against !== null || r.onSave !== null)
  return known || !!heard?.facts.some((f) => f.fact === 'spell')
}

const onSaveOf = (hit: DamageThrow) => hit.rolls.find((r) => r.onSave)?.onSave ?? null

/** What a creature can lose, by whether it saved (null: not known). Evasion
 *  and resistance take half off either way, so a failed save can cost half and
 *  one that was made a quarter, or nothing. */
function shares(hit: DamageThrow, made: boolean | null): number[] {
  const onSave = onSaveOf(hit)
  const half = halfOf(hit.total)
  if (made === false || onSave === 'full') return [hit.total, half]
  const saved = onSave === 'none' ? [] : [half, halfOf(half)]
  return made ? saved : [hit.total, ...saved]
}

/** The losses that the saves in Foundry explain, one creature at a time: a
 *  loss needs a save by a creature of that name, with that outcome. */
function savedLosses(turn: DiceTurn, losses: readonly HitPointLoss[]): HitPointLoss[] | null {
  if (turn.damage.length !== 1 || turn.attacks.length) return null
  const [hit] = turn.damage
  const open = [...turn.saves]
  const take = (fits: (l: HitPointLoss, share: number) => boolean) =>
    losses.filter((l) => {
      const i = open.findIndex((s) => s.who === l.target && shares(hit, madeIt(s)).some((n) => fits(l, n)))
      return i >= 0 && open.splice(i, 1).length > 0
    })
  const exact = take((l, share) => l.lost === share)
  // A creature brought to zero loses only what it had left.
  const last = exact.length ? take((l, share) => l.toZero && l.lost < share) : []
  return exact.length ? losses.filter((l) => exact.includes(l) || last.includes(l)) : null
}

/** One roll against several creatures: each loses all of it or half. */
function areaLosses(turn: DiceTurn, losses: readonly HitPointLoss[]): HitPointLoss[] | null {
  if (turn.damage.length !== 1 || turn.attacks.length) return null
  const [hit] = turn.damage
  const half = halfOf(hit.total)
  const own = losses.filter((l) => l.lost === hit.total || l.lost === half || (l.toZero && l.lost < hit.total))
  const exact = own.some((l) => l.lost === hit.total) || own.filter((l) => l.lost === half).length > 1
  return own.length > 1 && exact && new Set(own.map((l) => l.target)).size === own.length ? own : null
}

type Verdict = {
  status: RollTurn['status']
  reason: TurnReason
  counted: DamageThrow[] | null
  rolled: number
  losses: HitPointLoss[] | null
}

/** One answer, or none when two choices give different totals. */
function onlyTotal(found: readonly DamageThrow[][]): { hits: DamageThrow[] | null; total: number } | null {
  if (!found.length || found.some((f) => totalOf(f) !== totalOf(found[0]))) return null
  return { hits: found.length === 1 ? found[0] : null, total: totalOf(found[0]) }
}

/** The turn's damage as it was said. `total`: what it can add up to, by the
 *  DM's words where the DM gave any. Empty when the numbers cannot all stand
 *  ("thirteen, no, fifteen"), which only a person can settle. */
function damageSaid(heard: TableTurn | null, hits: number | null, dm: string | null, all: number, saved: boolean) {
  const spoken = heard?.facts.filter((f) => f.fact === 'damage') ?? []
  // "Twenty-eight, so fourteen if you saved" is one amount, not two.
  const halved = saved || spoken.some((f) => f.number === all) ? halfOf(all) : null
  const facts = spoken.map((f) => (f.number === halved ? { ...f, number: all } : f))
  const byDm = dm === null ? [] : facts.filter((f) => f.by === dm)
  const numbers = (byDm.length ? byDm : facts).map((f) => f.number)
  const total = new Set<number>()
  if (numbers.length) {
    const last = numbers.at(-1)!
    const sum = numbers.reduce((a, b) => a + b, 0)
    // Said once, or said again.
    if (numbers.every((n) => n === last)) total.add(last)
    // Each hit's own, or each hit's own and then the total.
    if (numbers.length === hits) total.add(sum)
    if (numbers.length > 2 && sum - last === last) total.add(last)
  }
  return { any: new Set(facts.map((f) => f.number)), total }
}

type Evidence = {
  turn: DiceTurn
  heard: TableTurn | null
  dm: string | null
  /** Losses that could be this turn's. */
  losses: readonly HitPointLoss[]
  /** Those no other turn explains as well. */
  provable: readonly HitPointLoss[]
  /** Foundry would have shown it if anything had been lost just then. */
  lossesShown: boolean
  /** A roll Foundry could not name, by the same character at the time. */
  unnamedRoll: boolean
}

function judge({ turn, heard, dm, losses, provable, lossesShown, unnamedRoll }: Evidence): Verdict {
  const { damage } = turn
  const all = totalOf(damage)
  const review = (reason: TurnReason): Verdict => ({ status: 'review', reason, counted: [], rolled: all, losses: null })
  const count = (reason: TurnReason, hits: DamageThrow[] | null, rolled: number, own: HitPointLoss[] | null): Verdict => ({
    status: 'counted', reason, counted: hits, rolled, losses: own,
  })
  const said = heard ? settled(heard, dm) : { attacks: null, hits: null }
  const saved = isSaved(turn, heard) ? damage[0] : null
  // "Two of them fail" is still one roll of damage.
  if (saved && said.hits !== null && said.hits > 1) said.hits = 1
  const outcomes = turn.attacks.map(madeIt)
  /** How many attacks beat the target's armour class, if Foundry knows. */
  const beaten = outcomes.length && !outcomes.includes(null) ? outcomes.filter(Boolean).length : null

  if (!damage.length) {
    // Any word of a hit or of damage means dice are missing, not that there were none.
    const heardAHit = said.hits !== 0 && heard?.facts.some((f) => f.number > 0 && f.fact !== 'attacks' && f.fact !== 'miss')
    const beat = said.hits === null && !!beaten
    return losses.length || heardAHit || beat || unnamedRoll ? review('damage-not-rolled') : count('no-damage-rolled', [], 0, [])
  }

  const spoken = damageSaid(heard, said.hits, dm, all, !!saved)
  const damageWasSaid = spoken.any.size > 0
  // A total said aloud that fits some of the dice, but not these ones.
  const saidOtherwise = (hits: readonly DamageThrow[]) => {
    const fits = spoken.total.size ? spoken.total : spoken.any
    return damageWasSaid && !fits.has(totalOf(hits)) && choices(damage, null).some((c) => fits.has(totalOf(c)) || spoken.any.has(totalOf(c)))
  }

  // Damage that came with each attack, hit or not (Beyond20 can do that). Then
  // the number of damage rolls says nothing about how many hit.
  const byItself = damage.every((d) => turn.attacks.some((a) => a.cardId === d.rolls[0].cardId))

  const unhurt = lossesShown && !losses.length
  const nothingLost = unhurt && !damageWasSaid
  const made = turn.saves.map(madeIt)
  if (saved && !losses.length && made.length && made.every((m) => m) && onSaveOf(saved) === 'none') {
    // Everybody it was aimed at, or nobody lost anything.
    const aimed = turn.rolls.flatMap((r) => r.targets)
    if (unhurt || (aimed.length && aimed.every((who) => turn.saves.some((s) => s.who === who)))) return count('all-saved', [], 0, [])
  }
  if (saved && unhurt) {
    // The amount of a spell is said before anybody saves, so hearing it does
    // not mean that somebody took it. All may have saved, or have Evasion.
    if (!made.includes(false)) return review(damageWasSaid ? 'disagree' : 'nothing-confirms')
  }

  if (said.hits === 0) {
    return byItself && nothingLost ? count('said-missed', [], 0, []) : review('disagree')
  }

  // Shield or the like, and not a word after it: did it still hit? Only the
  // hit points can tell.
  const answered = (heard?.facts ?? []).filter((f) => ['hits', 'hit', 'miss', 'damage'].includes(f.fact)).at(-1)
  const reaction = heard?.facts.filter((f) => f.fact === 'reaction').at(-1)
  const leftOpen = !!reaction && (!answered || answered.at < reaction.at)

  // The hit points are the DM's own last word: these dice were applied.
  const oneHalf = saved && provable.find((l) => shares(saved, null).includes(l.lost))
  const area = savedLosses(turn, provable) ?? areaLosses(turn, provable) ?? (oneHalf && !turn.saves.length ? [oneHalf] : null)
  const whole = area ?? exactLosses(damage, provable)
  if (whole) {
    // Several losses can add up by chance, so then nothing said may differ.
    const fewerHit = !area && whole.length > 1 && said.hits !== null && said.hits < damage.length
    return fewerHit || saidOtherwise(damage) ? review('disagree') : count('hit-points', damage, all, whole)
  }

  if (said.hits !== null && said.hits < damage.length) {
    const found = choices(damage, said.hits).filter((c) => exactLosses(c, provable))
    const one = onlyTotal(found)
    if (one && !saidOtherwise(found[0])) return count('hit-points', one.hits, one.total, exactLosses(found[0], provable))
    if (found.length) return review('unclear')
  }

  if (said.hits === null) {
    // Nobody said how many hit, but a total said aloud is also what was lost.
    const found = choices(damage, null).filter((c) => spoken.total.has(totalOf(c)) && exactLosses(c, provable))
    const one = onlyTotal(found)
    if (one) return count('hit-points', one.hits, one.total, exactLosses(found[0], provable))
    // Damage comes with every attack: those that beat the armour class are
    // the ones that hit, if that is also what was lost.
    const hit = damage.filter((d) => turn.attacks.some((a) => a.cardId === d.rolls[0].cardId && madeIt(a)))
    const lost = byItself && beaten && !damageWasSaid ? exactLosses(hit, provable) : null
    if (lost) return count('hit-points', hit, totalOf(hit), lost)
    if (byItself && beaten === 0 && nothingLost) return count('missed-armour', [], 0, [])
  }

  if (leftOpen) return review('reaction')

  // Said aloud: one number for the turn, or each hit's own.
  const contradicted = losses.length > 0 && !losses.some((l) => l.toZero || l.lost === Math.floor(all / 2))
  if (!contradicted) {
    const found = choices(damage, said.hits ?? damage.length).filter((c) => spoken.total.has(totalOf(c)))
    const one = onlyTotal(found)
    if (one) return count('said-total', one.hits, one.total, null)
    if (found.length) return review('unclear')
  }

  // Somebody failed, or saved for half by an ability that Evasion is not for.
  const took = turn.saves.some((s) => madeIt(s) === false || (madeIt(s) && s.card !== 'DEX' && saved && onSaveOf(saved) === 'half'))
  if (saved && took && !contradicted && !damageWasSaid) return count('saving-throws', damage, all, null)
  if (said.hits === null && !byItself && !unhurt && beaten === damage.length && !contradicted && !damageWasSaid) return count('beat-armour', damage, all, null)

  if (said.hits === null) return review(damageWasSaid ? 'disagree' : 'nothing-confirms')
  if (contradicted || damageWasSaid || said.hits !== damage.length) return review('disagree')
  if (said.attacks !== null && turn.attacks.length > 0 && said.attacks !== turn.attacks.length) return review('disagree')
  return byItself ? review('nothing-confirms') : count('said-hits', damage, all, null)
}

/** A monster's turn that did not add up. The DM may roll in private, again or
 *  somewhere else, so what the DM said it did stands, and dice that are not
 *  in Foundry are nothing to ask about. `losses`: hit points that only this
 *  turn can have cost, dice or none. */
function dmsWord(verdict: Verdict, heard: TableTurn | null, dm: string | null, losses: HitPointLoss[]): Verdict {
  const own = heard && dm !== null ? { ...heard, facts: heard.facts.filter((f) => f.by === dm) } : null
  const said = [...damageSaid(own, own && settled(own, dm).hits, dm, 0, false).total]
  if (said.length === 1) return { status: 'counted', reason: 'dm-said', counted: null, rolled: said[0], losses: null }
  return verdict.reason === 'damage-not-rolled' ? { status: 'counted', reason: 'no-damage-rolled', counted: [], rolled: 0, losses: losses.length ? losses : null } : verdict
}

// ── The evening ────────────────────────────────────────────────────────────

/** Whether a loss could be this turn's: after its first damage roll, before
 *  its owner's next go, aimed where it was aimed if Foundry said so. */
function couldBe(l: HitPointLoss, turn: DiceTurn, next: DiceTurn | undefined): boolean {
  const from = turn.damage[0]?.rolls[0].seconds ?? turn.start
  if (l.seconds < from || l.seconds >= Math.min(turn.end + APPLY_SECONDS, next?.start ?? Infinity) || l.target === turn.who) return false
  const aimed = turn.rolls.flatMap((r) => r.targets)
  return !aimed.length || aimed.includes(l.target)
}

export function lineUp(input: LineUpInput): LinedUpRolls {
  const { file, owners, dm } = input
  const turns = diceTurns(file.rolls, (who) => owners.get(who) ?? who)
  const pairs = pairInOrder(input.heard, turns, input)
  const next = new Map(turns.map((t) => [t, turns.find((o) => o.who === t.who && o.start > t.end)]))

  const used = new Set<string>()
  const own = new Map<DiceTurn, readonly HitPointLoss[]>()
  const claim = (t: DiceTurn, losses: readonly HitPointLoss[]) => {
    own.set(t, losses)
    for (const l of losses) used.add(l.id)
  }
  const open = (t: DiceTurn) => file.losses.filter((l) => !used.has(l.id) && couldBe(l, t, next.get(t)))
  // A loss that another turn's dice explain just as well proves nothing about
  // this one, until that turn has its own.
  const hasRival = (l: HitPointLoss, turn: DiceTurn) =>
    turns.some((o) => o !== turn && o.damage.length > 0 && !own.has(o) && couldBe(l, o, next.get(o)) && choices(o.damage, null).some((c) => totalOf(c) === l.lost))
  const provable = (t: DiceTurn) => open(t).filter((l) => !hasRival(l, t))

  // Losses that match some turn's dice exactly belong to that turn, so they
  // are settled first and cannot muddy a neighbour's. Each one settled can
  // free another, so this goes round until nothing changes.
  for (let before = -1; before !== own.size; ) {
    before = own.size
    for (const t of turns) {
      if (!t.damage.length || own.has(t)) continue
      const losses = provable(t)
      const exact = savedLosses(t, losses) ?? (areaLosses(t, losses) ? null : exactLosses(t.damage, losses))
      if (exact) claim(t, exact)
    }
  }
  // Whether this table takes hit points off in Foundry at all: only then does
  // "nothing was lost" mean that nothing hit.
  const withDamage = turns.filter((t) => t.damage.length)
  const applied = withDamage.filter((t) => own.has(t) || choices(t.damage, null).some((c) => exactLosses(c, open(t)))).length
  const hitPointsSeen = applied >= 3 && applied >= withDamage.length * 0.2
  // A gap row says hit points changed unseen some time before it.
  const unseen = (t: DiceTurn) => file.gaps.some((g) => g >= t.start && !file.losses.some((l) => l.seconds > t.start && l.seconds < g))

  const near = (times: readonly number[], t: DiceTurn) => times.some((s) => s >= t.start - 5 && s <= t.end + APPLY_SECONDS)
  const out: RollTurn[] = turns.map((t, i) => {
    const heard = pairs.get(t) ?? null
    // Unclaimed losses go to the last turn before them.
    const until = turns.slice(i + 1).find((o) => o.start > t.end)?.start ?? Infinity
    const claimed = own.get(t)
    const losses = claimed ?? open(t).filter((l) => t.damage.length > 0 || l.seconds < until)
    const unnamed = file.rolls.flatMap((r) => (r.kind === 'unknown' && r.who === t.who && r.seconds < (next.get(t)?.start ?? Infinity) ? [r.seconds] : []))
    let verdict = judge({
      turn: t, heard, dm, losses,
      provable: claimed ?? provable(t),
      lossesShown: hitPointsSeen && !unseen(t),
      unnamedRoll: near(unnamed, t),
    })
    if (verdict.status === 'review' && verdict.reason !== 'reaction' && owners.get(t.who) === DM_OWNER) {
      const mayBeOthers = (l: HitPointLoss) => turns.some((o) => o !== t && o.damage.length > 0 && !own.has(o) && couldBe(l, o, next.get(o)))
      const aimed = new Set(t.rolls.flatMap((r) => r.targets))
      verdict = dmsWord(verdict, heard, dm, losses.filter((l) => aimed.has(l.target) && !mayBeOthers(l)))
    }
    if (verdict.reason === 'damage-not-rolled' && near(file.hidden, t)) verdict = { ...verdict, reason: 'hidden-roll' }
    if (verdict.losses?.length) claim(t, verdict.losses)
    const said = heard ? settled(heard, dm) : { attacks: null, hits: null }
    return {
      id: t.rolls[0].id,
      who: t.who,
      owner: owners.get(t.who) ?? null,
      seconds: t.start,
      status: verdict.status,
      reason: verdict.reason,
      rolls: t.rolls.map((r) => r.id),
      damageRolls: verdict.counted?.flatMap((d) => d.rolls.map((r) => r.id)) ?? null,
      rolled: verdict.rolled,
      dealt: verdict.losses ? verdict.losses.reduce((n, l) => n + l.lost, 0) : null,
      lost: (verdict.losses ?? losses).map(({ id, target, lost }) => ({ id, target, lost })),
      targets: [...new Set([...t.rolls.flatMap((r) => r.targets), ...(verdict.losses ?? []).map((l) => l.target)])],
      attacks: said.attacks,
      hits: said.hits,
      heard,
    }
  })
  const paired = new Set(pairs.values())
  return {
    turns: out,
    unmatched: input.heard.filter((t) => !paired.has(t)),
    loose: file.rolls.flatMap((r): LinedUpRolls['loose'] => {
      if (r.cancelled) return [{ id: r.id, why: 'cancelled' }]
      return r.kind === 'attack' || r.kind === 'damage' ? [] : [{ id: r.id, why: r.kind }]
    }),
  }
}
