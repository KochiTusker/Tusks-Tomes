// An invented campaign with something of everything in it, for the tests.
import type { TallyList } from '../contracts/campaignTally.js'
import { FIRST_LIST } from '../contracts/campaignTally.js'
import { NO_HUMOUR_TASTE, type HumourTaste } from '../contracts/humourTaste.js'
import { MOMENT_KINDS, type FoundMoments } from '../contracts/foundMoments.js'
import type { MadeWrapped } from '../contracts/madeWrapped.js'
import type { SessionRollsRecord } from '../contracts/sessionRolls.js'
import { coverOf, heroesOn, wrappedCards } from './cards.js'
import { humourOf } from './humour.js'
import { playedSessions, type SavedSession } from './sessions.js'
import { campaignTally, type WholeTally } from './tally.js'
import { textId } from './words.js'

const HEROES = ['PC-Alpha', 'PC-Beta', 'PC-Gamma']
const [ALPHA, BETA, GAMMA] = HEROES.map((h, i) => `[${h} (Player ${i + 1})]`)
const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note,against'

/** What is said each evening. The numbers in it tell the evenings apart. */
const TALK = (n: number): string[] => [
  `${ALPHA} Tonight number ${n} we rob the harbour master, ${Array.from({ length: 30 }, (_, i) => `plan${n}x${i}`).join(' ')}.`,
  `${BETA} That is a terrible idea, ${Array.from({ length: 30 }, (_, i) => `worry${n}x${i}`).join(' ')}.`,
  `${GAMMA} I am in, ${Array.from({ length: 30 }, (_, i) => `yes${n}x${i}`).join(' ')}.`,
  `[DM] The crate number ${n} has a padlock.`,
  `${ALPHA} I pick the padlock of crate ${n}.`,
  `[DM] It opens. Inside sits a goose, night ${n}.`,
  `${BETA} Holy lantern, we keep the goose of night ${n}. [table laughed]`,
  `${GAMMA} Its name is Admiral ${n} and I bloody love it.`,
  `${ALPHA} You kept a goose over me on night ${n}?`,
  `${BETA} The goose pulled its weight on night ${n}, damn it.`,
  `[DM] The smuggler of night ${n} lifts a crossbow.`,
  `[DM] You would never dare, he says on night ${n}.`,
  `${GAMMA} I dare on night ${n}.`,
  `[DM] He does not finish the sentence of night ${n}.`,
  `${ALPHA} I will buy NPC-Baker a new door after night ${n}.`,
  `[DM] It is NPC-Butcher, he sighs on night ${n}.`,
  `${GAMMA} I wink at the harbour master on night ${n}.`,
  `[DM] She walks into the harbour on night ${n}.`,
  `${BETA} Can the goose have a loyalty card, night ${n}?`,
  `[DM] The goose of night ${n} is not a business.`,
  ...(n % 2 ? [`${BETA} By the holy lantern of night ${n}!`, `${GAMMA} Not the lantern again, night ${n}.`] : []),
  ...(n % 3 ? [`${GAMMA} Plan B, plan B on night ${n}.`] : []),
]

const reading = (text: string, n: number): FoundMoments => {
  const at = (what: string, line: number, from: number, to: number, who: string[] = [], result: string | null = null) => ({ what, at: line, from, to, who, result })
  return {
    version: 1, savedAt: '2027-02-01', words: textId(text), phrases: [],
    looked: Object.fromEntries([...MOMENT_KINDS, 'own'].map((k) => [k, 'all'])),
    moments: [
      at('crime', 4, 3, 5, ['PC-Alpha'], n === 2 ? 'war' : 'petty'), at('adopted', 6, 5, 7, ['PC-Beta', 'PC-Gamma']), at('argument', 8, 8, 9, ['PC-Alpha', 'PC-Beta']),
      at('last_words', 11, 10, 13), at('promise', 14, 14, 14, ['PC-Alpha']), at('misname', 14, 14, 15), at('romance', 16, 16, 17, ['PC-Gamma'], n % 4 ? 'failed' : 'worked'),
      at('odd_line', 18, 18, 19), at('own', 7, 6, 7, ['PC-Beta']),
    ],
  }
}

