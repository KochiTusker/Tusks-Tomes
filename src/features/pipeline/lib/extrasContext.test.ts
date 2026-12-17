import { describe, expect, it } from 'vitest'
import {
  EXTRAS_MARGIN_MAX_CHARS,
  MAX_REACTION_HINTS,
  extrasMargins,
  findReactionHints,
  formatReactionHints,
  isLaughter,
} from './extrasContext'
import { phase4Extras, phase4ExtrasLocal } from './prompts'

// Invented dialogue on the synthetic cast. Never paste real session lines
// into a fixture: they are private player dialogue and this tree ships publicly.

const line = (speaker: string, text: string) => `[${speaker}] ${text}`

describe('extrasMargins', () => {
  const chunks = [
    Array.from({ length: 400 }, (_, i) => line('Emeka', `first chunk line ${i}`)).join('\n'),
    Array.from({ length: 400 }, (_, i) => line('Lucian', `middle chunk line ${i}`)).join('\n'),
    Array.from({ length: 400 }, (_, i) => line('Vesna', `last chunk line ${i}`)).join('\n'),
  ]

  it('gives the first chunk only a margin after, and the last only a margin before', () => {
    expect(extrasMargins(chunks, 0).before).toBe('')
    expect(extrasMargins(chunks, 0).after).not.toBe('')
    expect(extrasMargins(chunks, 2).before).not.toBe('')
    expect(extrasMargins(chunks, 2).after).toBe('')
  })

  it('takes the tail of the previous chunk and the head of the next, on whole lines', () => {
    const { before, after } = extrasMargins(chunks, 1)
    expect(before.length).toBeLessThanOrEqual(EXTRAS_MARGIN_MAX_CHARS)
    expect(after.length).toBeLessThanOrEqual(EXTRAS_MARGIN_MAX_CHARS)
    expect(before.startsWith('[Emeka] first chunk line ')).toBe(true)
    expect(before.endsWith('first chunk line 399')).toBe(true)
    expect(after.startsWith('[Vesna] last chunk line 0\n')).toBe(true)
    expect(after.endsWith(')')).toBe(false)
    expect(after.split('\n').every((l) => /^\[Vesna\] last chunk line \d+$/.test(l))).toBe(true)
  })

  it('scales the margin down for small chunks', () => {
    const small = ['a'.repeat(50) + '\n' + 'b'.repeat(50), 'c'.repeat(1000), 'd'.repeat(50)]
    expect(extrasMargins(small, 1).before.length).toBeLessThanOrEqual(100)
  })

  it('takes a fused span’s margins from either side of the whole span', () => {
    const { before, after } = extrasMargins(chunks, 0, 1)
    expect(before).toBe('')
    expect(after.startsWith('[Vesna]')).toBe(true)
  })
})

describe('isLaughter', () => {
  it.each(['Hahaha!', 'ha ha ha', 'Ha, ha, ha.', 'ahaha', 'hehe', 'lol', 'LMAO', '(laughs)', '[Laughter]', '*giggles*'])(
    'recognises %s',
    (t) => expect(isLaughter(t)).toBe(true),
  )

  it.each(['Ha! Got you.', 'the hall is hallowed', 'Shahar is here', 'he said no', 'lollipop'])(
    'ignores %s',
    (t) => expect(isLaughter(t)).toBe(false),
  )
})

describe('findReactionHints', () => {
  it('ties a burst of laughter to the line before it and counts who laughed', () => {
    const chunk = [
      line('Emeka', 'Did you feed the mule?'),
      line('Lucian', 'Have you heard of a window, Emeka?'),
      line('Vesna', 'Hahaha'),
      line('Emeka', 'ha ha ha oh my god'),
      line('DM (DM)', 'Okay, roll initiative.'),
    ].join('\n')
    const hints = findReactionHints(chunk)
    expect(hints).toHaveLength(1)
    expect(hints[0].anchor).toEqual({ speaker: 'Lucian', text: 'Have you heard of a window, Emeka?' })
    expect(hints[0].laughers).toEqual(['Vesna', 'Emeka'])
  })

  it('treats laughter after words on the same line as the speaker laughing at their own line', () => {
    const hints = findReactionHints(line('Vesna', 'I punch the duck. Hahaha'))
    expect(hints[0].anchor.text).toBe('I punch the duck. Hahaha')
  })

  it('treats a line that opens with laughter as a reaction to the line before', () => {
    const chunk = [line('Emeka', 'I brought a spoon.'), line('Lucian', "Hahaha, you can't fight with a spoon")].join('\n')
    expect(findReactionHints(chunk)[0].anchor.speaker).toBe('Emeka')
  })

  it('uses the margin for the anchor but does not report laughter inside it', () => {
    const before = [line('Emeka', 'old joke'), line('Lucian', 'hahaha'), line('Emeka', 'And then I sat on it.')].join('\n')
    const chunk = [line('Vesna', 'lol'), line('Lucian', 'Moving on.')].join('\n')
    const hints = findReactionHints(chunk, before)
    expect(hints).toHaveLength(1)
    expect(hints[0].anchor.text).toBe('And then I sat on it.')
  })

  it('handles plain text without speaker tags', () => {
    const hints = findReactionHints('So I bribed the goose.\nhahaha')
    expect(hints[0]).toEqual({ anchor: { speaker: '', text: 'So I bribed the goose.' }, laughers: ['(unnamed)'], loud: [] })
  })

  it('keeps only the strongest reactions, in source order', () => {
    const lines: string[] = []
    for (let i = 0; i < MAX_REACTION_HINTS + 5; i++) {
      lines.push(line('Emeka', `joke ${i}`), line('Lucian', 'haha'))
      if (i === MAX_REACTION_HINTS + 4) lines.push(line('Vesna', 'hahaha'), line('Kit', 'lol'))
      lines.push(line('Emeka', 'anyway'))
    }
    const hints = findReactionHints(lines.join('\n'))
    expect(hints).toHaveLength(MAX_REACTION_HINTS)
    expect(hints[hints.length - 1].anchor.text).toBe(`joke ${MAX_REACTION_HINTS + 4}`)
    expect(hints[hints.length - 1].laughers).toHaveLength(3)
  })

  it('finds nothing in a chunk with no laughter', () => {
    expect(findReactionHints([line('Emeka', 'We march.'), line('Lucian', 'Ha! Fine.')].join('\n'))).toEqual([])
  })
})

