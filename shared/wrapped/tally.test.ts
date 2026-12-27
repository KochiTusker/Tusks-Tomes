import { describe, expect, it } from 'vitest'
import { FIRST_LIST, type SessionFacts, type TallyList } from '../contracts/campaignTally.js'
import { MOMENT_KINDS, type FoundMoment, type FoundMoments, type LookedIn } from '../contracts/foundMoments.js'
import type { RollTurn, SessionRollsRecord } from '../contracts/sessionRolls.js'
import { heroesOnly } from './heroesOnly.js'
import { tallyCsv } from './csv.js'
import { withListChange } from './list.js'
import { recordingFinder } from './recordings.js'
import { bringBack, removeEntry, removedFrom } from '../engine/pipeline/removedEntries.js'
import type { ExtrasOutput } from '../engine/pipeline/types.js'
import { playedSessions, type SavedSession } from './sessions.js'
import { campaignTally, type TallyInput } from './tally.js'
import { turnsOf } from './voices.js'
import { textId } from './words.js'

const speaker = (characterName: string, playerName: string, discordDisplayName = '') => ({ discordUserId: playerName, characterName, playerName, discordDisplayName })
const SPEAKERS = [speaker('PC-Alpha', 'Player 1', 'disc-one'), speaker('PC-Beta', 'Player 2')]
const [ALPHA, BETA, DM] = ['[PC-Alpha (Player 1)]', '[PC-Beta (Player 2)]', '[DM]']
const long = (word: string) => Array.from({ length: 40 }, (_, i) => `${word}${i}`).join(' ')
const night = (n: number, ...lines: string[]) => [`${ALPHA} ${long(`a${n}x`)}`, `${BETA} ${long(`b${n}x`)}`, ...lines].join('\n')

let made = 0
const saved = (sessionNumber: number, transcript: string, more: Partial<SavedSession> = {}): SavedSession => ({
  id: `c${++made}`, createdAt: `2027-01-01T00:00:${String(made % 60).padStart(2, '0')}Z`, sessionNumber, originalTranscript: transcript, ...more,
})
const tally = ({ chronicles = [], ...more }: Partial<TallyInput> & { chronicles?: SavedSession[] }) =>
  campaignTally({ campaign: 'Harbour Run', sessions: playedSessions(chronicles), evenings: [], speakers: SPEAKERS, names: { links: {} }, list: { ...FIRST_LIST, counters: [] }, facts: new Map(), found: new Map(), range: { kind: 'all' }, unread: 0, outOfReach: false, ...more })
const list = (more: Partial<TallyList>): TallyList => ({ ...FIRST_LIST, counters: [], ...more })
const counter = (...wordings: string[]) => ({ id: 'w1', name: 'The word', wordings, hero: null })
const facts = (id: string, more: Partial<SessionFacts>) => new Map([[id, { version: 1 as const, savedAt: '2027-02-01', removed: [], attendance: {}, downs: {}, ...more }]])

describe('somebody who is no hero', () => {
  it('leaves the list though they were marked as there by hand', () => {
    const chronicles = [saved(1, night(1, '[Zuri] We go.'))]
    const named = withListChange(list({}), { kind: 'heroes', heroes: { Zuri: 'DM Zuri' } })
    const names = (l: TallyList) => tally({ chronicles, list: l, facts: facts(chronicles[0].id, { attendance: { 'DM Zuri': true } }) }).tally.heroes.map((h) => h.name)
    expect(names(named)).toContain('DM Zuri')
    expect(names(withListChange(named, { kind: 'heroes', heroes: { Zuri: null } }))).toEqual(['PC-Alpha', 'PC-Beta'])
  })
})

describe('a change to the list', () => {
  it('keeps what another tab added to the same line, and never leaves a line without words', () => {
    const start = list({ counters: [counter('lantern')] })
    const both = [{ wording: 'lamp' }, { wording: 'torch' }].reduce((l, c) => withListChange(l, { kind: 'wording', id: 'w1', on: true, ...c }), start)
    const said = withListChange(both, { kind: 'saidBy', id: 'w1', hero: 'PC-Beta' })
    expect(said.counters).toEqual([{ ...counter('lantern', 'lamp', 'torch'), hero: 'PC-Beta' }])
    expect(withListChange(start, { kind: 'wording', id: 'w1', wording: 'lantern', on: false })).toEqual(start)
    const gone = withListChange(start, { kind: 'remove', id: 'w1' })
    expect(withListChange(gone, { kind: 'wording', id: 'w1', wording: 'lamp', on: true }).counters).toEqual([])
  })
})

describe('who is named', () => {
  it('names heroes and never people, on screen as in the spreadsheet', () => {
    const chronicles = [saved(1, night(1, `${BETA} Player 1, pass the lantern.`, '[disc_guest] The lantern is mine, disc-one.'), { extras: { jests: ['Player 1 trips over disc_guest.'] } })]
    const { tally: t } = tally({ chronicles, list: list({ counters: [counter('lantern')] }) })
    expect(JSON.stringify([t.counters, t.highlights, t.quotes, t.downs, t.heroes])).not.toMatch(/Player 1|disc/)
    expect(t.highlights.shown[0].text).toBe('PC-Alpha trips over Unlisted speaker 1.')
    expect(t.counters[0].byVoice.map((b) => b.voice.name).sort()).toEqual(['PC-Beta', 'Unlisted speaker 1'])
  })

  it('takes a name that is also a word for a name only with a capital', () => {
    const chronicles = [saved(1, night(1, `${BETA} Will, the lantern will fall.`))]
    const { tally: t } = tally({ chronicles, speakers: [speaker('PC-Alpha', 'Will'), speaker('PC-Beta', 'Player 2')], list: list({ counters: [counter('lantern')] }) })
    expect(t.counters[0].moments[0].lines.find((l) => l.counted)!.text).toContain(' PC-Alpha, the lantern will fall.')
  })

  it('does not take a Discord name with brackets in it for a hero', () => {
    const { tally: t } = tally({ chronicles: [saved(1, night(1, `[Guest (Player 9)] ${long('g')}`))] })
    expect([t.heroes.map((h) => h.name), t.unlisted]).toEqual([['PC-Alpha', 'PC-Beta'], ['Guest (Player 9)']])
  })
})

