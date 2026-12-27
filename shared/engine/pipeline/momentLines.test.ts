import { describe, expect, it } from 'vitest'
import { entryToPlainText, keepExchanges, lineChecker, linesBehind, readMoments } from './momentLines.js'

const SOURCE = `[Meera] Did you feed the mule this morning?
[Ragnhild] I always feed the mule.
[Wiktoria] Um, has anyone got a pen?
[Meera] Then why is it
[Meera] eating my cloak? [loud]
[Ragnhild] It's a very hungry mule.
[Dungeon Master] The mule looks up. “More,” it says.
[Ragnhild] Oh, sh** no.`

const turn = (speaker: string, line: string) => ({ speaker, line })
const FEED = turn('Meera', 'Did you feed the mule this morning?')
const ALWAYS = turn('Ragnhild', 'I always feed the mule.')
const CLOAK = turn('Meera', 'Then why is it eating my cloak?')
const HUNGRY = turn('Ragnhild', "It's a very hungry mule.")

describe('lineChecker', () => {
  const check = lineChecker(SOURCE)

  it('keeps a hum that is in the source, and ends at one that is not', () => {
    const source = '[PC-Alpha] You ate it?\n[PC-Beta] Hmm.\n[PC-Alpha] All of it?\n[PC-Beta] Most of it.'
    const said = (hum: string) => [turn('PC-Alpha', 'You ate it?'), turn('PC-Beta', hum), turn('PC-Alpha', 'All of it?'), turn('PC-Beta', 'Most of it.')]
    expect(lineChecker(source)(said('Hmm.'))).toHaveLength(4)
    for (const never of ['Uhh.', '(laughs)']) expect(lineChecker(source)(said(never)), never).toHaveLength(2)
    expect(lineChecker(source)([turn('PC-Beta', 'Most of it.'), turn('PC-Alpha', 'Hmm.')]), 'said by the other').toBeNull()
  })

  it('keeps an exchange that was said, leaving out the talk in between', () => {
    expect(check([FEED, ALWAYS, CLOAK, HUNGRY])).toEqual([FEED, ALWAYS, CLOAK, HUNGRY])
  })

  it('does not mind case, punctuation, curly quotes or hesitations', () => {
    const turns = [turn('meera', 'did you, um, feed the mule this morning'), turn('RAGNHILD', 'I ALWAYS feed the mule!')]
    expect(check(turns)).toEqual(turns)
    expect(lineChecker('[Meera] Don’t.\n[Ragnhild] Café?')([turn('Meera', "Don't"), turn('Ragnhild', 'Cafe')])).not.toBeNull()
  })

  it('stops at a line nobody said, keeping the longer side of it', () => {
    const invented = turn('Wiktoria', 'The mule is innocent.')
    expect(check([FEED, invented, ALWAYS, CLOAK, HUNGRY])).toEqual([ALWAYS, CLOAK, HUNGRY])
    expect(check([FEED, invented, HUNGRY])).toBeNull()
  })

  it('refuses a reworded line, one put in the wrong mouth, and lines out of order', () => {
    expect(check([FEED, turn('Ragnhild', 'I always feed that mule.')])).toBeNull()
    expect(check([FEED, turn('Wiktoria', 'I always feed the mule.')])).toBeNull()
    expect(check([HUNGRY, FEED])).toBeNull()
  })

  it('refuses two people run together as one turn', () => {
    expect(check([turn('Meera', 'Did you feed the mule this morning? I always feed the mule.'), ALWAYS])).toBeNull()
  })

  it('finds a character the DM voiced under the DM’s own lines', () => {
    const turns = [HUNGRY, turn('The mule', 'More')]
    expect(check(turns)).toEqual(turns)
  })

  it('accepts the word behind one the captions blanked out', () => {
    const turns = [turn('The mule', 'More'), turn('Ragnhild', 'Oh, shit no.')]
    expect(check(turns)).toEqual(turns)
    expect(lineChecker('[Meera] You [ __ ] fool.\n[Ragnhild] Yes.')([turn('Meera', 'You bloody fool.'), turn('Ragnhild', 'Yes.')])).not.toBeNull()
  })

  it('does not take a short reply from another scene', () => {
    const later = `[Meera] Are you a thief?\n${'[Wiktoria] We walk on and on.\n'.repeat(100)}[Ragnhild] Yes.`
    expect(lineChecker(later)([turn('Meera', 'Are you a thief?'), turn('Ragnhild', 'Yes.')])).toBeNull()
  })

  it.each([
    ['many turns on one line', '[Meera (Name)] Did you feed the mule [Meera (Name)] this morning? (laughs) [Ragnhild (Name)] I always feed the mule.'],
    ['round tags', '(Meera) Did you feed the mule\n(Meera) this morning?\n(Ragnhild) I always feed the mule.'],
    ['time stamps', '[0:01] [Meera] Did you feed the mule\n[0:03] [Meera] this morning?\n[0:05] [Ragnhild] I always feed the mule.'],
    ['names with a colon', 'Meera: Did you feed the mule this morning?\nRagnhild: I always feed the mule.'],
  ])('reads a transcript with %s', (_, source) => {
    expect(lineChecker(source)([FEED, ALWAYS])).toEqual([FEED, ALWAYS])
    // Whose line it was still counts.
    expect(lineChecker(source)([FEED, turn('Meera', ALWAYS.line)])).toBeNull()
    expect(lineChecker(source)([turn('Ragnhild', FEED.line), ALWAYS])).toBeNull()
  })

  it.each([
    ['part of a name', '[Zuri Stone (Player 1)] I know where it is.\n[Beta Reed (Player 2)] Then tell us.', 'Zuri', 'Beta'],
    ['the player’s name', '[Zuri Stone (Player 1)] I know where it is.\n[Beta Reed (Player 2)] Then tell us.', 'Player 1', 'Player 2'],
    ['another word for the DM', '[Dungeon Master (Player 1)] I know where it is.\n[Beta] Then tell us.', 'DM', 'Beta'],
    ['accents and a colon', 'Zoë: I know where it is.\nBeta: Then tell us.', 'Zoë', 'Beta'],
    ['numbers', 'Speaker 1: I know where it is.\nSpeaker 2: Then tell us.', 'Speaker 1', 'Speaker 2'],
    ['bold names', '**Zuri:** I know where it is.\n**Beta:** Then tell us.', 'Zuri', 'Beta'],
  ])('knows a speaker by %s, and never swaps two', (_, source, one, two) => {
    const [first, second] = ['I know where it is.', 'Then tell us.']
    expect(lineChecker(source)([turn(one, first), turn(two, second)])).toHaveLength(2)
    expect(lineChecker(source)([turn(two, first), turn(one, second)])).toBeNull()
  })

  it('credits a character nobody is tagged as only with the DM’s lines', () => {
    expect(check([FEED, turn('A goblin', 'I always feed the mule.')])).toBeNull()
  })

  it.each(['[Zuri] I know [unclear] where it is.', '[Zuri] [snorts] I know where it is.', '[Zuri] I know [loud]\nwhere it is.', '[Zuri] I *know* where it is.'])(
    'does not take a note in the line for a speaker: %s',
    (line) => {
      expect(lineChecker(`${line}\n[Beta] Then tell us.`)([turn('Zuri', 'I know where it is.'), turn('Beta', 'Then tell us.')])).toHaveLength(2)
    },
  )

  it('does not count the same words twice', () => {
    expect(check([turn('Dungeon Master', 'The mule looks up. More, it says.'), turn('The mule', 'More')])).toBeNull()
  })

  it('needs two people', () => {
    expect(check([FEED, CLOAK])).toBeNull()
    expect(check([])).toBeNull()
  })

  it('checks a chronicle’s prose, which has no speaker tags', () => {
    const prose = '"Did you feed the mule?" asked Meera.\n\nRagnhild shrugged. "Always," he said.'
    const turns = [turn('Meera', 'Did you feed the mule?'), turn('Ragnhild', 'Always,')]
    expect(lineChecker(prose)(turns)).toEqual(turns)
  })
})

