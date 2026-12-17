import { describe, expect, it } from 'vitest'
import { applyCuration, countExtras, formatExtrasForCuration } from './extrasCuration'
import { phase4CurateExtras, phase4CurateExtrasLocal } from './prompts'
import type { ExtrasOutput } from './types'

// Invented lines on the synthetic cast; never real session dialogue.
const EXTRAS: ExtrasOutput = {
  quotes: [
    { speaker: 'Maeve', line: 'Have you heard of a window?', kind: 'funny' },
    {
      speaker: 'Eamon & Maeve',
      line: 'Eamon: "Why is it eating my cloak?" / Maeve: "Hungry mule."',
      kind: 'funny',
      context: 'The mule is loose.',
      exchange: [
        { speaker: 'Eamon', line: 'Why is it eating my cloak?' },
        { speaker: 'Maeve', line: 'Hungry mule.' },
      ],
    },
  ],
  jests: ['The mule ate Eamon’s cloak while Maeve blamed hunger.'],
  gore: ['A sentry fell from the wall.'],
}

describe('formatExtrasForCuration', () => {
  it('numbers every entry by list and shows each quote’s shape', () => {
    const out = formatExtrasForCuration(EXTRAS).split('\n')
    expect(out).toEqual([
      'Q1 [quote, funny, single line] Maeve: "Have you heard of a window?"',
      'Q2 [quote, funny, exchange of 2 turns] Eamon: "Why is it eating my cloak?" / Maeve: "Hungry mule." (context: The mule is loose.)',
      'J1 [jest] The mule ate Eamon’s cloak while Maeve blamed hunger.',
      'G1 [gore] A sentry fell from the wall.',
    ])
  })
})

describe('applyCuration', () => {
  it('keeps exactly the listed ids, in order, and never edits an entry', () => {
    const { extras, dropped } = applyCuration(EXTRAS, '{"keep": ["G1", "q2"]}')
    expect(extras).toEqual({ quotes: [EXTRAS.quotes[1]], jests: [], gore: EXTRAS.gore })
    expect(dropped).toBe(2)
  })

  it('ignores unknown ids', () => {
    expect(applyCuration(EXTRAS, '{"keep": ["Q1", "Q9", 4]}').extras.quotes).toEqual([EXTRAS.quotes[0]])
  })

  it.each(['not json', '{}', '{"keep": "Q1"}', '{"keep": []}', '{"keep": ["Z1"]}'])(
    'keeps everything when the answer is unusable: %s',
    (text) => {
      expect(applyCuration(EXTRAS, text)).toEqual({ extras: EXTRAS, dropped: 0 })
    },
  )

  it('counts entries across the three lists', () => {
    expect(countExtras(EXTRAS)).toBe(4)
  })
})

describe('curation prompts', () => {
  it.each([
    ['cloud', phase4CurateExtras],
    ['local', phase4CurateExtrasLocal],
  ] as const)('%s: carries the entries, and the notes only when given', (_n, fn) => {
    const withNotes = fn({ entries: 'Q1 [quote] x', funnyMoments: 'the mule bit' })
    expect(withNotes).toContain('Q1 [quote] x')
    expect(withNotes).toContain('the mule bit')
    expect(withNotes).toContain('{"keep"')
    expect(fn({ entries: 'Q1 [quote] x' })).not.toContain('FOUND FUNNY')
  })
})