describe('which chronicles are one session', () => {
  it('takes a reforge for the same session, also when names were corrected in it', () => {
    const text = night(1, `${DM} The gate opens slowly and the whole harbour stops to stare at you.`)
    const first = saved(1, text)
    const again = saved(1, '', { originalTranscript: undefined, groundedTranscript: text.replaceAll('harbour', 'Harbour-Town') })
    expect(playedSessions([first, again])).toMatchObject([{ copies: [again.id, first.id], words: 'original' }])
  })

  it('keeps two evenings with the same number apart by their day or their words', () => {
    const textless = (more: Partial<SavedSession>) => saved(1, '', { originalTranscript: undefined, ...more })
    expect(playedSessions([textless({ playedOn: '2027-01-08' }), textless({ playedOn: '2027-01-15' })])).toHaveLength(2)
    expect(playedSessions([saved(1, night(1)), saved(1, night(2))])).toHaveLength(2)
  })

  it('knows a reforge by its words after its number or day was corrected on one of the two', () => {
    const again = playedSessions([saved(0, night(1), { playedOn: '2027-01-08' }), saved(5, night(1), { playedOn: '2027-01-09' })])
    expect(again).toMatchObject([{ sessionNumber: 5, playedOn: '2027-01-09' }])
  })

  it('reads a transcript without the marks kept in it for Extras', () => {
    const [session] = playedSessions([saved(1, 'Sybil: We run. [loud]\nBram: Run! [table laughed]')])
    expect(turnsOf(session)).toEqual([{ speaker: null, text: 'Sybil: We run.' }, { speaker: null, text: 'Bram: Run!', laughs: [10] }])
  })

  it('never lets a chronicle without a transcript join two evenings into one', () => {
    const textless = (n: number) => saved(n, '', { originalTranscript: undefined })
    expect(playedSessions([saved(1, night(1)), saved(1, night(2)), textless(1)])).toHaveLength(3)
    expect(playedSessions([saved(1, night(1)), textless(1)])).toHaveLength(1)
    expect(playedSessions([textless(0), saved(0, night(1))])).toHaveLength(2)
  })

  it('orders by day only when every session has one, and lists what a range cannot place', () => {
    const days = [saved(2, night(2), { playedOn: '2027-01-08' }), saved(1, night(1), { playedOn: '2027-01-15' })]
    expect(playedSessions(days).map((s) => s.sessionNumber)).toEqual([2, 1])
    const mixed = [...days, saved(3, night(3)), saved(0, night(4))]
    const of = (range: TallyInput['range']) => {
      const t = tally({ chronicles: mixed, range }).tally
      return [t.sessions.map((s) => s.sessionNumber), t.leftOut.map((s) => s.sessionNumber)]
    }
    expect(of({ kind: 'all' })).toEqual([[1, 2, 3, 0], []])
    expect(of({ kind: 'last', count: 2 })).toEqual([[2, 3], [0]])
    expect(of({ kind: 'numbers', from: 1, to: 2 })).toEqual([[1, 2], [0]])
    expect(of({ kind: 'dates', from: '2027-01-01', to: '2027-01-10' })).toEqual([[2], [3, 0]])
  })
})

describe('who turned up', () => {
  const chronicles = [
    saved(1, `${ALPHA} ${long('a')}\n[guest-voice] ${long('g')}`),
    saved(2, night(2)),
    saved(3, `${ALPHA} ${long('c')}\n${BETA} hello, only listening`),
    saved(4, `${ALPHA} ${long('d')}`),
    saved(5, 'a transcript with no names in it at all'),
  ]
  const of = (hero: string, f?: TallyInput['facts']) => tally({ chronicles, facts: f ?? new Map() }).tally.heroes.find((h) => h.name === hero)!.attendance.map((a) => a.state)

  it('counts from the first evening a hero was heard, and asks about a few words', () => {
    expect(of('PC-Alpha')).toEqual(['here', 'here', 'here', 'here', 'unknown'])
    expect(of('PC-Beta')).toEqual(['here', 'ask', 'away', 'unknown'])
  })

  it('takes the word of the user over the transcript', () => {
    expect(of('PC-Beta', facts(chronicles[3].id, { attendance: { 'PC-Beta': true } }))).toEqual(['here', 'ask', 'here', 'unknown'])
    expect(of('PC-Beta', facts(chronicles[0].id, { attendance: { 'PC-Beta': true } }))).toHaveLength(5)
  })

  it('never takes an unknown voice for a hero until the user says so', () => {
    const { tally: t } = tally({ chronicles })
    expect([t.heroes.map((h) => h.name), t.unlisted]).toEqual([['PC-Alpha', 'PC-Beta'], ['guest-voice']])
    const whole = tally({ chronicles, list: list({ heroes: { 'guest-voice': 'PC-Gamma' } }) })
    expect([whole.tally.heroes.map((h) => h.name), whole.tally.unlisted]).toEqual([expect.arrayContaining(['PC-Alpha', 'PC-Beta', 'PC-Gamma']), []])
    expect(tallyCsv(whole)).not.toContain('guest')
  })

  it('knows a player by their own or Discord name, and shows the hero', () => {
    const t = tally({ chronicles: [saved(1, `[disc-one] ${long('a')}\n[Player 2] ${long('b')}`)] }).tally
    expect([t.heroes.map((h) => h.name), t.unlisted]).toEqual([['PC-Alpha', 'PC-Beta'], []])
  })

  it("replaces a player's first name alone too, unless it is a word or a hero's name, and no other word of the game", () => {
    const only = heroesOnly({ voiceOf: () => ({ kind: 'unknown', name: '' }), people: [
      { name: 'Zorblat Quux', hero: 'PC-Alpha', real: true }, { name: 'Vexnor Quux', hero: 'PC-Beta', real: true }, { name: 'Mark Plimsy', hero: 'PC-Gamma', real: true }, { name: 'Captain Pancake', hero: 'PC-Gamma' },
    ] }, [])
    expect(only.text('zorblat, your turn. Zorblat Quux! Quux? A quux.')).toBe('PC-Alpha, your turn. PC-Alpha! Quux? A quux.')
    expect(only.text('Mark, mark the map. Plimsy eats a pancake, Captain.')).toBe('PC-Gamma, mark the map. Plimsy eats a pancake, Captain.')
    const players = (...listed: string[]) => heroesOnly({ voiceOf: () => ({ kind: 'unknown', name: '' }), people: listed.map((name) => ({ name, hero: 'PC-Alpha', real: true })) }, [])
    const game = 'The King of ash fights a big Black Dragon. One goblin dies.'
    expect(players('Zorblat King', 'Vexnor Black', 'Big Plimsy', 'Ash Quux', 'Player One').text(game)).toBe(game)
    expect(players('Zoë Quux', 'Jo Quux').text('Zoe and Zoë and Jo, jo')).toBe('PC-Alpha and PC-Alpha and PC-Alpha, jo')
    const same = heroesOnly({ voiceOf: () => ({ kind: 'unknown', name: '' }), people: [{ name: 'Zorblat Quux', hero: 'Zorblat the Bold', real: true }] }, [])
    expect(same.text('Zorblat attacks')).toBe('Zorblat attacks')
  })

  it('reads a caption file without counting its times', () => {
    const sbv = `0:00:01.000,0:00:04.000\n${ALPHA} three little words\n\n0:00:05.000,0:00:09.000\n${ALPHA} and four more here`
    const t = tally({ chronicles: [saved(1, sbv)], list: list({ counters: [counter('words and')] }) }).tally
    expect(t.heroes[0].attendance[0].state).toBe('ask')
    expect(t.counters[0].total).toBe(1)
  })
})

