import { describe, expect, it } from 'vitest'
import { applyCuration, countExtras, formatExtrasForCuration } from './extrasCuration.js'
import { phase4CurateExtras, phase4CurateExtrasLocal } from './prompts.js'
import type { ExtrasOutput } from './types.js'

// Invented lines on the synthetic cast; never real session dialogue.
const EXTRAS: ExtrasOutput = {
  quotes: [
    { speaker: 'Ragnhild', line: 'Have you heard of a window?', kind: 'funny' },
    {
      speaker: 'Meera & Ragnhild',
      line: 'Meera: "Why is it eating my cloak?" / Ragnhild: "Hungry mule."',
      kind: 'funny',
      context: 'The mule is loose.',
      exchange: [
        { speaker: 'Meera', line: 'Why is it eating my cloak?' },
        { speaker: 'Ragnhild', line: 'Hungry mule.' },
      ],
    },
  ],
  jests: ['The mule ate Meera’s cloak while Ragnhild blamed hunger.'],
  gore: ['A sentry fell from the wall.'],
}

describe('formatExtrasForCuration', () => {
  it('numbers every entry by list and shows each quote’s shape', () => {
    const out = formatExtrasForCuration(EXTRAS).split('\n')
    expect(out).toEqual([
      'Q1 [quote, funny, single line] Ragnhild: "Have you heard of a window?"',
      'Q2 [quote, funny, exchange of 2 turns] Meera: "Why is it eating my cloak?" / Ragnhild: "Hungry mule." (context: The mule is loose.)',
      'J1 [jest] The mule ate Meera’s cloak while Ragnhild blamed hunger.',
      'G1 [gore] A sentry fell from the wall.',
    ])
  })
})

describe('the lines behind a jest or gore entry', () => {
  const lines = EXTRAS.quotes[1].exchange!
  const extras: ExtrasOutput = { ...EXTRAS, exchanges: { [EXTRAS.jests[0]]: lines, [EXTRAS.gore[0]]: lines } }

  it('are mentioned to the final pick, not sent again', () => {
    const out = formatExtrasForCuration(extras)
    expect(out).toContain('J1 [jest, with its exchange of 2 turns] The mule ate')
    expect(out).toContain('G1 [gore, with its exchange of 2 turns] A sentry')
  })

  it('stay with a kept entry and go with a dropped one', () => {
    expect(applyCuration(extras, '{"keep": ["G1"]}').extras.exchanges).toEqual({ [EXTRAS.gore[0]]: lines })
    expect(applyCuration(extras, '{"keep": ["Q1"]}').extras).not.toHaveProperty('exchanges')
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

  it.each(['', 'not json', '{}', '{"keep": "Q1"}', '{"keep": []}', '{"keep": ["Z1"]}'])(
    'keeps everything, and says so, when the answer is unusable: %s',
    (text) => {
      expect(applyCuration(EXTRAS, text)).toEqual({ extras: EXTRAS, dropped: 0, unread: true })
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
