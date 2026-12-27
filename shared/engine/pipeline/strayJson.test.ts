import { describe, expect, it } from 'vitest'
import { readStrayJson, toldWithoutStrayJson } from './strayJson.js'

describe('leftovers of a JSON reply', () => {
  it('a list caught up in the story becomes points again, each once', () => {
    const narrative = 'The gate fell.\n\n"bulletPoints": [\n  "The gate fell.",\n  "PC-Alpha said \\"run\\"."\n]\n}\n\nThey ran.'
    expect(toldWithoutStrayJson({ narrative, bulletPoints: ['The gate fell.', 'Slept.'] })).toEqual({
      narrative: 'The gate fell.\n\nThey ran.',
      bulletPoints: ['The gate fell.', 'PC-Alpha said "run".', 'Slept.'],
    })
  })

  it('the same on one line, after the closing quote of the story', () => {
    expect(readStrayJson('They ran.", "bulletPoints": ["One.", "Two, too."]}')).toEqual({ text: 'They ran.', points: ['One.', 'Two, too.'] })
  })

  it('a whole reply shown as text keeps every sentence, and the marks in it', () => {
    const reply = '```json\n{\n"wordCount": 12,\n"narrative": "They ran.\nShe said "stop",\nand slept.",\n"title": "The [Gate]"\n}\n```'
    expect(readStrayJson(reply)).toEqual({ text: 'They ran.\nShe said "stop",\nand slept.\nThe [Gate]', points: [] })
  })

  it('points that are only wrapping are left out', () => {
    expect(toldWithoutStrayJson({ narrative: '', bulletPoints: ['{', '"narrative": "They ran.",', '"bulletPoints": [', '],', 'Slept.'] }).bulletPoints).toEqual(['They ran.', 'Slept.'])
  })

  it.each([
    '"Run!" said PC-Alpha.\n\n"Run", she said again,\nand they ran.',
    'He read the sign: "gate": closed.',
    'Three words: "Hold", "stand": both were lies.',
    '"halt": the word rang out.',
    '[The sign above read "closed"]',
    '"Down, down we go",\n"Deep, deep below",\nand the hall shook.',
    'A [sealed] door {odd}.\n\n***\n\n- one\n- two\n\n```\nrunes\n```',
    '',
  ])('ordinary prose is not touched: %j', (text) => {
    expect(readStrayJson(text)).toEqual({ text, points: [] })
    expect(toldWithoutStrayJson({ narrative: text, bulletPoints: ['a', text, 'a'] }).narrative).toBe(text)
  })
})
