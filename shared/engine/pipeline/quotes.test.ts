import { describe, expect, it } from 'vitest'
import {
  appendNovelQuotes,
  exchangeSpeakers,
  flattenExchange,
  MAX_EXCHANGE_TURNS,
  normalizeQuote,
  normalizeQuoteKind,
  normalizeQuotes,
  quoteKeys,
  quoteToPlainText,
  shownQuote,
  shownTurns,
} from './quotes.js'
import type { Quote } from './types.js'

// The case the exchange shape exists for: a three-hander where no single line
// is funny alone — a plain question, a flat denial, a deadpan interjection —
// but the volley is. Judged line-by-line, extraction drops all of it.
//
// Invented dialogue on the synthetic cast. Never paste real session lines
// into a fixture: they are private player dialogue and this tree ships
// publicly.
const MULE_EXCHANGE = {
  kind: 'funny',
  exchange: [
    { speaker: 'Meera', line: 'Did you feed the mule this morning?' },
    { speaker: 'Ragnhild', line: 'I always feed the mule.' },
    { speaker: 'Meera', line: 'Then why is it eating my cloak?' },
    { speaker: 'Ragnhild', line: "It's a very hungry mule. That is not on me." },
    { speaker: 'Wiktoria', line: "You can't even see the mule from here." },
    { speaker: 'Ragnhild', line: 'Have you heard of a window, Wiktoria?' },
  ],
}

describe('normalizeQuoteKind', () => {
  it('passes through the three valid kinds', () => {
    expect(normalizeQuoteKind('funny')).toBe('funny')
    expect(normalizeQuoteKind('stupid')).toBe('stupid')
    expect(normalizeQuoteKind('dark')).toBe('dark')
  })

  it('falls back to funny for missing or unknown kinds', () => {
    expect(normalizeQuoteKind(undefined)).toBe('funny')
    expect(normalizeQuoteKind('hilarious')).toBe('funny')
    expect(normalizeQuoteKind(7)).toBe('funny')
  })
})

describe('how a line was said', () => {
  it('is kept from the answer, and anything unknown reads as speech', () => {
    expect(normalizeQuote({ speaker: 'Wiktoria', line: 'I kick the door in.', how: 'narrated' })).toMatchObject({ how: 'narrated' })
    expect(normalizeQuote({ speaker: 'Wiktoria', line: 'I kick the door in.', how: ' Narrated' })).toMatchObject({ how: 'narrated' })
    for (const how of [undefined, 'speech', 7]) expect(normalizeQuote({ speaker: 'Wiktoria', line: 'Run!', how })).not.toHaveProperty('how')
  })

  it('is not lost when another copy of the quote leaves it out', () => {
    const line = { speaker: 'Wiktoria', line: 'I kick the door in.' }
    const narrated = normalizeQuote({ ...line, how: 'narrated' })!
    const fuller = normalizeQuote({ exchange: [line, { speaker: 'Meera', line: 'Knock first!' }] })!
    expect(appendNovelQuotes([normalizeQuote(line)!], [narrated])).toMatchObject([{ how: 'narrated' }])
    expect(appendNovelQuotes([narrated], [fuller])).toMatchObject([{ line: 'Wiktoria (narrating): I kick the door in. / Meera: "Knock first!"', exchange: [{ how: 'narrated' }, {}] }])
  })

  it('puts quote marks only round what was spoken', () => {
    const shown = (how?: 'narrated' | 'table') => shownQuote({ speaker: 'Wiktoria', line: 'Run!', ...(how && { how }) })
    expect(shown()).toEqual([{ who: 'Wiktoria', words: '"Run!"' }])
    expect(shown('narrated')).toEqual([{ who: 'Wiktoria (narrating)', words: 'Run!' }])
    expect(shown('table')).toEqual([{ who: 'Wiktoria (table talk)', words: '"Run!"' }])
  })
})

