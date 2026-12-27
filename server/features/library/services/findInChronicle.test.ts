import { describe, expect, it } from 'vitest'
import { foundAround, readSearch } from './findInChronicle.js'

const session = (chronicle: string, more = {}) => ({ campaign: 'Place-Alpha', sessionNumber: 3, chronicle, ...more })
const look = (chronicle: string, asked: string) => foundAround(session(chronicle), readSearch(asked)!)

describe('finding words in a session', () => {
  it.each([
    ['a curly apostrophe by a straight one', 'It was Elise’s comb.', "elise's"],
    ['a straight apostrophe by a curly one', "It was Elise's comb.", 'Elise’s'],
    ['an accent written as a mark of its own', 'E\u0301lan stood open.', 'elan'],
    ['an accent asked for as a mark of its own', 'Élan stood open.', 'e\u0301lan'],
    ['words with commas and quotes round them', 'A lantern hung there.', '"lantern", there!'],
    ['a number by itself', 'They paid 17 gold.', '17'],
    ['words in another script', '하나 둘', '하나'],
  ])('finds %s', (_name, text, asked) => {
    expect(look(text, asked)).toBe(text.normalize('NFC'))
  })

  it.each([
    ['part of a number', 'They paid 17 gold.', '7'],
    ['another syllable that starts alike', '하나 둘', '한'],
    ['one of two words', 'A lantern.', 'lantern rope'],
    ['another session that says the number', 'They paid 7 gold.', 'session 7'],
  ])('does not find %s', (_name, text, asked) => {
    expect(look(text, asked)).toBeNull()
  })

  it('goes by the session number however it is written, beside other words', () => {
    expect(look('A lantern.', 'Place-Alpha, session 3')).toBe('')
    expect(look('A lantern.', 'session 3 lantern')).toBe('A lantern.')
    expect(readSearch(' , ')).toBeNull()
    expect(readSearch(undefined)).toBeNull()
  })

  it('always shows the word it found, with or without spaces near it', () => {
    for (const gap of [' ', '\n', 'x', ''])
      for (const before of [0, 5, 69, 70, 71, 300]) {
        const text = `${`abcdefghi${gap}`.repeat(before)}Lantern${`${gap}abcdefghi`.repeat(before)}`
        expect(look(text, 'lantern'), `${JSON.stringify(gap)} ${before}`).toContain('Lantern')
      }
    expect(look(`${'one two three '.repeat(20)}lantern${' four five six'.repeat(20)}`, 'lantern')).toMatch(/^…(one|two|three) .* lantern four .* (four|five|six)…$/)
  })

  it('shows a heading without its marks', () => {
    expect(look('# The Bell\n\nIt rang 7 times.\n## After\nQuiet.', 'rang')).toBe('The Bell It rang 7 times. After Quiet.')
  })

  it('looks in the short version, the quotes and the transcript too', () => {
    const c = session('Nothing.', { condensed: { narrative: 'A comb.' }, extras: { jests: ['A rope.'] }, groundedTranscript: '(DM) A bell.' })
    for (const word of ['comb', 'rope', 'bell']) expect(foundAround(c, readSearch(word)!)).toContain(word)
    expect(foundAround(c, readSearch('comb bell')!)).toBe('A comb.')
  })

  it('finds what was said in a quote, not the labels on it', () => {
    const exchange = [{ speaker: 'PC-Beta', line: 'I kick the door in.', how: 'narrated' }, { speaker: 'PC-Alpha', line: 'Is that a nine?', how: 'table' }]
    const c = session('', { extras: { quotes: [{ speaker: 'PC-Beta & PC-Alpha', line: 'PC-Beta (narrating): I kick the door in. / PC-Alpha (table talk): "Is that a nine?"', exchange }, { speaker: 'PC-Alpha', line: 'Run!', how: 'table' }] } })
    for (const label of ['narrated', 'narrating', 'table']) expect(foundAround(c, readSearch(label)!)).toBeNull()
    for (const word of ['kick', 'nine', 'run']) expect(foundAround(c, readSearch(word)!)).toContain(word === 'run' ? 'Run' : word)
  })

  it('does not find a quote by what was decided about it, nor by the words it had before', () => {
    const c = session('', { extras: { quotes: [{ speaker: 'PC-Alpha', line: 'A goose.', choice: 'favourite', said: 'A juice.', was: { speaker: 'PC-Alpha', line: 'A juice.' } }] } })
    for (const word of ['favourite', 'juice']) expect(foundAround(c, readSearch(word)!)).toBeNull()
    expect(foundAround(c, readSearch('goose')!)).toContain('goose')
  })

  it('neither finds nor shows the marks a transcript carries for Extras', () => {
    const c = { ...session(''), groundedTranscript: '[PC-Beta] Since when? [loud] [table laughed]\n[PC-Alpha] Since dawn.' }
    expect(foundAround(c, readSearch('laughed')!)).toBeNull()
    expect(foundAround(c, readSearch('since')!)).toBe('[PC-Beta] Since when? [PC-Alpha] Since dawn.')
  })

  it('does not find what the user removed', () => {
    const c = session('', { extras: { quotes: [], jests: [], gore: [], removed: [{ list: 'jests', entry: 'A goose in a hat.', at: 0, when: '2027-01-01' }] } })
    expect(foundAround(c, readSearch('goose')!)).toBeNull()
  })
})