describe('findReactionHints — loudness markers', () => {
  it('treats a short loud line as a reaction to the line before it, and joins it to the laughter', () => {
    const chunk = [
      line('Emeka', 'I sold the mule to the mule.'),
      line('Lucian', 'WHAT?! [loud]'),
      line('Vesna', 'hahaha [loud]'),
      line('Kit', 'Roll for it.'),
    ].join('\n')
    const hints = findReactionHints(chunk)
    expect(hints).toEqual([
      { anchor: { speaker: 'Emeka', text: 'I sold the mule to the mule.' }, laughers: ['Vesna'], loud: ['Lucian', 'Vesna'] },
    ])
  })

  it('anchors a long loud line on itself and strips the marker from the anchor', () => {
    const hints = findReactionHints(line('Emeka', 'I am going to punch the dragon in its stupid face [loud]'))
    expect(hints).toEqual([
      { anchor: { speaker: 'Emeka', text: 'I am going to punch the dragon in its stupid face' }, laughers: [], loud: ['Emeka'] },
    ])
  })

  it('ranks laughter with a spike above either alone when trimming', () => {
    const lines: string[] = []
    for (let i = 0; i < MAX_REACTION_HINTS; i++) lines.push(line('Emeka', `joke ${i}`), line('Lucian', 'haha'), line('Kit', 'anyway'))
    lines.push(line('Emeka', 'the big one'), line('Lucian', 'haha [loud]'), line('Kit', 'anyway'))
    const hints = findReactionHints(lines.join('\n'))
    expect(hints).toHaveLength(MAX_REACTION_HINTS)
    expect(hints[hints.length - 1].anchor.text).toBe('the big one')
  })
})

describe('formatReactionHints', () => {
  it('renders one bullet per hint and clips long anchors', () => {
    const out = formatReactionHints([
      { anchor: { speaker: 'Lucian', text: 'Window.' }, laughers: ['Vesna', 'Emeka'], loud: [] },
      { anchor: { speaker: '', text: 'x'.repeat(300) }, laughers: ['Kit'], loud: [] },
      { anchor: { speaker: 'Kit', text: 'Run.' }, laughers: ['Emeka'], loud: ['Emeka', 'Lucian'] },
    ])
    const [a, b, c] = out.split('\n')
    expect(c).toBe('- after [Kit] "Run." — Emeka laughed; 2 people got loud (Emeka, Lucian)')
    expect(a).toBe('- after [Lucian] "Window." — 2 people laughed (Vesna, Emeka)')
    expect(b.length).toBeLessThan(200)
    expect(b.endsWith('…" — Kit laughed')).toBe(true)
  })
})

describe('phase 4 prompts with surroundings', () => {
  const base = { groundedChunk: 'THE CHUNK', dmAnswers: {}, kbConcat: '', index: 1, total: 3 }
  const extra = { contextBefore: 'BEFORE LINES', contextAfter: 'AFTER LINES', reactionHints: '- after [Lucian] "x" — Kit laughed' }

  it.each([
    ['cloud', phase4Extras],
    ['local', phase4ExtrasLocal],
  ] as const)('%s: places the margins around the chunk and lists the reactions', (_name, fn) => {
    const p = fn({ ...base, ...extra })
    expect(p.indexOf('BEFORE LINES')).toBeLessThan(p.indexOf('THE CHUNK'))
    expect(p.indexOf('AFTER LINES')).toBeGreaterThan(p.indexOf('THE CHUNK'))
    expect(p).toContain('WHERE THE TABLE LAUGHED')
    expect(p).toContain('- after [Lucian] "x" — Kit laughed')
  })

  it.each([
    ['cloud', phase4Extras],
    ['local', phase4ExtrasLocal],
  ] as const)('%s: adds none of it when there is nothing to add', (_name, fn) => {
    const p = fn(base)
    expect(p).not.toContain('CONTEXT BEFORE')
    expect(p).not.toContain('CONTEXT AFTER')
    expect(p).not.toContain('WHERE THE TABLE LAUGHED')
  })

  it.each([
    ['cloud', phase4Extras],
    ['local', phase4ExtrasLocal],
  ] as const)('%s: passes the user’s funny-moment notes as steering, only when given', (_name, fn) => {
    const p = fn({ ...base, funnyMoments: '  the goose bribe  ' })
    expect(p).toContain('FOUND FUNNY')
    expect(p).toContain('the goose bribe')
    expect(fn({ ...base, funnyMoments: '   ' })).not.toContain('FOUND FUNNY')
  })

  it('cloud: frames chronicle margins as prose', () => {
    expect(phase4Extras({ ...base, ...extra, sourceKind: 'chronicle' })).toContain('(the prose just before this chunk)')
  })
})
