import { withCutMark } from './wholeAnswer.js'
import { describe, expect, it } from 'vitest'
import { charactersAt, namesPlayer, readyToShare, type FinishedSession } from './readyToShare.js'

const TRANSCRIPT = [
  '[PC-Alpha (Player 1)] We take the bridge.',
  '[PC-Beta (Guest)] My guest is late.',
  '[DM (Player 2)] It creaks.',
].join('\n')

const session = (over: Partial<FinishedSession> = {}): FinishedSession => ({ chronicle: '', extras: null, condensed: null, ...over })
const share = (s: Partial<FinishedSession>, transcript: string | null = TRANSCRIPT) =>
  readyToShare(session(s), { playerNames: false, transcript })
const extras = (over: object) => ({ jests: [], gore: [], quotes: [], ...over })

describe('players’ names in a finished session', () => {
  it('leaves the character in every speaker label, and the lines word for word', () => {
    const exchange = [
      { speaker: 'PC-Alpha (Player 1)', line: 'After you, Player 1.' },
      { speaker: 'DM (Player 2)', line: 'It creaks.' },
    ]
    const out = share({ extras: extras({ quotes: [{ speaker: 'x', line: 'y', exchange }, { speaker: 'PC-Beta (Guest)', line: 'No.' }] }) })
    expect(out.extras!.quotes[0]).toMatchObject({
      speaker: 'PC-Alpha & DM',
      line: 'PC-Alpha: "After you, Player 1." / DM: "It creaks."',
      exchange: [{ speaker: 'PC-Alpha', line: 'After you, Player 1.' }, { speaker: 'DM' }],
    })
    expect(out.extras!.quotes[1].speaker).toBe('PC-Beta')
  })

  it('keeps whether a line was narrated', () => {
    const line = { speaker: 'PC-Alpha (Player 1)', line: 'I jump.', how: 'narrated' }
    const out = share({ extras: extras({ quotes: [line, { speaker: 'x', line: 'y', exchange: [line, { speaker: 'DM (Player 2)', line: 'It creaks.' }] }] }) }).extras!
    expect(out.quotes[0]).toEqual({ ...line, speaker: 'PC-Alpha' })
    expect(out.quotes[1].line).toBe('PC-Alpha (narrating): I jump. / DM: "It creaks."')
  })

  it('knows a quote put down to the player alone, and a DM tagged the other way round', () => {
    const quotes = ['Player 1', 'Player 2', 'Player 2 (DM)', 'the butler'].map((speaker) => ({ speaker, line: 'No.' }))
    expect(share({ extras: extras({ quotes }) }).extras!.quotes.map((q) => q.speaker)).toEqual(['PC-Alpha', 'DM', 'DM', 'the butler'])
  })

  it.each([
    ['[PC-Alpha (Player 1)]', 'PC-Alpha'],
    ['PC-Alpha (Player 1) & PC-Beta (Guest)', 'PC-Alpha & PC-Beta'],
    ['Player 1 (as PC-Alpha)', 'PC-Alpha'],
    ['Player 1 & Guest', 'PC-Alpha & PC-Beta'],
    ['DM Player 2', 'DM'],
    ['player 1', 'PC-Alpha'],
    ['The Lord of Salt and Stone', 'The Lord of Salt and Stone'],
    ['Smith (the elder, of Vellmoor)', 'Smith'],
  ])('the label %s becomes %s', (speaker, shown) => {
    expect(share({ extras: extras({ quotes: [{ speaker, line: 'No.' }] }) }).extras!.quotes[0].speaker).toBe(shown)
  })

  it('credits a quote to the character, when a player has the same name', () => {
    const transcript = '[PC-Alpha (Guest)] One.\n[Guest (Player 1)] Two.'
    const quotes = [{ speaker: 'Guest', line: 'Two.' }]
    expect(share({ extras: extras({ quotes }) }, transcript).extras!.quotes[0].speaker).toBe('Guest')
  })

  it('knows a full name by its first part, and the DM in every part they play', () => {
    const transcript = '[PC$&Alpha (Speaker 7)] One.\n[Host (DM)] Two.\n[Guard (Host)] Three.'
    const out = share({ extras: extras({ quotes: ['Speaker', 'Host'].map((speaker) => ({ speaker, line: 'x' })), jests: ['The DM, Host, sighs.', 'Host sighs.'] }) }, transcript).extras!
    expect(out.quotes.map((q) => q.speaker)).toEqual(['PC$&Alpha', 'DM'])
    expect(out.jests).toEqual(['The DM sighs.', 'The DM sighs.'])
  })

  it('leaves out-loud words alone in a jest, and says a character once', () => {
    const jests = ['PC-Beta shouts "Player 1, duck!"', 'Player 1 (PC-Alpha) trips.', 'PC-Alpha, played by Player 1, trips.', 'DM Player 2 rolls a one.']
    expect(share({ extras: extras({ jests }) }).extras!.jests).toEqual([jests[0], 'PC-Alpha trips.', 'PC-Alpha trips.', 'The DM rolls a one.'])
  })

  it('does not take one player for another who shares a first name', () => {
    const quotes = ['Player', 'Player 2'].map((speaker) => ({ speaker, line: 'No.' }))
    const out = share({ extras: extras({ quotes, jests: ['Player waves.', 'Player 2 waves.'] }) }).extras!
    expect(out.quotes.map((q) => q.speaker)).toEqual(['PC-Alpha/DM', 'DM'])
    expect(out.jests).toEqual(['Player waves.', 'The DM waves.'])
  })

  it('does not take a player for a DM tagged with the same first name alone', () => {
    const transcript = '[DM (Guest)] It creaks.\n[PC-Alpha (Guest 7)] We run.'
    const out = share({ extras: extras({ quotes: [], jests: ['Guest laughs.'] }) }, transcript).extras!
    expect(out.jests).toEqual(['Guest laughs.'])
  })

  it('does not take a stage direction for a player', () => {
    const quotes = ['PC-Alpha (whispering)'].map((speaker) => ({ speaker, line: 'No.' }))
    const out = share({ chronicle: 'Someone (whispering) came.', extras: extras({ quotes }) }, null)
    expect(out.chronicle).toBe('Someone (whispering) came.')
  })

  it('keeps the lines behind a jest whose own text changed', () => {
    const jest = 'PC-Alpha (Player 1) trips. Player 1 laughs, and Player 2 sighs.'
    const lines = [{ speaker: 'PC-Alpha (Player 1)', line: 'Ow.' }, { speaker: 'DM (Player 2)', line: 'Ha.' }]
    const out = share({ extras: extras({ jests: [jest], exchanges: { [jest]: lines } }) }).extras!
    expect(out.jests).toEqual(['PC-Alpha trips. PC-Alpha laughs, and the DM sighs.'])
    expect(out.exchanges![out.jests[0]].map((t) => t.speaker)).toEqual(['PC-Alpha', 'DM'])
  })

  it('does not name a character twice', () => {
    const jests = ["Player 1's PC-Alpha falls over.", 'Player 1 as PC-Alpha gets up.', 'Player 2 gives in.']
    expect(share({ extras: extras({ jests }) }).extras!.jests).toEqual(['PC-Alpha falls over.', 'PC-Alpha gets up.', 'The DM gives in.'])
  })

  it('leaves a name that is also a word, or that two characters share', () => {
    const jests = ['Guest fades for PC-Beta (Guest).']
    expect(share({ extras: extras({ jests }) }).extras!.jests).toEqual(['Guest fades for PC-Beta.'])
    const twice = `${TRANSCRIPT}\n[PC-Gamma (Player 1)] And me.`
    expect(share({ extras: extras({ jests: ['Player 1 waves.'] }) }, twice).extras!.jests).toEqual(['Player 1 waves.'])
  })

  it('takes a bracketed name out of the story, and no other name', () => {
    const condensed = { narrative: 'PC-Alpha (Player 1) met Player 1 the smith (a dwarf).', bulletPoints: ['PC-Beta (Guest) slept.'] }
    const out = share({ chronicle: condensed.narrative, condensed })
    expect(out.chronicle).toBe('PC-Alpha met Player 1 the smith (a dwarf).')
    expect(out.condensed).toEqual({ narrative: out.chronicle, bulletPoints: ['PC-Beta slept.'] })
  })

  it('puts the character for a player named in full in the story', () => {
    const whole = ['Anon', 'Guest'].join(' ')
    const out = share({ chronicle: `${whole} found a key. Guest slept, and ${whole}'s lamp went out. PC-Alpha sighed.` }, `[PC-Alpha (${whole})] A key!`)
    expect(out.chronicle).toBe("PC-Alpha found a key. Guest slept, and PC-Alpha's lamp went out. PC-Alpha sighed.")
  })

  // Which side of the brackets holds the player is a guess for these.
  const part = ['Harbour', 'Master'].join(' ')
  it.each([
    ['a part the DM played', `[${part} (DM)] Halt.`],
    ['a part named after the DM', `[DM (${part})] Halt.`],
    ['a player written before their character', `[Anon Guest (${part})] Halt.`],
  ])('leaves the story alone for %s', (_, transcript) => {
    const chronicle = 'Harbour Master shut the gate.'
    expect(share({ chronicle }, transcript).chronicle).toBe(chronicle)
  })

  it('reads who plays whom from the quotes when no transcript was kept', () => {
    const quotes = [{ speaker: 'PC-Alpha (Player 1)', line: 'No.' }]
    expect(share({ chronicle: 'PC-Alpha (Player 1) rode.', extras: extras({ quotes }) }, null).chronicle).toBe('PC-Alpha rode.')
  })

  it('changes nothing when the names were asked for', () => {
    const s = session({ chronicle: 'PC-Alpha (Player 1) rode.', extras: extras({ quotes: [{ speaker: 'PC-Alpha (Player 1)', line: 'No.' }] }) })
    expect(readyToShare(s, { playerNames: true, transcript: TRANSCRIPT })).toEqual(s)
  })
})