describe('what one person said and did in a row', () => {
  const by = (speaker: string) => (line: string, how?: 'narrated' | 'table') => ({ speaker, line, ...(how && { how }) })
  const [wiktoria, meera] = [by('Wiktoria'), by('Meera')]
  const shown = (...turns: Parameters<typeof shownTurns>[0]) => shownTurns(turns).map(({ who, words }) => `${who}: ${words}`)

  it('is one line, the narration without quote marks', () => {
    expect(shown(wiktoria('I lean in and say,', 'narrated'), wiktoria("you're next."))).toEqual([`Wiktoria: I lean in and say, "you're next."`])
  })

  it('says where the player starts talking to the table, and where the character is back', () => {
    expect(shown(wiktoria('Halt!'), wiktoria('Is that a nine?', 'table'), wiktoria('I wave.', 'narrated'), wiktoria('Really?', 'table'), wiktoria('Halt, I said!'))).toEqual([
      'Wiktoria: "Halt!" (table talk) "Is that a nine?" I wave. "Really?" (in character) "Halt, I said!"',
    ])
    expect(shown(wiktoria('Can I?', 'table'), wiktoria('I jump.', 'narrated'))).toEqual(['Wiktoria: (table talk) "Can I?" I jump.'])
  })

  it('keeps the one label when it was all said the same way', () => {
    expect(shown(meera('No.', 'table'), meera('Still no.', 'table'))).toEqual(['Meera (table talk): "No. Still no."'])
    expect(shown(meera('I sit.', 'narrated'), meera('I wait.', 'narrated'))).toEqual(['Meera (narrating): I sit. I wait.'])
    expect(shown(meera('Run!'), meera('Now!'))).toEqual(['Meera: "Run! Now!"'])
  })

  it('never crosses what somebody else said, and changes nothing saved', () => {
    const turns = [wiktoria('Halt!'), meera('Who?'), wiktoria('You.')]
    expect(shown(...turns)).toEqual(['Wiktoria: "Halt!"', 'Meera: "Who?"', 'Wiktoria: "You."'])
    const q = normalizeQuote({ exchange: [wiktoria('I lean in and say,', 'narrated'), wiktoria("you're next.")], context: 'The thief is cornered.' })!
    expect(quoteToPlainText(q)).toBe(`(The thief is cornered.) Wiktoria: I lean in and say, "you're next."`)
    expect(q.exchange).toEqual([wiktoria('I lean in and say,', 'narrated'), wiktoria("you're next.")])
    expect(q.line).toBe(`Wiktoria (narrating): I lean in and say, / Wiktoria: "you're next."`)
  })
})

describe('normalizeQuote — single line', () => {
  it('keeps the flat shape and trims', () => {
    expect(normalizeQuote({ speaker: '  Wiktoria ', line: " that's a rock ", kind: 'stupid' })).toEqual({
      speaker: 'Wiktoria',
      line: "that's a rock",
      kind: 'stupid',
    })
  })

  it('drops entries missing a speaker or a line', () => {
    expect(normalizeQuote({ speaker: 'Wiktoria' })).toBeNull()
    expect(normalizeQuote({ line: 'orphaned' })).toBeNull()
    expect(normalizeQuote({ speaker: '  ', line: '  ' })).toBeNull()
    expect(normalizeQuote('not an object')).toBeNull()
    expect(normalizeQuote(null)).toBeNull()
  })

  it('carries an optional context sentence', () => {
    expect(normalizeQuote({ speaker: 'Ragnhild', line: 'Much obliged.', context: ' He had just been healed. ' }))
      .toEqual({ speaker: 'Ragnhild', line: 'Much obliged.', kind: 'funny', context: 'He had just been healed.' })
  })

  it('omits context entirely when blank', () => {
    expect(normalizeQuote({ speaker: 'Wiktoria', line: 'no', context: '   ' })).not.toHaveProperty('context')
  })
})

