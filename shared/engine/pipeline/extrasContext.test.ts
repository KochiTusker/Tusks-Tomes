import { describe, expect, it } from 'vitest'
import {
  EXTRAS_MARGIN_MAX_CHARS,
  MAX_REACTION_HINTS,
  extrasEarlier,
  extrasMargins,
  findReactionHints,
  formatReactionHints,
  isLaughter,
} from './extrasContext.js'
import { EXTRAS_EARLIER_MAX_CHARS } from '../providers/chunking.js'
import { phase4Extras, phase4ExtrasLocal } from './prompts.js'

// Invented dialogue on the synthetic cast. Never paste real session lines
// into a fixture: they are private player dialogue and this tree ships publicly.

const line = (speaker: string, text: string) => `[${speaker}] ${text}`

describe('extrasMargins', () => {
  const chunks = [
    Array.from({ length: 400 }, (_, i) => line('Meera', `first chunk line ${i}`)).join('\n'),
    Array.from({ length: 400 }, (_, i) => line('Ragnhild', `middle chunk line ${i}`)).join('\n'),
    Array.from({ length: 400 }, (_, i) => line('Wiktoria', `last chunk line ${i}`)).join('\n'),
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
    expect(before.startsWith('[Meera] first chunk line ')).toBe(true)
    expect(before.endsWith('first chunk line 399')).toBe(true)
    expect(after.startsWith('[Wiktoria] last chunk line 0\n')).toBe(true)
    expect(after.endsWith(')')).toBe(false)
    expect(after.split('\n').every((l) => /^\[Wiktoria\] last chunk line \d+$/.test(l))).toBe(true)
  })

  it('scales the margin down for small chunks', () => {
    const small = ['a'.repeat(50) + '\n' + 'b'.repeat(50), 'c'.repeat(1000), 'd'.repeat(50)]
    expect(extrasMargins(small, 1).before.length).toBeLessThanOrEqual(100)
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
      line('Meera', 'Did you feed the mule?'),
      line('Ragnhild', 'Have you heard of a window, Meera?'),
      line('Wiktoria', 'Hahaha'),
      line('Meera', 'ha ha ha oh my god'),
      line('DM (DM)', 'Okay, roll initiative.'),
    ].join('\n')
    const hints = findReactionHints(chunk)
    expect(hints).toHaveLength(1)
    expect(hints[0].anchor).toEqual({ speaker: 'Ragnhild', text: 'Have you heard of a window, Meera?' })
    expect(hints[0].laughers).toEqual(['Wiktoria', 'Meera'])
  })

  it('treats laughter after words on the same line as the speaker laughing at their own line', () => {
    const hints = findReactionHints(line('Wiktoria', 'I punch the duck. Hahaha'))
    expect(hints[0].anchor.text).toBe('I punch the duck. Hahaha')
  })

  it('treats a line that opens with laughter as a reaction to the line before', () => {
    const chunk = [line('Meera', 'I brought a spoon.'), line('Ragnhild', "Hahaha, you can't fight with a spoon")].join('\n')
    expect(findReactionHints(chunk)[0].anchor.speaker).toBe('Meera')
  })

  it('uses the margin for the anchor but does not report laughter inside it', () => {
    const before = [line('Meera', 'old joke'), line('Ragnhild', 'hahaha'), line('Meera', 'And then I sat on it.')].join('\n')
    const chunk = [line('Wiktoria', 'lol'), line('Ragnhild', 'Moving on.')].join('\n')
    const hints = findReactionHints(chunk, before)
    expect(hints).toHaveLength(1)
    expect(hints[0].anchor.text).toBe('And then I sat on it.')
  })

  it('handles plain text without speaker tags', () => {
    const hints = findReactionHints('So I bribed the goose.\nhahaha')
    expect(hints[0]).toEqual({ anchor: { speaker: '', text: 'So I bribed the goose.' }, laughers: ['(unnamed)'], loud: [] })
  })

  it('never drops a laugh to make room for raised voices', () => {
    const lines: string[] = []
    for (let i = 0; i < MAX_REACTION_HINTS * 3; i++) lines.push(...['Meera', 'Wiktoria', 'Ragnhild', 'Kit'].map((who) => line(who, 'Charge! [loud]')), line('Kit', 'anyway'), line('Kit', `so, ${i}`))
    for (let i = 0; i < 6; i++) lines.push(line('Meera', `joke ${i}`), line('Ragnhild', 'haha'), line('Kit', 'anyway'))
    expect(findReactionHints(lines.join('\n')).filter((h) => h.laughers.length > 0)).toHaveLength(6)
  })

  it('keeps only the strongest reactions, in source order', () => {
    const lines: string[] = []
    for (let i = 0; i < MAX_REACTION_HINTS + 5; i++) {
      lines.push(line('Meera', `joke ${i}`), line('Ragnhild', 'haha'))
      if (i === MAX_REACTION_HINTS + 4) lines.push(line('Wiktoria', 'hahaha'), line('Kit', 'lol'))
      lines.push(line('Meera', 'anyway'))
    }
    const hints = findReactionHints(lines.join('\n'))
    expect(hints).toHaveLength(MAX_REACTION_HINTS)
    expect(hints[hints.length - 1].anchor.text).toBe(`joke ${MAX_REACTION_HINTS + 4}`)
    expect(hints[hints.length - 1].laughers).toHaveLength(3)
  })

  it('finds nothing in a chunk with no laughter', () => {
    expect(findReactionHints([line('Meera', 'We march.'), line('Ragnhild', 'Ha! Fine.')].join('\n'))).toEqual([])
  })
})