describe('readMoments', () => {
  const check = lineChecker(SOURCE)

  it('reads plain descriptions, as every model gave before, and adds no field', () => {
    expect(readMoments({ jests: ['The mule ate a cloak. [loud]', 7, ''], gore: undefined }, check)).toEqual({
      jests: ['The mule ate a cloak.'],
      gore: [],
    })
  })

  it('keeps the entry and drops only the lines when they do not check out', () => {
    const read = readMoments(
      {
        jests: [{ moment: 'The mule ate a cloak.', exchange: [FEED, ALWAYS] }, { moment: 'Made up.', exchange: [FEED, turn('Ragnhild', 'Never.')] }],
        gore: [{ exchange: [FEED, ALWAYS] }, { moment: 'Teeth.' }],
      },
      check,
    )
    expect(read).toEqual({
      jests: ['The mule ate a cloak.', 'Made up.'],
      gore: ['Teeth.'],
      exchanges: { 'The mule ate a cloak.': [FEED, ALWAYS] },
    })
  })
})

describe('keepExchanges', () => {
  const extras = { jests: ['a'], gore: ['b'], quotes: [] }

  it('drops what belongs to no entry, and the field when nothing is left', () => {
    expect(keepExchanges(extras, { a: [FEED, ALWAYS], gone: [FEED, ALWAYS] })).toEqual({
      ...extras,
      exchanges: { a: [FEED, ALWAYS] },
    })
    expect(keepExchanges({ ...extras, exchanges: { gone: [FEED, ALWAYS] } }, undefined)).toEqual(extras)
  })

  it('survives a damaged saved copy', () => {
    for (const bad of [null, 'x', [], { a: 'x' }, { a: [{ speaker: 1 }] }]) expect(keepExchanges(extras, bad)).toEqual(extras)
  })
})

describe('reading an entry', () => {
  it('has no lines on a session saved before they were kept', () => {
    expect(linesBehind({}, 'a')).toEqual([])
    expect(linesBehind(null, 'a')).toEqual([])
    expect(linesBehind({ exchanges: {} }, 'constructor')).toEqual([])
  })

  it('reads a damaged copy as having none', () => {
    for (const bad of [null, 'x', [null], [{ speaker: 1 }]]) expect(linesBehind({ exchanges: { a: bad } } as never, 'a')).toEqual([])
    expect(entryToPlainText({}, 'a')).toBe('a')
  })

  it('puts the lines after the description', () => {
    expect(entryToPlainText({ exchanges: { a: [HUNGRY, FEED] } }, 'a')).toBe(
      `a Ragnhild: "It's a very hungry mule." / Meera: "Did you feed the mule this morning?"`,
    )
  })
})
