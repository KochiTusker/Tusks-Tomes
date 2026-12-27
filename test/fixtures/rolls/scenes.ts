// Four short fights at an invented table, written by hand the way people
// talk: interrupted, corrected, half-said. Unlike the drawn evenings in
// `table.ts` the wording is free, so these are what a real model is asked to
// read; its answers are kept beside this file and replayed.

import { COLUMNS } from './table'
import type { Cue } from '../../../shared/rolls/clock'

const DM = 'Dungeon Master (DM)'
const A = 'PC-Alpha (Player-One)'
const B = 'PC-Beta (Player-Two)'
const C = 'PC-Gamma (Player-Three)'

/** seconds, speaker, words */
type Line = [number, string, string]
/** seconds, who, Foundry user, kind, total, card it belongs to, counts */
type Dice = { at: number; who: string; user: string; attack?: number; damage?: number; save?: number; card?: string; counts?: boolean; note?: string; against?: number; onSave?: string }
type Loss = { at: number; target: string; lost: number; left: number }

export type Scene = { name: string; csv: string; cues: Cue[]; counted: Set<string>; offset: number }

function scene(name: string, offset: number, lines: Line[], dice: Dice[], losses: Loss[]): Scene {
  const counted = new Set<string>()
  const rows: Record<string, string | number>[] = [
    ...dice.map((d, i) => {
      const id = `d${i + 1}`
      if (d.counts) counted.add(id)
      return {
        id, seconds: d.at, event: 'roll', who: d.who, player: d.user, roll: d.save !== undefined ? 'save' : d.attack === undefined ? 'damage' : 'attack',
        with: d.save === undefined ? 'Weapon' : 'DEX', total: d.attack ?? d.save ?? d.damage!, refers_to: d.card ?? '', note: d.note ?? '',
        against: d.against ?? '', on_save: d.onSave ?? '',
      }
    }),
    ...losses.map((l, i) => ({
      id: `h${i + 1}`, seconds: l.at, event: 'damage', player: 'Table-GM', total: l.lost, target: l.target, hp_before: l.left + l.lost, hp_after: l.left,
    })),
  ].sort((a, b) => Number(a.seconds) - Number(b.seconds))
  const sum = rows.reduce((n, r) => n + Number(r.total), 0)
  const all = [
    { id: 's-start', seconds: 0, event: 'start', player: 'Table-GM', note: '"Tusk session file version 1, foundry, started 2027-01-08 19:00:00 UTC"' },
    ...rows,
    { id: 's-end', seconds: 999, event: 'end', total: sum, note: `${rows.length + 2} rows in this file` },
  ] as Record<string, string | number>[]
  const csv = [COLUMNS, ...all.map((r) => COLUMNS.split(',').map((c) => String(c === 'session' ? name : (r[c] ?? ''))).join(','))].join('\r\n')
  return { name, csv, cues: lines.map(([at, speaker, text]) => ({ at: at + offset, speaker, text })), counted, offset }
}

const P1 = 'Player-One'
const P2 = 'Player-Two'
const P3 = 'Player-Three'
const GM = 'Table-GM'