describe('words the user counts', () => {
  const chronicles = [
    saved(1, night(1, `${ALPHA} Who has the lantern?`, `${BETA} Not me.`, `${DM} Nobody has the lantern. The Lanterns are gone.`, `${ALPHA} lantern, lantern, LANTERN!`)),
    saved(2, night(2, `${BETA} A lantern-bearer? And ${long('x')} a lantern.`)),
  ]
  const of = (c: ReturnType<typeof counter>, more: Partial<TallyInput> = {}) => tally({ chronicles, list: list({ counters: [c] }), ...more }).tally.counters[0]

  it('counts whole words in any case, once a breath, by who said it', () => {
    const t = of(counter('lantern'))
    expect(t.total).toBe(5)
    expect(t.byVoice.map((b) => [b.voice.name, b.count])).toEqual([['PC-Alpha', 2], ['PC-Beta', 2], ['GM', 1]])
    expect(t.alsoHeard).toEqual([{ wording: 'lanterns', count: 1 }])
  })

  it('shows the exchange around it, by the names of the heroes', () => {
    const moment = of(counter('who has the lantern')).moments[0]
    expect(moment.lines.map((l) => [l.voice.name, l.text, l.counted])).toEqual([
      ['PC-Alpha', expect.any(String), false],
      ['PC-Beta', expect.any(String), false],
      ['PC-Alpha', 'Who has the lantern?', true],
      ['PC-Beta', 'Not me.', false],
      ['GM', expect.any(String), false],
    ])
  })

  it('takes several wordings as one, or one hero alone', () => {
    expect(of(counter('lantern', 'lanterns', 'the lantern')).total).toBe(5)
    expect(of({ ...counter('lantern'), hero: 'PC-Beta' } as never).total).toBe(2)
    expect(of(counter('...')).total).toBe(0)
  })

  it('leaves a moment out for good once the user took it off', () => {
    const [m] = of(counter('lantern')).moments
    const f = facts(chronicles[1].id, { removed: [m.id] })
    expect(of(counter('lantern'), { facts: f }).total).toBe(4)
    expect(of(counter('lantern', 'a lantern'), { facts: f }).total).toBe(4)
  })
})

describe('how long, how often, and who is quoted', () => {
  it('takes the length somebody filled in, or else what was recorded, and says which', () => {
    const { tally: t } = tally({ chronicles: [
      saved(1, night(1), { playedMinutes: 200, recordedMinutes: 170 }), saved(2, night(2), { recordedMinutes: 240 }), saved(3, night(3)),
    ] })
    expect(t.sessions.map((s) => [s.minutes, s.recorded])).toEqual([[200, false], [240, true], [null, false]])
    expect(t.hours).toEqual({ minutes: 440, known: 2, longest: { session: t.sessions[1].id, minutes: 240 } })
  })

  it('counts the days between two sessions only when nothing is missing between them', () => {
    const on = (n: number, playedOn?: string) => saved(n, night(n), { playedOn })
    const days = (...chronicles: SavedSession[]) => tally({ chronicles }).tally.gaps.map((g) => g.days)
    // Over the change to summer time, too.
    expect(days(on(1, '2027-03-20'), on(2, '2027-04-03'), on(3, '2027-04-03'))).toEqual([14, 0])
    expect(days(on(1, '2027-01-08'), on(2), on(3, '2027-01-22'))).toEqual([])
    expect(days(on(1, '2027-01-08'), on(3, '2027-01-22'), on(4, '2027-01-29'))).toEqual([7])
  })

  it('counts a quote once for each hero in it, by any spelling, and names nobody else', () => {
    const quotes = [
      { speaker: 'pc-alpha', line: 'Mine.', kind: 'funny' },
      { speaker: 'PC-Alpha, PC-Beta, Secret-Villain', line: 'flat', exchange: [{ speaker: 'PC-Alpha', line: 'Run?' }, { speaker: 'PC-Beta (Player 2)', line: 'Run, Player 1.' }, { speaker: 'PC-Alpha', line: 'Running.', how: 'narrated' }, { speaker: 'Secret-Villain', line: 'Ha.' }] },
      { speaker: 'Secret-Villain', line: 'Kneel.' },
      { speaker: 'PC-Beta', line: 'I kick the door.', how: 'narrated' },
      null,
    ]
    const first = saved(1, night(1), { extras: { quotes } })
    const whole = tally({ chronicles: [first, saved(1, night(1), { extras: undefined }), saved(2, night(2), { extras: 'broken' })] })
    expect(whole.tally.quotes.byHero).toEqual([{ hero: 'PC-Alpha', count: 2 }, { hero: 'PC-Beta', count: 1 }])
    expect(whole.tally.quotes.quoted).toHaveLength(2)
    const csv = tallyCsv(whole)
    expect(csv).toContain('Quoted,PC-Beta,1,,"PC-Alpha: Run? / PC-Beta: Run')
    expect(csv).toContain('PC-Alpha (narrating): Running.')
    expect(JSON.stringify(whole.tally) + csv).not.toMatch(/Secret-Villain|Kneel/)
    expect(csv).not.toContain('Player 1')
  })
})