const EXTRAS = (n: number) => ({
  quotes: [
    { speaker: 'PC-Beta', line: 'The goose pulled its weight.', exchange: [{ speaker: 'PC-Alpha', line: `You kept a goose over me on night ${n}?` }, { speaker: 'PC-Beta', line: `The goose pulled its weight on night ${n}, damn it.` }] },
    ...(n % 2 ? [{ speaker: 'PC-Gamma', line: `I dare on night ${n}.`, exchange: [{ speaker: 'PC-Gamma', line: `I dare on night ${n}.` }] }] : []),
  ],
  jests: [`PC-Gamma salutes a goose on night ${n}.`],
  gore: [`PC-Alpha uses the anchor of night ${n} as a hat stand.`],
  exchanges: { [`PC-Gamma salutes a goose on night ${n}.`]: [{ speaker: 'PC-Gamma', line: `Admiral on deck, night ${n}.` }, { speaker: 'PC-Alpha', line: `Please sit down, night ${n}.` }] },
})

function evening(chronicleId: string, n: number): SessionRollsRecord {
  const roll = (id: string, who: string, player: string, natural: number) => [`s-${n}`, id, '', 10, 'roll', who, player, 'attack', '', natural + 5, natural, '', '', '', '', '', '', ''].join(',')
  const turn = (id: string, who: string, owner: string, rolled: number) => ({
    id, who, owner, seconds: 10, status: 'counted' as const, reason: 'said-total' as const, rolls: [id], damageRolls: [], rolled, dealt: null, lost: [], targets: [], attacks: null, hits: null, heard: null,
  })
  return {
    version: 1, chronicleIds: [chronicleId], campaign: 'Harbour Run', foundrySessions: [`s-${n}`], startedAt: null, fileName: 'dice.csv', warnings: [], times: 'order', offset: 0, savedAt: '',
    csv: [HEAD, roll('r1', 'PC-Alpha', 'Player 1', n % 2 ? 20 : 7), roll('r2', 'PC-Beta', 'Player 2', n % 5 ? 11 : 20), roll('m1', 'Monster-One', 'GM', 20)].join('\r\n'),
    speakers: ['PC-Alpha (Player 1)', 'PC-Beta (Player 2)', 'DM'], reading: { turns: [], parts: 0, unread: 0, rejected: 0, model: '' },
    result: { turns: [turn('r1', 'PC-Alpha', 'PC-Alpha (Player 1)', 20 + n), turn('r2', 'PC-Beta', 'PC-Beta (Player 2)', 12)], unmatched: [], loose: [] },
  }
}

const COUNTERS: TallyList['counters'] = [
  { id: 'j1', name: 'Holy lantern', wordings: ['holy lantern'], hero: null },
  { id: 'j2', name: 'Plan B', wordings: ['plan b'], hero: null },
  { id: 'j3', name: 'Goose', wordings: ['goose'], hero: null },
  { id: 'own', name: 'Naming the goose', wordings: ['naming the goose'], hero: null, happens: true },
  ...FIRST_LIST.counters,
]

export type Has = { dice?: boolean; read?: boolean; extras?: boolean; list?: Partial<TallyList>; taste?: Partial<HumourTaste> }

export function inventedTally(sessions: number, { dice = true, read = true, extras = true, list = {} }: Has = {}): WholeTally {
  const text = (n: number) => TALK(n).join('\n')
  const saved = Array.from({ length: sessions }, (_, i): SavedSession => ({
    id: `c${i + 1}`, createdAt: `2027-01-01T${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00Z`, sessionNumber: i + 1, originalTranscript: text(i + 1), playedMinutes: 180 + i, ...(extras && { extras: EXTRAS(i + 1) }),
  }))
  return campaignTally({
    campaign: 'Harbour Run',
    sessions: playedSessions(saved),
    evenings: dice ? saved.map((s) => evening(s.id, s.sessionNumber)) : [],
    speakers: HEROES.map((characterName, i) => ({ discordUserId: String(i), characterName, playerName: `Player ${i + 1}`, discordDisplayName: '' })),
    names: { links: {} },
    list: { ...FIRST_LIST, counters: COUNTERS, ...list },
    facts: new Map(),
    found: new Map(read ? saved.map((s) => [s.id, reading(text(s.sessionNumber), s.sessionNumber)]) : []),
    range: { kind: 'all' }, unread: 0, outOfReach: false,
  })
}

export function inventedWrapped(sessions: number, has: Has = {}, more: Partial<MadeWrapped> = {}): MadeWrapped {
  const { taste, ...tally } = has
  const whole = inventedTally(sessions, tally)
  const humour = humourOf(whole, { ...NO_HUMOUR_TASTE, ...taste })
  const cards = wrappedCards(whole, humour)
  return {
    version: 1, id: 'made-1', campaign: 'Harbour Run', madeAt: '2027-02-01T00:00:00Z', covers: coverOf(whole.tally.sessions), sessions: whole.tally.sessions.map((s) => s.id),
    tone: humour.level, humour, heroes: heroesOn(cards, whole.tally), never: whole.tally.list.never ?? [], out: [], cards, show: {}, words: {}, ...more,
  }
}