export const TIDY_FIGHT = scene(
  'tidy-fight',
  300,
  [
    [8, DM, 'Right, PC-Alpha, you are up first. What are you doing?'],
    [12, A, 'I am going to run at Monster-One and attack twice.'],
    [22, A, 'So that is a nineteen and a twelve.'],
    [27, DM, 'The nineteen hits, the twelve does not.'],
    [36, A, 'Nice. That is eleven slashing damage.'],
    [41, DM, 'Eleven, okay. It staggers back.'],
    [50, DM, 'PC-Beta, your go.'],
    [54, B, 'Three attacks on the same one please.'],
    [66, B, 'Twenty two, eighteen and a nine.'],
    [71, DM, 'First two hit.'],
    [82, B, 'Eight and seven, so fifteen altogether.'],
    [90, DM, 'Great, it is looking really rough now.'],
    [100, DM, 'Monster-Two swings at PC-Gamma, just the one attack. Does a sixteen hit?'],
    [106, C, 'Yeah that hits me.'],
    [114, DM, 'You take nine piercing.'],
    [124, C, 'Rude. Okay, I shoot it back, one shot. Twenty one?'],
    [131, DM, 'That hits.'],
    [139, C, 'Fourteen.'],
    [160, A, 'I swing at Monster-Two twice. Eight and ten.'],
    [168, DM, 'Both miss, I am afraid.'],
  ],
  [
    { at: 17, who: 'PC-Alpha', user: P1, attack: 19 }, { at: 19, who: 'PC-Alpha', user: P1, attack: 12 },
    { at: 33, who: 'PC-Alpha', user: P1, damage: 11, counts: true },
    { at: 58, who: 'PC-Beta', user: P2, attack: 22 }, { at: 60, who: 'PC-Beta', user: P2, attack: 18 }, { at: 62, who: 'PC-Beta', user: P2, attack: 9 },
    { at: 76, who: 'PC-Beta', user: P2, damage: 8, counts: true }, { at: 78, who: 'PC-Beta', user: P2, damage: 7, counts: true },
    { at: 98, who: 'Monster-Two', user: GM, attack: 16 }, { at: 111, who: 'Monster-Two', user: GM, damage: 9, counts: true },
    { at: 121, who: 'PC-Gamma', user: P3, attack: 21 }, { at: 136, who: 'PC-Gamma', user: P3, damage: 14, counts: true },
    { at: 155, who: 'PC-Alpha', user: P1, attack: 8 }, { at: 157, who: 'PC-Alpha', user: P1, attack: 10 },
  ],
  [
    { at: 44, target: 'Monster-One', lost: 11, left: 34 }, { at: 92, target: 'Monster-One', lost: 15, left: 19 },
    { at: 118, target: 'PC-Gamma', lost: 9, left: 22 }, { at: 144, target: 'Monster-Two', lost: 14, left: 16 },
  ],
)

export const MESSY_FIGHT = scene(
  'messy-fight',
  1500,
  [
    [5, C, 'Has anyone seen my dice tray? Oh wait, it is all on the computer.'],
    [9, DM, 'Okay so top of the round. PC-Beta.'],
    [13, B, 'Yep, so, uh, I am going to go for it, four attacks. Action surge, baby.'],
    [18, A, 'Oh here we go.'],
    [30, B, 'Twenty five, thirteen, sixteen, and, hang on, that one rolled twice. Ignore the last one.'],
    [38, DM, 'Um, so that is two hits. No, sorry, it is on lower ground, three of them hit.'],
    [43, C, 'I love you, lower ground.'],
    [58, B, 'So that is, um, six, ten and four. Twenty.'],
    [66, DM, 'Twenty. Okay, it is still up.'],
    [76, A, 'Can I hit the other one while it is distracted? Two attacks. Seventeen to hit and a natural one.'],
    [86, DM, 'Seventeen just gets it. And the natural one, well.'],
    [90, C, 'He hits himself.'],
    [96, A, 'Oh no I rolled damage twice there. Take the first, it is nine.'],
    [104, DM, 'Nine it is.'],
    [115, DM, 'So now Monster-One goes. It is going to claw, claw, at PC-Alpha.'],
    [126, DM, 'Does fourteen hit your armour?'],
    [129, A, 'No, no it does not.'],
    [131, DM, 'And a twenty three.'],
    [133, A, 'Yes, obviously.'],
    [146, DM, 'Thirteen points of damage to you.'],
    [152, A, 'Ow. Can I halve that? I use my reaction.'],
    [156, DM, 'You can, so you take six.'],
    [170, C, 'I am casting the fire thing. Everyone in the circle makes a save.'],
    [183, C, 'Twenty eight fire damage, or half if they made it.'],
    [190, DM, 'One of them saves, one of them does not.'],
    [212, C, 'And my creature bites the big one. Fifteen?'],
    [218, DM, 'Yeah go on then.'],
    [226, C, 'Five.'],
  ],
  [
    { at: 17, who: 'Ser PC-Beta', user: P2, attack: 25 }, { at: 19, who: 'Ser PC-Beta', user: P2, attack: 13 },
    { at: 21, who: 'Ser PC-Beta', user: P2, attack: 16 }, { at: 23, who: 'Ser PC-Beta', user: P2, attack: 10 }, { at: 23, who: 'Ser PC-Beta', user: P2, attack: 21 },
    { at: 48, who: 'Ser PC-Beta', user: P2, damage: 6, counts: true }, { at: 51, who: 'Ser PC-Beta', user: P2, damage: 10, counts: true },
    { at: 54, who: 'Ser PC-Beta', user: P2, damage: 4, counts: true },
    { at: 73, who: 'PC-Alpha', user: P1, attack: 17 }, { at: 74, who: 'PC-Alpha', user: P1, attack: 6 },
    { at: 91, who: 'PC-Alpha', user: P1, damage: 9, counts: true }, { at: 92, who: 'PC-Alpha', user: P1, damage: 12 },
    { at: 121, who: 'Monster-One', user: GM, attack: 14 }, { at: 123, who: 'Monster-One', user: GM, attack: 23 },
    { at: 141, who: 'Monster-One', user: GM, damage: 13, counts: true },
    { at: 178, who: 'PC-Gamma', user: P3, damage: 28, counts: true, note: 'Fire' },
    { at: 208, who: 'Creature-Kappa', user: P3, attack: 15 }, { at: 222, who: 'Creature-Kappa', user: P3, damage: 5, counts: true },
  ],
  [
    { at: 70, target: 'Monster-One', lost: 20, left: 41 }, { at: 108, target: 'Monster-Two', lost: 9, left: 30 },
    { at: 160, target: 'PC-Alpha', lost: 6, left: 25 }, { at: 194, target: 'Monster-One', lost: 28, left: 13 },
    { at: 197, target: 'Monster-Two', lost: 14, left: 16 }, { at: 230, target: 'Monster-One', lost: 5, left: 8 },
  ],
)