describe('who talked, and what was funny', () => {
  it('counts the words of each hero and of the GM, and of nobody else', () => {
    const { heroes, gmWords } = tally({ chronicles: [saved(1, night(1, `${DM} Roll for it.`, '[guest-voice] Four words of mine.', `${ALPHA} Twenty!`))] }).tally
    expect(heroes.map((h) => [h.name, h.words])).toEqual([['PC-Alpha', 41], ['PC-Beta', 40]])
    expect(gmWords).toBe(3)
    const off = tally({ chronicles: [saved(1, night(1))], list: list({ off: ['talk'] }) })
    expect(off.tally.heroes[0].words).toBe(0)
    expect(tallyCsv(off)).not.toContain('Words said')
  })

  it('starts with swearing on the list, a counter like any other', () => {
    const [swearing] = tally({ chronicles: [saved(1, night(1, `${BETA} Bloody damn door.`, `${ALPHA} Classic grass.`))], list: FIRST_LIST }).tally.counters
    expect(swearing).toMatchObject({ total: 1, byVoice: [{ voice: { name: 'PC-Beta' }, count: 1 }] })
  })

  it('keeps jests and gore with the lines behind them, once for a session and its reforge', () => {
    const extras = {
      jests: ['PC-Alpha argues with a door.', 7],
      gore: ['Player 2 takes its head off.'],
      exchanges: { 'PC-Alpha argues with a door.': [{ speaker: 'PC-Alpha', line: 'Open.' }, { speaker: 'Secret-Villain', line: 'No.' }, null] },
    }
    const whole = tally({ chronicles: [saved(1, night(1), { extras }), saved(1, night(1), { extras }), saved(2, night(2), { extras: { jests: 'broken', exchanges: null } })] })
    expect(whole.tally.highlights).toMatchObject({
      jests: 1,
      gore: 1,
      shown: [{ kind: 'gore', lines: [] }, { kind: 'jest', lines: [{ text: 'Open.', voice: { name: 'PC-Alpha' } }, { text: 'No.', voice: { name: '' } }] }],
    })
    expect(tallyCsv(whole)).toContain('Gore,,1,PC-Beta takes its head off.')
    expect(JSON.stringify(whole.tally)).not.toContain('Secret-Villain')
  })
})

describe('finding the recording of an older session', () => {
  const talk = (n: number) => Array.from({ length: 80 }, (_, i) => `${ALPHA} Then ${n}-${i} we carried barrel ${i * n} up to Oldname and back across the yard.`)
  const captions = (lines: string[]) => lines.map((l, i) => `0:${String(i % 60).padStart(2, '0')}:00.000,0:${String(i % 60).padStart(2, '0')}:04.000\n${l}`).join('\n\n')
  const finder = recordingFinder([1, 2].map((n) => ({ id: `s${n}`, transcript: talk(n).join('\n').replaceAll('Oldname', 'Newname') })))

  it('knows it by its words, with every name corrected since', () => {
    expect(finder.heardIn(captions(talk(1))).map((h) => h.id)).toEqual(['s1'])
    expect(finder.heardIn(captions(talk(3)))).toEqual([])
  })

  it('takes neither a part of a session nor two together for the whole', () => {
    expect(finder.heardIn(captions(talk(2).slice(0, 40)))).toEqual([])
    expect(finder.heardIn(captions(talk(2).slice(10, 70)))).toEqual([])
    expect(finder.heardIn(captions([...talk(1), ...talk(2)]))).toEqual([])
  })
})

// --- dice ------------------------------------------------------------------

const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note,against'
type Monster = { name: string; hp: number; ac: number }
const row = (id: string, at: number, cells: Record<string, string | number>) =>
  HEAD.split(',').map((c) => ({ session: 's-1', id, seconds: at, ...cells })[c] ?? '').join(',')
const attack = (id: string, at: number, m: Monster) => row(id, at, { event: 'roll', who: 'PC-Alpha', player: 'Player 1', roll: 'attack', total: 17, target: m.name, against: m.ac })
const heroHit = (id: string, at: number, who: string, lost: number, before: number) => row(id, at, { event: 'damage', total: lost, target: who, hp_before: before, hp_after: Math.max(0, before - lost) })
const heal = (id: string, at: number, who: string, to: number) => row(id, at, { event: 'heal', total: to, target: who, hp_before: 0, hp_after: to })
const deathSave = (id: string, at: number, who: string) => row(id, at, { event: 'roll', who, player: 'Player 2', roll: 'other', total: 9, note: 'death' })
const beta = (id: string, at: number) => row(id, at, { event: 'roll', who: 'PC-Beta', player: 'Player 2', roll: 'other', total: 9 })

const turn = (id: string, rolled: number, more: Partial<RollTurn> = {}): RollTurn => ({
  id, who: 'PC-Alpha', owner: 'PC-Alpha (Player 1)', seconds: 10, status: 'counted', reason: 'said-total', rolls: [id], damageRolls: [], rolled, dealt: null, lost: [], targets: [], attacks: null, hits: null, heard: null, ...more,
})
const evening = (chronicleId: string, rows: string[], turns: RollTurn[]): SessionRollsRecord => ({
  version: 1, chronicleIds: [chronicleId], campaign: 'Another name', foundrySessions: ['s-1'], startedAt: null, fileName: 'dice.csv', csv: [HEAD, ...rows].join('\r\n'), warnings: [],
  speakers: ['PC-Alpha (Player 1)', 'PC-Beta (Player 2)', 'DM'], times: 'order', offset: 0, reading: { turns: [], parts: 0, unread: 0, rejected: 0, model: '' }, result: { turns, unmatched: [], loose: [] }, savedAt: '',
})