describe('findReactionHints — loudness markers', () => {
  it('treats a short loud line as a reaction to the line before it, and joins it to the laughter', () => {
    const chunk = [
      line('Meera', 'I sold the mule to the mule.'),
      line('Ragnhild', 'WHAT?! [loud]'),
      line('Wiktoria', 'hahaha [loud]'),
      line('Kit', 'Roll for it.'),
    ].join('\n')
    const hints = findReactionHints(chunk)
    expect(hints).toEqual([
      { anchor: { speaker: 'Meera', text: 'I sold the mule to the mule.' }, laughers: ['Wiktoria'], loud: ['Ragnhild', 'Wiktoria'] },
    ])
  })

  it('anchors a long loud line on itself and strips the marker from the anchor', () => {
    const hints = findReactionHints(line('Meera', 'I am going to punch the dragon in its stupid face [loud]'))
    expect(hints).toEqual([
      { anchor: { speaker: 'Meera', text: 'I am going to punch the dragon in its stupid face' }, laughers: [], loud: ['Meera'] },
    ])
  })

  it('ranks laughter with a spike above either alone when trimming', () => {
    const lines: string[] = []
    for (let i = 0; i < MAX_REACTION_HINTS; i++) lines.push(line('Meera', `joke ${i}`), line('Ragnhild', 'haha'), line('Kit', 'anyway'))
    lines.push(line('Meera', 'the big one'), line('Ragnhild', 'haha [loud]'), line('Kit', 'anyway'))
    const hints = findReactionHints(lines.join('\n'))
    expect(hints).toHaveLength(MAX_REACTION_HINTS)
    expect(hints[hints.length - 1].anchor.text).toBe('the big one')
  })
})

describe('extrasEarlier', () => {
  const previous = Array.from({ length: 2000 }, (_, i) => line('Meera', `line ${i}`)).join('\n')
  const chunks = [previous, 'x'.repeat(30_000)]

  it('ends where the margin begins, on whole lines, and stays within its limit', () => {
    const earlier = extrasEarlier(chunks, 1)
    const { before } = extrasMargins(chunks, 1)
    expect(previous.endsWith(`${earlier}\n${before}`)).toBe(true)
    expect(earlier.startsWith('[Meera] line ')).toBe(true)
    expect(earlier.length).toBeLessThanOrEqual(EXTRAS_EARLIER_MAX_CHARS)
    expect(earlier.length).toBeGreaterThan(EXTRAS_EARLIER_MAX_CHARS - 100)
  })

  it('is empty for the first part, and when the margin holds the whole part before', () => {
    expect(extrasEarlier(chunks, 0)).toBe('')
    expect(extrasEarlier(['[Meera] Hello.', 'x'.repeat(30_000)], 1)).toBe('')
  })
})

describe('formatReactionHints', () => {
  it('renders one bullet per hint and clips long anchors', () => {
    const out = formatReactionHints([
      { anchor: { speaker: 'Ragnhild', text: 'Window.' }, laughers: ['Wiktoria', 'Meera'], loud: [] },
      { anchor: { speaker: '', text: 'x'.repeat(300) }, laughers: ['Kit'], loud: [] },
      { anchor: { speaker: 'Kit', text: 'Run.' }, laughers: ['Meera'], loud: ['Meera', 'Ragnhild'] },
    ])
    const [a, b, c] = out.split('\n')
    expect(c).toBe('- after [Kit] "Run." — [Meera] laughed; 2 people got loud ([Meera], [Ragnhild])')
    expect(a).toBe('- after [Ragnhild] "Window." — 2 people laughed ([Wiktoria], [Meera])')
    expect(b.length).toBeLessThan(200)
    expect(b.endsWith('…" — [Kit] laughed')).toBe(true)
  })
})

describe('phase 4 prompts with surroundings', () => {
  const base = { groundedChunk: 'THE CHUNK', dmAnswers: {}, kbConcat: '', index: 1, total: 3 }
  const extra = { contextBefore: 'BEFORE LINES', contextAfter: 'AFTER LINES', reactionHints: '- after [Ragnhild] "x" — [Kit] laughed' }

  it.each([
    ['cloud', phase4Extras],
    ['local', phase4ExtrasLocal],
  ] as const)('%s: places the margins around the chunk and lists the reactions', (_name, fn) => {
    const p = fn({ ...base, ...extra })
    expect(p.indexOf('BEFORE LINES')).toBeLessThan(p.indexOf('THE CHUNK'))
    expect(p.indexOf('AFTER LINES')).toBeGreaterThan(p.indexOf('THE CHUNK'))
    expect(p).toContain('WHERE THE TABLE LAUGHED')
    expect(p).toContain('- after [Ragnhild] "x" — [Kit] laughed')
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

  it('cloud: shows what came earlier as background, above the margin, and only when given', () => {
    const p = phase4Extras({ ...base, ...extra, earlier: 'MUCH EARLIER' })
    expect(p).toContain('exchange in them.\nMUCH EARLIER')
    expect(p.indexOf('MUCH EARLIER')).toBeLessThan(p.indexOf('BEFORE LINES'))
    expect(phase4Extras({ ...base, ...extra })).not.toContain('BACKGROUND ONLY')
  })

  it('cloud: asks for innuendo and sarcasm in a transcript, where the reactions are, and not in finished prose', () => {
    expect(phase4Extras(base)).toContain("# LINES THAT DON'T MEAN WHAT THEY SAY")
    expect(phase4Extras({ ...base, sourceKind: 'chronicle' })).not.toContain("# LINES THAT DON'T MEAN")
  })

  it('cloud: frames chronicle margins as prose', () => {
    expect(phase4Extras({ ...base, ...extra, sourceKind: 'chronicle' })).toContain('(the prose just before this chunk)')
  })
})