describe('normalizeQuote — exchange', () => {
  it('keeps turns in order and derives the participant list + flat fallback', () => {
    const q = normalizeQuote(MULE_EXCHANGE)!
    expect(q.exchange).toHaveLength(6)
    expect(q.exchange!.map((t) => t.speaker)).toEqual([
      'Meera', 'Ragnhild', 'Meera', 'Ragnhild', 'Wiktoria', 'Ragnhild',
    ])
    // Participants are unique, in order of first appearance.
    expect(q.speaker).toBe('Meera, Ragnhild & Wiktoria')
    // The flat `line` still reads as the whole exchange for any consumer
    // that only understands the pre-exchange shape.
    expect(q.line).toContain('Meera: "Did you feed the mule this morning?"')
    expect(q.line).toContain('Ragnhild: "Have you heard of a window, Wiktoria?"')
    expect(q.kind).toBe('funny')
  })

  it('drops malformed turns but keeps the rest', () => {
    const q = normalizeQuote({
      kind: 'dark',
      exchange: [
        { speaker: 'Meera', line: 'We march.' },
        { speaker: 'Ragnhild' },
        'garbage',
        { line: 'no speaker' },
        { speaker: 'Wiktoria', line: 'Fine.' },
      ],
    })!
    expect(q.exchange).toEqual([
      { speaker: 'Meera', line: 'We march.' },
      { speaker: 'Wiktoria', line: 'Fine.' },
    ])
    expect(q.kind).toBe('dark')
  })

  it('folds a one-turn exchange back to the flat shape', () => {
    const q = normalizeQuote({ kind: 'stupid', exchange: [{ speaker: 'Ragnhild', line: 'Solo.' }] })
    expect(q).toEqual({ speaker: 'Ragnhild', line: 'Solo.', kind: 'stupid' })
    expect(q).not.toHaveProperty('exchange')
  })

  it('caps a runaway exchange at MAX_EXCHANGE_TURNS', () => {
    const turns = Array.from({ length: MAX_EXCHANGE_TURNS + 8 }, (_, i) => ({ speaker: `S${i}`, line: `line ${i}` }))
    expect(normalizeQuote({ exchange: turns })!.exchange).toHaveLength(MAX_EXCHANGE_TURNS)
  })

  it('ignores a stray speaker/line pair when a valid exchange is present', () => {
    const q = normalizeQuote({ speaker: 'Whoever', line: 'stray', ...MULE_EXCHANGE })!
    expect(q.speaker).toBe('Meera, Ragnhild & Wiktoria')
    expect(q.line).not.toBe('stray')
  })
})

describe('normalizeQuotes', () => {
  it('filters unusable entries out of a mixed array', () => {
    expect(normalizeQuotes([
      { speaker: 'Wiktoria', line: 'ok' },
      null,
      { speaker: 'X' },
      MULE_EXCHANGE,
    ])).toHaveLength(2)
  })

  it('returns [] for a non-array', () => {
    expect(normalizeQuotes(undefined)).toEqual([])
    expect(normalizeQuotes('{}')).toEqual([])
  })
})

describe('exchangeSpeakers / flattenExchange', () => {
  it('formats one, two, and three participants', () => {
    expect(exchangeSpeakers([{ speaker: 'A', line: 'x' }])).toBe('A')
    expect(exchangeSpeakers([{ speaker: 'A', line: 'x' }, { speaker: 'B', line: 'y' }])).toBe('A & B')
    expect(exchangeSpeakers([
      { speaker: 'A', line: 'x' }, { speaker: 'B', line: 'y' }, { speaker: 'C', line: 'z' },
    ])).toBe('A, B & C')
  })

  it('flattens turns to speaker-quoted text', () => {
    expect(flattenExchange([{ speaker: 'A', line: 'x' }, { speaker: 'B', line: 'y' }]))
      .toBe('A: "x" / B: "y"')
  })
})

describe('normalizeQuote — transcript markers', () => {
  it('strips a [loud] hint the model copied into a line or a turn', () => {
    expect(normalizeQuote({ speaker: 'Ragnhild', line: 'Never! [loud]', kind: 'funny' })?.line).toBe('Never!')
    const ex = normalizeQuote({
      kind: 'funny',
      exchange: [
        { speaker: 'Meera', line: 'We march.' },
        { speaker: 'Ragnhild', line: 'WHAT?! [loud]' },
      ],
    })
    expect(ex?.exchange?.[1].line).toBe('WHAT?!')
  })
})