describe('what the dice say about each hero', () => {
  const rat: Monster = { name: 'Monster-One', hp: 30, ac: 12 }
  const chronicle = saved(1, night(1))
  const dice = (rows: string[], turns: RollTurn[] = [], more: Partial<TallyInput> = {}) => tally({ chronicles: [chronicle], evenings: [evening(chronicle.id, rows, turns)], ...more })
  const hero = (t: ReturnType<typeof dice>, name = 'PC-Alpha') => t.tally.heroes.find((h) => h.name === name)!

  it('adds up what was rolled and lost, and never what a turn to review holds', () => {
    const t = dice([attack('r1', 10, rat), beta('r2', 11), heroHit('h1', 20, 'PC-Alpha', 8, 30)], [turn('r1', 21), turn('r9', 99, { status: 'review' })])
    expect(hero(t)).toMatchObject({ dealt: 21, taken: 8, net: 13 })
    expect(t.tally.dice.toReview).toBe(1)
  })

  it('says not known, rather than none, when hit points are not kept in Foundry', () => {
    expect(hero(dice([attack('r1', 10, rat)], [turn('r1', 21)]))).toMatchObject({ dealt: 21, taken: null, net: null })
  })

  it('knows of nobody going down only where hit points or death saves are kept', () => {
    expect(dice([attack('r1', 10, rat)], [turn('r1', 21)]).tally).toMatchObject({ downs: [], dice: { sessions: 1, faces: 0, downs: 0 } })
    expect(dice([attack('r1', 10, rat), heroHit('h1', 20, 'PC-Alpha', 8, 30)]).tally.dice.downs).toBe(1)
  })

  it('says not known of a hero whose name in Foundry was never matched', () => {
    const t = dice([attack('r1', 10, rat), heroHit('h1', 20, 'PC-Alpha', 8, 30), heroHit('h2', 21, 'Other-Name', 25, 30)], [turn('r1', 21)])
    expect(hero(t)).toMatchObject({ dealt: 21, taken: 8 })
    expect(hero(t, 'PC-Beta')).toMatchObject({ dealt: null, taken: null, net: null })
  })

  it('counts natural 20s and 1s, healing and the biggest turn of a hero, and leaves out what was taken back', () => {
    const d20 = (id: string, who: string, natural: number, more = {}) => row(id, 10, { event: 'roll', who, player: who === 'Monster-One' ? 'GM' : 'Player 1', roll: 'attack', total: natural + 5, natural, ...more })
    const cure = row('c1', 12, { event: 'roll', who: 'PC-Alpha', player: 'Player 1', roll: 'healing', total: 11 })
    const rows = [d20('r1', 'PC-Alpha', 20), d20('r2', 'PC-Alpha', 1), d20('r3', 'PC-Alpha', 20), row('x', 13, { event: 'correction', refers_to: 'r3' }), d20('r4', 'Monster-One', 20), cure, beta('r5', 11)]
    const t = dice(rows, [turn('r1', 21), turn('r2', 34), turn('r9', 99, { status: 'review' })])
    expect(hero(t)).toMatchObject({ naturals: { twenties: 1, ones: 1, rolled: 2 }, healed: 11, best: { amount: 34, session: chronicle.id } })
    expect(hero(t, 'PC-Beta')).toMatchObject({ naturals: null, healed: 0, best: null })
    expect(tallyCsv(t)).toContain('Natural 20s,PC-Alpha,1,')
  })

  it('says when a dice file could not be read, and adds up the rest', () => {
    const broken = { ...evening(chronicle.id, [], []), csv: 'not a dice file' }
    const t = tally({ chronicles: [chronicle], evenings: [broken], unread: 1 }).tally
    expect([t.unread, t.sessions.length, t.heroes[0].attendance.length]).toEqual([2, 1, 1])
  })

  it('leaves out damage to a friend, and a hero own beast', () => {
    const onFriend = turn('r1', 9, { lost: [{ id: 'h1', target: 'PC-Beta', lost: 9 }] })
    const wolf = row('r3', 12, { event: 'roll', who: 'Wolf', player: 'Player 1', roll: 'other', total: 4 })
    const t = dice([attack('r1', 10, rat), beta('r2', 11), wolf, heroHit('h1', 20, 'PC-Beta', 9, 30), heroHit('h2', 21, 'Wolf', 11, 11)], [onFriend])
    expect(hero(t)).toMatchObject({ dealt: 0, taken: 0, downs: { fight: 0 } })
    expect(hero(t, 'PC-Beta').taken).toBe(9)
  })

  it('tells going down in a fight from outside one, once each time', () => {
    const rows = [
      attack('r1', 10, rat), beta('r2', 11),
      heroHit('h1', 60, 'PC-Beta', 9, 9), heroHit('h2', 70, 'PC-Beta', 5, 0), deathSave('d1', 80, 'PC-Beta'), deathSave('d2', 120, 'PC-Beta'),
      heal('g1', 300, 'PC-Beta', 7), heroHit('h3', 5000, 'PC-Beta', 7, 7),
      deathSave('d3', 9000, 'PC-Beta'),
    ]
    expect(hero(dice(rows), 'PC-Beta').downs).toEqual({ fight: 1, outside: 2, unclear: 0 })
    const settled = dice(rows, [], { facts: facts(chronicle.id, { downs: { 'down:h3': 'no', 'down:d3': 'fight' } }) })
    expect(hero(settled, 'PC-Beta').downs).toEqual({ fight: 2, outside: 0, unclear: 0 })
  })

  it('asks when hit points were put straight back', () => {
    const t = dice([attack('r1', 10, rat), beta('r2', 11), heroHit('h1', 60, 'PC-Beta', 9, 9), heal('g1', 75, 'PC-Beta', 9)])
    expect(t.tally.downs).toMatchObject([{ check: true, from: 'dice' }])
    expect(hero(t, 'PC-Beta').downs.fight).toBe(0)
  })

  it('only suggests a down that was heard and not in the dice', () => {
    const heard = saved(1, night(1, `${BETA} I'm down for that.`, `${DM} PC-Beta falls unconscious.`, `${ALPHA} Oh no.`))
    const t = tally({ chronicles: [heard] })
    expect(t.tally.downs).toMatchObject([{ from: 'words', check: true, voice: { name: 'PC-Beta' } }])
    expect(hero(t, 'PC-Beta').downs).toEqual({ fight: 0, outside: 0, unclear: 0 })
    const yes = tally({ chronicles: [heard], facts: facts(heard.id, { downs: { [t.tally.downs[0].id]: 'fight' } }) })
    expect(hero(yes, 'PC-Beta').downs.fight).toBe(1)
  })

  it('finds the dice of a session by its chronicle, whatever campaign they were read for', () => {
    expect(hero(dice([attack('r1', 10, rat)], [turn('r1', 5)])).dealt).toBe(5)
    const other = tally({ chronicles: [saved(9, night(9))], evenings: [evening(chronicle.id, [attack('r1', 10, rat)], [turn('r1', 5)])] })
    expect(hero(other).dealt).toBeNull()
  })

  it('looks only where the user said', () => {
    const more = (sources: TallyList['sources']) => ({ list: list({ sources, counters: [counter('a1x1')] }) })
    const rows = [attack('r1', 10, rat), heroHit('h1', 20, 'PC-Alpha', 8, 30)]
    expect(dice(rows, [turn('r1', 21)], more('transcripts')).tally).toMatchObject({ heroes: [{ dealt: null }, { dealt: null }], counters: [{ total: 1 }] })
    expect(dice(rows, [turn('r1', 21)], more('dice')).tally).toMatchObject({ heroes: [{ dealt: 21, attendance: [] }], counters: [] })
  })

  it('gives nothing away about a monster: other hit points, armour and names change nothing', () => {
    const with_ = (m: Monster) => {
      const lost = [row('h9', 14, { event: 'damage', total: Math.min(21, m.hp), target: m.name, hp_before: m.hp, hp_after: Math.max(0, m.hp - 21), against: m.ac })]
      const t = dice([attack('r1', 10, m), ...lost, heroHit('h1', 20, 'PC-Alpha', 8, 30)], [
        turn('r1', 21, { targets: [m.name], dealt: Math.min(21, m.hp), lost: [{ id: 'h9', target: m.name, lost: Math.min(21, m.hp) }] }),
        turn('r5', 4321, { who: m.name, owner: 'dm' }),
      ])
      return [JSON.stringify(t.tally), tallyCsv(t)]
    }
    const plain = with_(rat)
    expect(with_({ name: 'Secret-Villain', hp: 7, ac: 25 })).toEqual(plain)
    expect(plain.join()).not.toMatch(/Monster-One|4321/)
  })
})

