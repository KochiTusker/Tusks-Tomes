import { describe, expect, it } from 'vitest'
import { buildRefusalMarker } from './refusalDetection.js'
import { holdsMarkedPart, joinAnswers, shortfall, stretchOf, withCutMark, withoutMarks, withoutTags } from './wholeAnswer.js'

// Every line has its own words, as talk does.
const line = (n: number) => `(PC-Alpha) Event ${n}: the ${['bell', 'gate', 'lamp', 'crow'][n % 4]}${n} rang over yard${n} while guard${n} counted coin${n} by door${n}.`
const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => line(from + i)).join('\n')
const PART = lines(1, 41)

describe('a copy of the part it was given', () => {
  it.each([
    ['the whole of it', PART, null],
    ['names corrected and a word restored in every line', PART.replace(/guard(\d+)/g, 'Gard$1 the watchman'), null],
    ['half of it, as if it were finished', lines(1, 20), 'cut'],
    ['four events left out of the middle', `${lines(1, 15)}\n${lines(23, 41)}`, 'cut'],
    ['the last quarter left out', lines(1, 31), 'cut'],
    ['a line of chat', 'Sure! Here is what I noticed about your session.', 'cut'],
    ['nothing', '', 'cut'],
  ])('%s', (_name, reply, expected) => {
    expect(shortfall(reply, PART, 'copy')).toBe(expected)
  })

  it('a part of a few lines is not judged by its length', () => {
    expect(shortfall('(DM) You wake.', '(DM) You all wake up now.', 'copy')).toBeNull()
  })
})

describe('the other answers', () => {
  const told = 'The bells rang until the lamps went out, and nobody in the yard spoke of it. '.repeat(6)

  it.each([
    ['told in its own words', told, null],
    ['next to nothing', 'The party went on.', 'thin'],
    ['a last sentence that breaks off', `${told}Then the gate swung and the first of them`, 'unfinished'],
    ['a short last line that breaks off', `${told}\n\nShe turned towards the`, 'unfinished'],
    ['a sign-off', `${told}\n\n— Your humble chronicler, PC-Alpha`, null],
    ['an ending', `${told}\n\n*The End*`, null],
    ['verse, which ends its lines as it likes', 'The bell rang out\nthe lamp went low\nthe yard lay still\nbeneath the snow\n'.repeat(5), null],
  ])('prose: %s', (_name, reply, expected) => {
    expect(shortfall(reply, PART, 'prose')).toBe(expected)
  })

  it('a rewrite that is blank is no rewrite, however short its part', () => {
    expect(shortfall(' ', 'The bell rang.', 'rewrite')).toBe('cut')
    expect(shortfall('', ' ', 'copy')).toBeNull()
  })

  it('a list that stops in the middle, or is not one', () => {
    expect(shortfall('[]', PART, 'list', { expectJson: '[' })).toBeNull()
    expect(shortfall('Sure! Let me look.', PART, 'list', { expectJson: '[' })).toBe('cut')
  })

  it('whatever it looks like, the provider saying so is enough', () => {
    for (const kind of ['copy', 'prose', 'list', 'condensed'] as const) expect(shortfall(PART, PART, kind, { cutShort: true })).toBe('cut')
  })
})

describe('asking in pieces', () => {
  it.each([PART, PART.replace(/\n/g, ' '), 'x'.repeat(900)])('neighbouring pieces meet without a gap', (text) => {
    const cuts = [0, 0.25, 0.5, 0.75, 1]
    const pieces = cuts.slice(1).map((to, i) => stretchOf(text, cuts[i], to))
    expect(pieces.join('')).toBe(text)
    expect(pieces.every((p) => p.length > 0)).toBe(true)
  })

  it('the marks of missing parts are not for an AI to read', () => {
    const chronicle = ['The bell rang.', buildRefusalMarker('phase3_chronicle', 1, 3, 'a-1').trim(), withCutMark('The lamp went', 2, 3, 'b-2')].join('\n\n')
    expect(withoutMarks(chronicle).trim()).toBe('The bell rang.\n\nThe lamp went')
    expect(withoutMarks('> ⚠️ A sign on the door.')).toBe('> ⚠️ A sign on the door.')
  })

  it('the tags Repair looks for are not for a person to read', () => {
    expect(withoutTags(withCutMark('The lamp went', 2, 3, 'b-2'))).toMatch(/^The lamp went\n\n> ⚠️ .*\n$/)
  })

  it('a part that Repair looks for is known in every piece it runs through', () => {
    const chronicle = ['Before.', ...withCutMark('One.\n\nTwo.\n\nThree.', 1, 3, 'b-2').split('\n\n'), 'After.', buildRefusalMarker('phase3_chronicle', 2, 3, 'c-3').trim(), 'Last.']
    expect(holdsMarkedPart(chronicle)).toEqual([false, true, true, true, true, false, true, false])
  })

  it('joins prose, lists and the lists of an object', () => {
    expect(joinAnswers(['One. ', '\nTwo.'])).toBe('One.\n\nTwo.')
    expect(joinAnswers(['[1]', '```json\n[2]\n```'], '[')).toBe('[1,2]')
    expect(JSON.parse(joinAnswers(['{"jests":["a"],"gore":[]}', '{"jests":["b"],"quotes":[1]}'], '{'))).toEqual({ jests: ['a', 'b'], gore: [], quotes: [1] })
  })
})