describe('appendNovelQuotes', () => {
  const single: Quote = { speaker: 'Wiktoria', line: "that's a rock", kind: 'stupid' }

  it('appends novel entries', () => {
    const out = appendNovelQuotes([single], [{ speaker: 'Ragnhild', line: 'The mule agrees.', kind: 'funny' }])
    expect(out).toHaveLength(2)
  })

  it('drops an exact repeat (two parts pick the same line)', () => {
    expect(appendNovelQuotes([single], [{ ...single }])).toHaveLength(1)
  })

  it('drops a standalone line that already sits inside an accumulated exchange', () => {
    const exchange = normalizeQuote(MULE_EXCHANGE)!
    const dupOfATurn: Quote = { speaker: 'Wiktoria', line: "You can't even see the mule from here.", kind: 'funny' }
    expect(appendNovelQuotes([exchange], [dupOfATurn])).toHaveLength(1)
  })

  it('lets an exchange replace a standalone line it contains (the line was its payoff)', () => {
    const alreadyHave: Quote = { speaker: 'Ragnhild', line: 'I always feed the mule.', kind: 'funny' }
    const other: Quote = { speaker: 'Kit', line: 'Unrelated.', kind: 'funny' }
    const exchange = normalizeQuote(MULE_EXCHANGE)!
    expect(appendNovelQuotes([other, alreadyHave], [exchange])).toEqual([other, exchange])
  })

  it('lets a fuller copy of an exchange replace a cut-off one (chunk-boundary margins)', () => {
    const full = normalizeQuote(MULE_EXCHANGE)!
    const cutOff = normalizeQuote({ ...MULE_EXCHANGE, exchange: MULE_EXCHANGE.exchange.slice(2) })!
    expect(appendNovelQuotes([cutOff], [full])).toEqual([full])
    // ...and never the other way round.
    expect(appendNovelQuotes([full], [cutOff])).toEqual([full])
  })

  it('keeps the existing entry when an overlapping one is not a strict superset', () => {
    const exchange = normalizeQuote(MULE_EXCHANGE)!
    const partial = normalizeQuote({
      kind: 'funny',
      exchange: [
        { speaker: 'Ragnhild', line: "It's a very hungry mule. That is not on me." },
        { speaker: 'Wiktoria', line: "You can't even see the mule from here." },
        { speaker: 'Kit', line: 'Neither can the mule.' },
      ],
    })!
    expect(appendNovelQuotes([exchange], [partial])).toEqual([exchange])
  })

  it('keeps each scene of a running joke, though the line is the same', () => {
    const scene = (answer: string, reaction: string) =>
      normalizeQuote({
        kind: 'funny',
        exchange: [
          { speaker: 'Kit', line: 'It will fit if I wiggle.' },
          { speaker: 'DM', line: answer },
          { speaker: 'Wiktoria', line: reaction },
        ],
      })!
    const scenes = [scene('The tunnel disagrees.', 'Of course it does.'), scene('The gate comes with you.', 'Poor gate.')]
    expect(appendNovelQuotes([], scenes)).toEqual(scenes)
  })

  it('keeps two exchanges that only have a short answer in common', () => {
    const asked = (speaker: string, line: string) =>
      normalizeQuote({ kind: 'funny', exchange: [{ speaker, line }, { speaker: 'DM', line: 'No.' }] })!
    const both = [asked('Wiktoria', 'Is it dead?'), asked('Kit', 'Can I keep the mule?')]
    expect(appendNovelQuotes([], both)).toEqual(both)
  })

  it('merges one fuller exchange over two fragments it spans', () => {
    const full = normalizeQuote(MULE_EXCHANGE)!
    const a = normalizeQuote({ ...MULE_EXCHANGE, exchange: MULE_EXCHANGE.exchange.slice(0, 2) })!
    const b = normalizeQuote({ ...MULE_EXCHANGE, exchange: MULE_EXCHANGE.exchange.slice(3) })!
    expect(appendNovelQuotes([a, b], [full])).toEqual([full])
  })

  it('does not mutate the existing array', () => {
    const existing = [single]
    appendNovelQuotes(existing, [{ speaker: 'New', line: 'line', kind: 'funny' }])
    expect(existing).toHaveLength(1)
  })
})

describe('quoteKeys', () => {
  it('claims one key per turn plus the entry key', () => {
    expect(quoteKeys(normalizeQuote(MULE_EXCHANGE)!)).toHaveLength(7)
    expect(quoteKeys({ speaker: 'Wiktoria', line: 'x' })).toEqual(['Wiktoria::x'])
  })
})

describe('quoteToPlainText', () => {
  it('quotes a single line', () => {
    expect(quoteToPlainText({ speaker: 'Wiktoria', line: 'a rock' })).toBe('Wiktoria: "a rock"')
  })

  it('renders an exchange without nesting quotes inside quotes', () => {
    const text = quoteToPlainText(normalizeQuote(MULE_EXCHANGE)!)
    expect(text.startsWith('Meera: "Did you feed the mule')).toBe(true)
    expect(text).not.toContain('""')
  })

  it('prefixes context when present', () => {
    expect(quoteToPlainText({ speaker: 'Ragnhild', line: 'Thanks.', context: 'He was just healed.' }))
      .toBe('(He was just healed.) Ragnhild: "Thanks."')
  })
})