describe('the spreadsheet', () => {
  it('names heroes only, also in a quoted line, and can start no formula', () => {
    const chronicle = saved(1, night(1, `[=guest,voice] Player 1, the lantern!`, `${ALPHA} Thanks, disc-one. I mean =guest,voice.`), { playedOn: '2027-01-08', playedMinutes: 190 })
    const t = tally({ campaign: '=Harbour', chronicles: [chronicle], list: list({ counters: [{ ...counter('lantern'), name: '+1 lantern' }] }) })
    const csv = tallyCsv(t)
    expect(csv).toContain(`'=Harbour,1,2027-01-08,'+1 lantern,Unlisted speaker 1,1,,`)
    expect(csv).toContain('Unlisted speaker 1: PC-Alpha, the lantern!')
    expect(csv).toContain('Minutes played,,190')
    expect(csv).not.toMatch(/Player 1|Player 2|disc-one|guest/)
  })
})

describe('the table laughing', () => {
  it('counts each laugh with the line it came after, and says how many sessions it is known for', () => {
    const chronicles = [
      saved(1, night(1, `${DM} Who runs this town?`, `${BETA} The goat is the mayor. [table laughed]`, `${ALPHA} All hail. [table laughed]`, `${ALPHA} All hail again. [Table Laughed]`)),
      saved(2, night(2)),
    ]
    const { tally: t } = tally({ chronicles })
    expect(t.laughs).toMatchObject({ total: 3, known: 1, byVoice: [{ voice: { name: 'PC-Alpha' }, count: 2 }, { voice: { name: 'PC-Beta' }, count: 1 }] })
    expect(JSON.stringify(t.laughs)).not.toMatch(/laughed\]|\uE000/)
    expect(t.laughs.moments[2].lines.find((l) => l.counted)!.text).toBe('The goat is the mayor.')
  })

  it('takes one of two laughs in one breath off, and only that one', () => {
    const chronicles = [saved(1, night(1, `${BETA} Goat. [table laughed]`, `${BETA} Mayor goat. [table laughed]`))]
    const [first] = tally({ chronicles }).tally.laughs.moments
    expect(tally({ chronicles, facts: facts(chronicles[0].id, { removed: [first.id] }) }).tally.laughs.total).toBe(1)
  })
})