describe('the characters at the table', () => {
  it.each([
    ['[PC-Alpha (Player 1)] a\n[PC-Beta (Player 1)] b\n[PC-Gamma (Guest)] c', ['PC-Alpha', 'PC-Beta', 'PC-Gamma']],
    // A player's own tag, with how it was said.
    ['[Guest (narrator)] a\n[PC-Alpha (Guest)] b', ['PC-Alpha']],
    ['[Host (DM)] a\n[Guard (Host)] b\n[Host (Narrator)] c', []],
    ['[DM / NPCs (Host)] a\n[Guard (Host 2)] b\n[PC-Alpha (Player 1)] c', ['PC-Alpha']],
    ['PC-Alpha: hello', []],
    // Each says more than one line: a character two people speak for, another spelling, a tag said again.
    ['[PC-Alpha (Player 1)] a\n[PC-Beta (Player 2)] b\n[PC-Alpha (Player 2)] c\n[PC-Beta (Player 1)] d\n[PC-Alpha (Player 1)] e', ['PC-Alpha', 'PC-Beta']],
    ['[pc-alpha (Player 1)] a\n[PC-Alpha (Player 1)] b\n[PC-Alpha  (Player 1)] c\n[pc-alpha (Player 1)] d', ['pc-alpha', 'PC-Alpha']],
    ['[PC-Bëta (Player 1)] a\n[PC-Beta (Player 1)] b\n[PC-Bëta (Player 1)] c\n[PC-Bëta the Bold (Player 1)] d', ['PC-Bëta', 'PC-Beta', 'PC-Bëta the Bold']],
    ['[Guest (narrator)] a\n[PC-Alpha (Guest)] b\n[Guest (narrator)] c\n[Guard (Guest)] d', ['PC-Alpha', 'Guard']],
  ])('in %j are %j', (transcript, names) => expect(charactersAt(transcript)).toEqual(names))

  // The server answers nobody meanwhile. Comparing every line with every other takes far longer than this allows.
  it('are read from a very long session at once', () => {
    const lines = Array.from({ length: 15_000 }, (_, i) => `[${['Host (DM)', 'PC-Beta (Player 2)', 'PC-Alpha (Player 1)'][i % 3]}] line ${i}`)
    expect(charactersAt(lines.join('\n'))).toEqual(['PC-Beta', 'PC-Alpha'])
  }, 5_000)
})

describe('whether a text names a player', () => {
  const session = { chronicle: '', condensed: null, extras: { jests: [], gore: [], quotes: [{ speaker: 'PC-Alpha (Guest)', line: 'Yes.', kind: 'funny' as const }] } }
  it('goes by the quotes when there is no transcript, and by whole words', () => {
    const tells = namesPlayer(session, undefined)
    expect([tells('PC-Alpha (Guest)'), tells('Guesthouse Hill'), tells('PC-Alpha')]).toEqual([true, false, false])
    expect(namesPlayer({ ...session, extras: null }, undefined)('PC-Alpha')).toBe(false)
  })
})

it('the tags that mark an unfinished passage stay in Tomes', () => {
  const chronicle = `Before.\n\n${withCutMark('The lamp went', 1, 3, 'b-2')}`
  const shared = readyToShare({ chronicle, extras: null, condensed: null }, { playerNames: true }).chronicle
  expect(shared).toMatch(/The lamp went\n\n> ⚠️/)
  expect(shared).not.toContain('TUSKS')
})
