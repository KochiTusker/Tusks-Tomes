// An invented evening at an invented table: what was said, what Foundry
// recorded, and which dice really counted. Everything is drawn from a seed,
// so a test sees the same evening every time. The names are placeholders and
// no line comes from a real session.
//
// `Mess` is how the evening goes wrong. `readLikeAModel` stands in for the AI
// that reads the transcript: it finds the statements this file planted, and
// misses or misplaces some, as a small model does.

import type { TablePart } from '../../../shared/rolls/tableParts'
import type { Cue } from '../../../shared/rolls/clock'

export type Mess = {
  /** Chance of each: an attack rolled twice, a damage roll that didn't count. */
  reroll: number
  extraDamage: number
  /** The stray roll's chat card is deleted. */
  tidiesUp: number
  /** Beyond20 rolls damage with every attack, hit or not. */
  autoDamage: boolean
  /** The DM takes the hit points off in Foundry; how often on a given turn. */
  hitPoints: number
  /** The target dies (loses less than was rolled) or takes half. */
  overkill: number
  /** Somebody says the damage total. */
  spokenTotal: number
  /** Nobody says how many hit, or the transcriber hears another number. */
  unsaid: number
  mistranscribed: number
  /** The AI misses a whole turn, or gives a statement to somebody else. */
  modelMisses: number
  modelMisplaces: number
  /** The DM first says one number of hits, then corrects it. */
  dmCorrects: number
  areaSpells: number
  /** Area spells hit one to three creatures, each with its save in Foundry;
   *  1 always, 0 never (then a spell says nothing about saves). */
  savesRecorded: number
  /** Attacks name the target's armour class. */
  armourKnown: boolean
  hiddenRolls: number
  /** The DM applies damage only after the next player has started. */
  late: number
}

export const TIDY: Mess = {
  reroll: 0, extraDamage: 0, tidiesUp: 0, autoDamage: false, hitPoints: 1, overkill: 0.1, spokenTotal: 0.5, unsaid: 0,
  mistranscribed: 0, modelMisses: 0, modelMisplaces: 0, dmCorrects: 0.05, areaSpells: 0.05, savesRecorded: 0, armourKnown: false, hiddenRolls: 0, late: 0.1,
}
export const ORDINARY: Mess = {
  ...TIDY, reroll: 0.05, extraDamage: 0.05, tidiesUp: 0.3, hitPoints: 0.9, spokenTotal: 0.5, unsaid: 0.05, mistranscribed: 0.03,
  modelMisses: 0.1, modelMisplaces: 0.03, hiddenRolls: 0.03, late: 0.2,
}
export const BAD_NIGHT: Mess = {
  ...ORDINARY, reroll: 0.15, extraDamage: 0.15, hitPoints: 0.6, spokenTotal: 0.3, unsaid: 0.15, mistranscribed: 0.08,
  modelMisses: 0.25, modelMisplaces: 0.1, hiddenRolls: 0.1, late: 0.4,
}

export const DM = 'Dungeon Master (DM)'
const PARTY = [
  { who: 'PC-Alpha', label: 'PC-Alpha (Player-One)', player: 'Player-One' },
  { who: 'Ser PC-Beta', label: 'PC-Beta (Player-Two)', player: 'Player-Two' },
  { who: 'PC-Gamma', label: 'PC-Gamma (Player-Three)', player: 'Player-Three' },
  // Player-Three's summoned creature: only Foundry's user name says whose.
  { who: 'Creature-Kappa', label: 'PC-Gamma (Player-Three)', player: 'Player-Three' },
]
const MONSTERS = ['Monster-One', 'Monster-Two', 'Monster-Three']

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five']
const CHATTER = ['Hang on, where am I standing?', 'Has anybody got the map open?', 'That door was definitely locked.', 'I would like it noted that I warned you.', 'Pass the crisps.', 'Whose go is it?', 'I am looking up what this does.', 'We should have talked to them first.']

type Planted = { at: number; who: string; turn: number; fact: string; number: number; said: string }

export type Evening = {
  csv: string
  cues: Cue[]
  planted: Planted[]
  /** Roll ids of the damage that counted. */
  counted: Set<string>
  /** Transcript time minus Foundry time. */
  offset: number
}

function random(seed: number) {
  let s = (seed * 48271) % 2147483647 || 1
  return () => (s = (s * 48271) % 2147483647) / 2147483647
}

export const COLUMNS = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note,against,result,on_save'