describe('what an AI found', () => {
  const lookedIn = (much: LookedIn) => Object.fromEntries(MOMENT_KINDS.map((k) => [k, much]))
  const text = night(1, `${DM} The lantern hangs there.`, `${ALPHA} I take the lantern.`, `${DM} It is yours.`, `${BETA} I fall over.`)
  const happened = (what: string, at: number, more: Partial<FoundMoment> = {}): FoundMoment => ({ what, at, from: at - 1, to: at + 1, who: ['PC-Alpha'], result: null, ...more })
  const reading = (moments: FoundMoment[], more: Partial<FoundMoments> = {}): FoundMoments => ({ version: 1, savedAt: '2027-02-01', words: textId(text), looked: lookedIn('all'), moments, phrases: [], ...more })
  const row = (t: ReturnType<typeof tally>, id: string) => t.tally.happened.find((h) => h.id === id)!

  it('counts it for the heroes it is about, with the exchange and how it ended, and nothing for a session nobody read', () => {
    const chronicles = [saved(1, text), saved(2, night(2))]
    const found = new Map([[chronicles[0].id, reading([happened('crime', 3, { result: 'hanging' }), happened('romance', 3, { who: ['PC-Alpha', 'PC-Beta'], result: 'failed' })])]])
    const t = tally({ chronicles, found })
    expect(row(t, 'crime')).toMatchObject({ total: 1, known: 1, byVoice: [{ voice: { name: 'PC-Alpha' }, count: 1 }], results: [{ result: 'hanging', count: 1 }] })
    expect(row(t, 'crime').moments[0].lines.map((l) => [l.text, l.counted])).toEqual([['The lantern hangs there.', false], ['I take the lantern.', true], ['It is yours.', false]])
    expect(row(t, 'romance')).toMatchObject({ total: 1, byVoice: [{ count: 1 }, { count: 1 }], results: [{ result: 'failed', count: 1 }] })
    expect(row(t, 'promise')).toMatchObject({ total: 0, known: 1 })
    expect(t.tally.reading).toMatchObject({ read: 1, toRead: [{ session: chronicles[1].id, again: false }], declined: [] })
    expect(tallyCsv(t)).toContain('Crimes,PC-Alpha,1,hanging offence,')
    expect(tallyCsv(t)).toContain('Romances,PC-Alpha and PC-Beta,1,failed,')
  })

  it('no longer counts what was found in words that have changed since, and offers to read it again', () => {
    const chronicles = [saved(1, `${text}\n${DM} And one more thing.`)]
    const t = tally({ chronicles, found: new Map([[chronicles[0].id, reading([happened('crime', 3)])]]) })
    expect(row(t, 'crime')).toMatchObject({ total: 0, known: 0 })
    expect(t.tally.reading.toRead).toMatchObject([{ again: true }])
  })

  it('does not call a session the AI declined one without any', () => {
    const chronicles = [saved(1, text)]
    const t = tally({ chronicles, found: new Map([[chronicles[0].id, reading([], { looked: lookedIn('none') })]]) })
    expect(row(t, 'crime').known).toBe(0)
    expect(t.tally.reading).toEqual({ read: 0, toRead: [], declined: [{ session: chronicles[0].id, letters: text.length, whole: true }], noHeroes: false, heard: [] })
  })

  it('keeps a moment that was taken off off, also in the spreadsheet', () => {
    const chronicles = [saved(1, text)]
    const found = new Map([[chronicles[0].id, reading([happened('crime', 3)])]])
    const { id } = row(tally({ chronicles, found }), 'crime').moments[0]
    const t = tally({ chronicles, found, facts: facts(chronicles[0].id, { removed: [id] }) })
    expect(row(t, 'crime').total).toBe(0)
    expect(tallyCsv(t)).not.toContain('Crimes')
  })

  it('asks about a hero who seems to have gone down, once, and counts them only when the user says so', () => {
    const chronicles = [saved(1, text)]
    const found = new Map([[chronicles[0].id, reading([happened('down', 5, { who: ['PC-Beta'], result: 'outside' })])]])
    const { downs } = tally({ chronicles, found }).tally
    expect(downs).toMatchObject([{ check: true, place: 'outside', voice: { name: 'PC-Beta' } }])
    const t = tally({ chronicles, found, facts: facts(chronicles[0].id, { downs: { [downs[0].id]: 'outside' } }) }).tally
    expect(t.heroes.find((h) => h.name === 'PC-Beta')!.downs.outside).toBe(1)
  })

  it("keeps the user's answer about a hero who went down when an AI points at the line beside it", () => {
    const words = night(1, `${BETA} I'm rolling a death save.`, `${DM} You are bleeding on the deck.`)
    const chronicles = [saved(1, words)]
    const [heard] = tally({ chronicles }).tally.downs
    const found = new Map([[chronicles[0].id, reading([happened('down', 3, { who: ['PC-Beta'], result: 'fight' })], { words: textId(words) })]])
    for (const [answer, left] of [['fight', 1], ['no', 0]] as const) {
      const { downs } = tally({ chronicles, found, facts: facts(chronicles[0].id, { downs: { [heard.id]: answer } }) }).tally
      expect(downs.map((d) => [d.id, d.check])).toEqual(left ? [[heard.id, false]] : [])
    }
  })

  it('does not look for what only heroes do while no voice is known to be one', () => {
    const chronicles = [saved(1, '[somebody] I take the lantern.\n[another] No.')]
    const { reading: open, happened: rows } = tally({ chronicles, found: new Map([[chronicles[0].id, reading([], { words: textId('[somebody] I take the lantern.\n[another] No.'), looked: { scene: 'all' } })]]) }).tally
    expect(open).toMatchObject({ noHeroes: true, heard: ['somebody', 'another'] })
    expect(rows.find((r) => r.id === 'crime')!.known).toBe(0)
  })

  it("reads again for a counter of the user's, and looks for no words of it", () => {
    const chronicles = [saved(1, text)]
    const own = { ...counter('lantern'), happens: true }
    const old = tally({ chronicles, list: list({ counters: [own] }), found: new Map([[chronicles[0].id, reading([])]]) }).tally
    expect(old.counters).toEqual([])
    expect(old.reading.toRead).toHaveLength(1)
    const t = tally({ chronicles, list: list({ counters: [own] }), found: new Map([[chronicles[0].id, reading([happened('w1', 3, { result: 'PC-Beta' })], { looked: { ...lookedIn('all'), w1: 'all' } })]]) })
    expect(row(t, 'w1')).toMatchObject({ total: 1, results: [{ result: 'PC-Beta', count: 1 }] })
    expect(t.tally.reading.toRead).toEqual([])
  })

  it('suggests a phrase said in three sessions, until it is counted or waved away', () => {
    const joke = (n: number) => night(n, `${ALPHA} By the holy goat ${n}!`)
    const chronicles = [1, 2, 3].map((n) => saved(n, joke(n)))
    const found = new Map([[chronicles[0].id, reading([], { words: textId(joke(1)), phrases: ['holy goat', 'a1x0'] })]])
    expect(tally({ chronicles, found }).tally.jokes).toEqual([{ phrase: 'holy goat', sessions: 3 }])
    expect(tally({ chronicles, found, list: list({ notJokes: ['holy goat'] }) }).tally.jokes).toEqual([])
    expect(tally({ chronicles, found, list: list({ counters: [counter('Holy Goat')] }) }).tally.jokes).toEqual([])
  })
})