/** Beyond20 rolling damage with every attack, hit or not. */
export const AUTOMATIC_DAMAGE = scene(
  'automatic-damage',
  45,
  [
    [6, DM, 'PC-Alpha, go.'],
    [9, A, 'Two attacks on Monster-Three. Twenty and eleven.'],
    [20, DM, 'Twenty hits, eleven misses.'],
    [26, A, 'So ignore the second damage. Thirteen.'],
    [40, B, 'My turn? Three attacks. Fourteen, nineteen, twenty four.'],
    [52, DM, 'Two hit.'],
    [58, B, 'Okay, take those off for me.'],
    [75, DM, 'Monster-Three has a go at PC-Beta. That is a ten.'],
    [81, B, 'Ha, no.'],
    [95, C, 'I shoot. Seventeen.'],
    [101, DM, 'Hits.'],
    [106, C, 'Eight damage.'],
    [124, A, 'Again, twice. Twelve and nine.'],
    [132, DM, 'Both miss.'],
  ],
  [
    { at: 12, who: 'PC-Alpha', user: P1, attack: 20 }, { at: 12, who: 'PC-Alpha', user: P1, damage: 13, card: 'd1', counts: true },
    { at: 15, who: 'PC-Alpha', user: P1, attack: 11 }, { at: 15, who: 'PC-Alpha', user: P1, damage: 7, card: 'd3' },
    { at: 43, who: 'PC-Beta', user: P2, attack: 14 }, { at: 43, who: 'PC-Beta', user: P2, damage: 6, card: 'd5' },
    { at: 45, who: 'PC-Beta', user: P2, attack: 19 }, { at: 45, who: 'PC-Beta', user: P2, damage: 9, card: 'd7', counts: true },
    { at: 47, who: 'PC-Beta', user: P2, attack: 24 }, { at: 47, who: 'PC-Beta', user: P2, damage: 11, card: 'd9', counts: true },
    { at: 73, who: 'Monster-Three', user: GM, attack: 10 }, { at: 73, who: 'Monster-Three', user: GM, damage: 5, card: 'd11' },
    { at: 92, who: 'PC-Gamma', user: P3, attack: 17 }, { at: 92, who: 'PC-Gamma', user: P3, damage: 8, card: 'd13', counts: true },
    { at: 120, who: 'PC-Alpha', user: P1, attack: 12 }, { at: 120, who: 'PC-Alpha', user: P1, damage: 10, card: 'd15' },
    { at: 122, who: 'PC-Alpha', user: P1, attack: 9 }, { at: 122, who: 'PC-Alpha', user: P1, damage: 4, card: 'd17' },
  ],
  [
    { at: 30, target: 'Monster-Three', lost: 13, left: 40 }, { at: 64, target: 'Monster-Three', lost: 20, left: 20 },
    { at: 110, target: 'Monster-Three', lost: 8, left: 12 },
  ],
)