export function evening(seed: number, mess: Mess, turnCount = 40): Evening {
  const r = random(seed)
  const d = (n: number) => 1 + Math.floor(r() * n)
  const chance = (p: number) => r() < p
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]
  const offset = 60 * d(50) + d(59)

  let now = 120
  let id = 0
  const cues: Cue[] = []
  const planted: Planted[] = []
  const counted = new Set<string>()
  const events: { seconds: number; row: Record<string, string | number> }[] = []
  const add = (seconds: number, row: Record<string, string | number>) => {
    const eventId = `e${++id}`
    events.push({ seconds, row: { id: eventId, ...row } })
    return eventId
  }
  const say = (speaker: string, text: string, facts: Omit<Planted, 'at'>[] = []) => {
    cues.push({ at: now + offset, speaker, text })
    for (const f of facts) planted.push({ at: now + offset, ...f })
    now += 2 + d(3)
  }

  for (let turn = 0; turn < turnCount; turn++) {
    now += 15 + d(40)
    for (let i = d(4); i > 0; i--) say(pick([DM, ...PARTY.map((p) => p.label)]), pick(CHATTER))
    const monster = turn % 5 === 4
    const actor = monster ? { who: pick(MONSTERS), label: DM, player: 'Table-GM' } : PARTY[(turn % 5) % 4]
    const target = monster ? pick(PARTY.slice(0, 3)).who : pick(MONSTERS)
    const fact = (kind: string, number: number, said: string) => ({ who: actor.who, turn, fact: kind, number, said })
    const roll = (kind: string, total: number, refersTo = '', note = '', more: Record<string, string | number> = {}) =>
      add(now, { event: 'roll', who: actor.who, player: actor.player, roll: kind, with: 'Weapon', total, refers_to: refersTo, note, ...more })
    const lose = (seconds: number, lost: number, to: number, who = target) =>
      add(seconds, { event: 'damage', player: 'Table-GM', total: lost, target: who, hp_before: to + lost, hp_after: to })

    if (!monster && chance(mess.areaSpells)) {
      say(actor.label, 'I cast the big one, everybody in there makes a save.', [fact('spell', 1, 'everybody in there makes a save')])
      now += d(6)
      const total = 10 + d(25)
      const rolled = roll('damage', total, '', 'Fire')
      counted.add(rolled)
      now += 4
      say(actor.label, `That is ${total} fire damage.`, [fact('damage', total, `${total} fire damage`)])
      if (chance(mess.hitPoints)) MONSTERS.forEach((m, i) => lose(now + 4 + i * 3, i ? Math.floor(total / 2) : total, 60, m))
      now += 12
      continue
    }

    if (!monster && mess.savesRecorded && chance(0.3)) {
      const onSave = chance(0.7) ? 'half' : 'none'
      const dc = 12 + d(5)
      say(actor.label, 'I cast the big one, they need to save.', [fact('spell', 1, 'they need to save')])
      now += d(6)
      const total = 10 + d(25)
      const told: Record<string, string | number> = chance(mess.savesRecorded) ? { against: dc, on_save: onSave } : {}
      const rolled = roll('damage', total, '', 'Fire', told)
      const share = MONSTERS.slice(0, d(3)).map((who) => {
        now += d(3)
        const save = d(20) + 3
        if (told.against) add(now, { event: 'roll', who, player: 'Table-GM', roll: 'save', with: 'DEX', total: save, refers_to: rolled, against: dc })
        return { who, lost: save < dc ? total : onSave === 'half' ? Math.floor(total / 2) : 0 }
      })
      if (share.some((s) => s.lost)) counted.add(rolled)
      now += 4
      const half = Math.floor(total / 2)
      if (chance(mess.spokenTotal)) say(actor.label, `${total} fire damage, ${half} damage on a save.`, [fact('damage', total, `${total} fire damage`), fact('damage', half, `${half} damage on a save`)])
      if (chance(mess.hitPoints)) share.forEach((s, i) => s.lost && lose(now + 4 + i * 3, s.lost, 60, s.who))
      now += 12
      continue
    }

    const attacks = d(monster ? 2 : 4)
    // The players' own target, now and then left over from an earlier turn.
    const armour = mess.armourKnown ? 13 + d(6) : 0
    const shown: Record<string, number> = mess.armourKnown ? { against: chance(0.1) ? 13 + d(6) : armour } : {}
    const toHit = mess.armourKnown ? Array.from({ length: attacks }, () => 7 + d(20)) : []
    const hits = mess.armourKnown ? toHit.filter((n) => n >= armour).length : Math.floor(r() * (attacks + 1))
    const times = attacks === 1 ? 'I attack once' : `I'll attack ${WORDS[attacks]} times`
    if (monster) say(DM, `${actor.who} attacks ${target}, ${WORDS[attacks]} attacks.`, [fact('attacks', attacks, `${WORDS[attacks]} attacks`)])
    else say(actor.label, `${times}.`, [fact('attacks', attacks, times)])

    const strays: string[] = []
    const real: { id: string; total: number }[] = []
    const autoRolled: { id: string; total: number }[] = []
    for (let a = 0; a < attacks; a++) {
      const again = chance(mess.reroll)
      for (let k = again ? 2 : 1; k > 0; k--) {
        now += d(4)
        const attack = roll('attack', k === 1 && mess.armourKnown ? toHit[a] : 7 + d(20), '', '', shown)
        if (k === 2) strays.push(attack)
        if (!mess.autoDamage) continue
        const total = 4 + d(12)
        const dmg = roll('damage', total, attack, 'Slashing')
        if (k === 1 && (!mess.armourKnown || toHit[a] >= armour)) autoRolled.push({ id: dmg, total })
      }
      const total = events.filter((e) => e.row.roll === 'attack').at(-1)!.row.total
      if (chance(0.7)) {
        now += 2
        say(actor.label, `${total} to hit?`)
      }
    }
    now += d(5)
    const heardHits = chance(mess.mistranscribed) ? Math.max(0, hits + (chance(0.5) ? 1 : -1)) : hits
    const words = heardHits === 0 ? 'they all miss' : `${WORDS[heardHits]} of those hit`
    if (!chance(mess.unsaid)) {
      if (chance(mess.dmCorrects) && hits > 0) {
        const first = `${WORDS[hits - 1]} of those hit`
        say(DM, `So ${first}.`, [fact('hits', hits - 1, first)])
      }
      say(DM, `Okay, ${words}.`, [fact('hits', heardHits, words)])
    }
    if (mess.autoDamage) {
      // Which of them hit is anybody's guess; their dice are already rolled.
      real.push(...autoRolled.sort(() => r() - 0.5).slice(0, hits))
    } else {
      for (let h = 0; h < hits; h++) {
        now += d(5)
        const total = 4 + d(12)
        const first = roll('damage', total, '', 'Slashing')
        real.push({ id: first, total })
        if (chance(0.1)) {
          const crit = d(8)
          real.push({ id: roll('damage', crit, first, 'Critical Slashing'), total: crit })
        }
      }
      if (chance(mess.extraDamage)) {
        now += d(4)
        strays.push(roll('damage', 4 + d(12), '', 'Slashing'))
      }
    }
    for (const x of real) counted.add(x.id)
    const total = real.reduce((n, x) => n + x.total, 0)
    now += d(4)
    if (hits && chance(mess.spokenTotal)) say(actor.label, `${total} damage altogether.`, [fact('damage', total, `${total} damage`)])
    for (const stray of strays) if (chance(mess.tidiesUp)) add(now, { event: 'correction', refers_to: stray })
    if (chance(mess.hiddenRolls)) add(now, { event: 'hidden' })
    if (hits && chance(mess.hitPoints)) {
      const at = now + d(8) + (chance(mess.late) ? 45 : 0)
      const kind = r()
      if (kind < mess.overkill / 2) lose(at, Math.max(1, total - d(6)), 0)
      else if (kind < mess.overkill) lose(at, Math.floor(total / 2), 40)
      else if (hits > 1 && chance(0.3) && !mess.autoDamage) real.forEach((x, i) => lose(at + i * 2, x.total, 60 - i))
      else lose(at, total, 50)
    }
    now += d(6)
  }

  events.sort((a, b) => a.seconds - b.seconds)
  const all = [
    { seconds: 0, row: { id: 's-start', event: 'start', player: 'Table-GM', note: '"Tusk session file version 1, foundry, started 2027-01-08 19:00:00 UTC"' } },
    ...events,
  ]
  const sum = events.reduce((n, e) => n + Number(e.row.total ?? 0), 0)
  all.push({ seconds: events.at(-1)!.seconds, row: { id: 's-end', event: 'end', total: sum, note: `${all.length + 1} rows in this file` } as never })
  const csv = [
    COLUMNS,
    ...all.map((e) => {
      const row: Record<string, unknown> = { session: `s-${seed}`, seconds: e.seconds, ...e.row }
      return COLUMNS.split(',').map((c) => String(row[c] ?? '')).join(',')
    }),
  ].join('\r\n')
  return { csv: `\uFEFF${csv}\r\n`, cues, planted, counted, offset }
}

/** What a small model answers about one part, from what was planted in it. */
export function readLikeAModel(e: Evening, part: TablePart, mess: Mess, seed: number): unknown[] {
  const r = random(seed)
  const here = e.planted.flatMap((p) => {
    const line = part.lines.findIndex((l) => l.text.includes(p.said) && p.at >= l.at && p.at - l.at < 60)
    return line >= 0 ? [{ p, line: line + 1 }] : []
  })
  const missed = new Set([...new Set(here.map((h) => h.p.turn))].filter(() => r() < mess.modelMisses))
  return here
    .filter((h) => !missed.has(h.p.turn))
    .map(({ p, line }) => ({
      turn: p.turn,
      who: r() < mess.modelMisplaces ? part.rollers[Math.floor(r() * part.rollers.length)] : p.who,
      fact: p.fact,
      number: p.number,
      line,
      said: p.said,
    }))
}