describe('what the user removed from a session', () => {
  const HAT = [{ speaker: 'PC-Alpha', line: 'I would like to offer the goose my second best hat.' }, { speaker: 'PC-Beta', line: 'It is honestly not a hat goose.' }]
  const words = night(1, `${ALPHA} I would like to offer the goose my second best hat.`, `${BETA} It is honestly not a hat goose. [table laughed]`, '[DM] It hisses at both of you.', `${ALPHA} We steal the mill and we say nothing.`, '[DM] The mill is stolen.', `${BETA} I still blame the goose for all of it. [table laughed]`)
  const extras: ExtrasOutput = {
    quotes: [{ speaker: 'PC-Alpha & PC-Beta', line: '', kind: 'funny', exchange: HAT }, { speaker: 'PC-Beta', line: 'I still blame the goose for all of it.', kind: 'funny' }],
    jests: ['A hat is offered.'], gore: [], exchanges: { 'A hat is offered.': HAT },
  }
  const out = removeEntry(removeEntry(extras, 'quotes', 0, '2027-01-02'), 'jests', 0, '2027-01-02')
  const told = (...chronicles: SavedSession[]) => {
    const turns = turnsOf(playedSessions(chronicles)[0])
    const at = (part: string) => turns.findIndex((t) => t.text.includes(part))
    const moment = (what: FoundMoment['what'], place: number): FoundMoment => ({ what, at: place, from: place, to: place, who: ['PC-Alpha'], result: '' })
    const found: FoundMoments = {
      version: 1, savedAt: '2027-01-03', words: textId(words), looked: { odd_line: 'all', crime: 'all' }, phrases: [],
      moments: [moment('odd_line', at('second best hat')), moment('crime', at('steal the mill'))],
    }
    const { tally: t } = tally({ chronicles, list: list({ counters: [counter('goose')] }), found: new Map([[chronicles[0].id, found]]) })
    const rows = Object.fromEntries(t.happened.map((h) => [h.id, h.total]))
    return { quoted: t.quotes.byHero, jests: t.highlights.jests, laughs: t.laughs.total, goose: t.counters[0].total, odd: rows.odd_line, crimes: rows.crime, words: t.heroes.map((h) => h.words), all: JSON.stringify(t) }
  }
  const session = (more: ExtrasOutput, id?: string) => ({ ...saved(1, words, { extras: more }), ...(id && { id }) })

  it('is in none of its rows, counts or lines, and what a hero did stays', () => {
    const before = told(session(extras))
    expect(before).toMatchObject({ quoted: [{ hero: 'PC-Beta', count: 2 }, { hero: 'PC-Alpha', count: 1 }], jests: 1, laughs: 2, goose: 3, odd: 1, crimes: 1 })
    const after = told(session(out))
    expect(after).toMatchObject({ quoted: [{ hero: 'PC-Beta', count: 1 }], jests: 0, laughs: 1, goose: 1, odd: 0, crimes: 1, words: before.words })
    expect(after.all).not.toMatch(/second best hat|hat goose/)
  })
  it('leaves in a laugh a little after it, and not one at the word that follows it', () => {
    const laughsAfter = (...lines: string[]) => tally({ chronicles: [saved(1, night(1, ...HAT.map((t) => `[${t.speaker}] ${t.line}`), ...lines), { extras: out })] }).tally.laughs.total
    expect(laughsAfter('[DM] The mill turns.', `${BETA} I would marry that mill. [table laughed]`)).toBe(1)
    expect(laughsAfter('[DM] Right. [table laughed]')).toBe(0)
    const joke = 'I refuse to pay a toll to poultry.'
    const one = removeEntry({ quotes: [{ speaker: 'PC-Beta', line: joke, kind: 'funny' }], jests: [], gore: [] }, 'quotes', 0, '2027-01-02')
    expect(tally({ chronicles: [saved(1, night(1, '[DM] It holds out a wing.', `${BETA} ${joke}`, `${ALPHA} Oh no. [table laughed]`), { extras: one })] }).tally.laughs.total).toBe(0)
  })
  it('leaves in what is still on the page, however like it', () => {
    const kept: ExtrasOutput = { quotes: ['goose', 'mill'].map((x) => ({ speaker: 'PC-Beta', line: `I would like to offer my second best hat to the ${x}.`, kind: 'funny' as const })), jests: ['PC-Alpha throws a goose off the bridge.', 'PC-Alpha throws a torch off the bridge.'], gore: [] }
    const one = removeEntry(removeEntry(kept, 'quotes', 0, '2027-01-02'), 'jests', 0, '2027-01-02')
    expect(playedSessions([saved(1, words, { extras: one })])[0].extras).toMatchObject({ quotes: [kept.quotes[1]], jests: [kept.jests[1]] })
  })
  it('is out when it was removed from an older copy since, and not when the newest copy was made after that', () => {
    const [older, newer] = [session(out), session(extras)]
    expect(told(older, newer)).toMatchObject({ jests: 0, laughs: 1, odd: 0 })
    expect(told(older, { ...newer, createdAt: '2027-01-03T00:00:00Z' })).toMatchObject({ jests: 1, laughs: 2, odd: 1 })
    expect(told(session(removedFrom(out).reduce(bringBack, out)))).toMatchObject({ jests: 1, laughs: 2, odd: 1 })
  })
})