/** Reactions that change what Foundry shows, and a spell with saves. */
export const REACTIONS_AND_SAVES = scene(
  'reactions-and-saves',
  600,
  [
    [5, DM, 'Monster-One comes at PC-Alpha, one attack. That is an eighteen, does that hit?'],
    [12, A, 'It would, but I cast Shield, so plus five.'],
    [17, DM, 'Then no, that misses.'],
    [30, B, 'Right, I drop a fireball on the three of them. Dex saves please.'],
    [41, B, 'Twenty eight fire damage, so fourteen if they save.'],
    [49, DM, 'Two of them fail, one of them makes it.'],
    [70, DM, 'Monster-Two swings at PC-Gamma, one attack, twenty two.'],
    [76, C, 'That hits.'],
    [83, DM, 'Sixteen slashing.'],
    [88, C, 'Uncanny Dodge, I halve it.'],
    [93, DM, 'Okay, eight.'],
    [112, DM, 'Monster-Three goes for PC-Beta. One attack, nineteen.'],
    [118, B, 'I use my parry on that.'],
    [124, C, 'Can someone pass the crisps?'],
    [150, DM, 'And now Monster-Four breathes on everyone, dex saves.'],
    [160, DM, 'That is thirty fire damage, half if you save.'],
    [167, A, 'I saved, so fifteen.'],
    [172, C, 'I saved as well and I have Evasion, so nothing.'],
  ],
  [
    { at: 3, who: 'Monster-One', user: GM, attack: 18, against: 16 },
    { at: 36, who: 'PC-Beta', user: P2, damage: 28, counts: true, note: 'Fire', against: 15, onSave: 'half' },
    { at: 43, who: 'Monster-One', user: GM, save: 9, card: 'd2', against: 15 }, { at: 44, who: 'Monster-Two', user: GM, save: 17, card: 'd2', against: 15 },
    { at: 45, who: 'Monster-Three', user: GM, save: 6, card: 'd2', against: 15 },
    { at: 68, who: 'Monster-Two', user: GM, attack: 22, against: 15 }, { at: 80, who: 'Monster-Two', user: GM, damage: 16, counts: true },
    { at: 110, who: 'Monster-Three', user: GM, attack: 19, against: 17 }, { at: 121, who: 'Monster-Three', user: GM, damage: 11 },
    { at: 155, who: 'Monster-Four', user: GM, damage: 30, counts: true, note: 'Fire', against: 14, onSave: 'half' },
    { at: 163, who: 'PC-Alpha', user: P1, save: 19, card: 'd10', against: 14 }, { at: 164, who: 'PC-Gamma', user: P3, save: 21, card: 'd10', against: 14 },
  ],
  [
    { at: 52, target: 'Monster-One', lost: 28, left: 13 }, { at: 54, target: 'Monster-Two', lost: 14, left: 30 }, { at: 56, target: 'Monster-Three', lost: 28, left: 40 },
    { at: 97, target: 'PC-Gamma', lost: 8, left: 20 }, { at: 176, target: 'PC-Alpha', lost: 15, left: 10 },
  ],
)

export const SCENES = [TIDY_FIGHT, MESSY_FIGHT, AUTOMATIC_DAMAGE, REACTIONS_AND_SAVES]
