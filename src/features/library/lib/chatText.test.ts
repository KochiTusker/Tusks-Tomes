import { describe, expect, it } from 'vitest'
import { chatMessages, chatMoment, chatParts, chatQuote, type ChatApp, type ChatSession } from './chatText'

const session = (more: Partial<ChatSession> = {}): ChatSession => ({
  campaign: 'Place-Alpha',
  sessionNumber: 5,
  chronicle: '',
  extras: null,
  condensed: null,
  ...more,
})
const chronicle = (text: string, app: ChatApp) => chatMessages(session({ chronicle: `# The Inn\n\n${text}` }), ['chronicle'], app)
const body = (text: string, app: ChatApp) => chronicle(text, app).join('\n\n').split('\n').slice(3).join('\n')

describe('the marks of each app', () => {
  it.each([
    ['a **bold** word', 'a *bold* word', 'a **bold** word'],
    ['a __bold__ word', 'a *bold* word', 'a **bold** word'],
    ['an *italic* and an _italic_', 'an _italic_ and an _italic_', 'an _italic_ and an _italic_'],
    ['***both***', '*_both_*', '**_both_**'],
    ['**He said *no* twice.**', '*He said _no_ twice.*', '**He said _no_ twice.**'],
    ['~~gone~~', '~gone~', '~~gone~~'],
    ['snake_case_name and 2 * 3 * 4', 'snake_case_name and 2 * 3 * 4', 'snake_case_name and 2 * 3 * 4'],
    ['[the map](https://example.com/map)', 'the map (https://example.com/map)', 'the map (https://example.com/map)'],
    ['![a map](https://example.com/x.png)', 'a map', 'a map'],
    ['No\\. 5 \\- done', 'No. 5 - done', 'No. 5 - done'],
    ['* one\n  * inside\n+ two', '- one\n- inside\n- two', '- one\n- inside\n- two'],
    ['## The Key of F#\n\nafter', '*The Key of F#*\nafter', '**The Key of F#**\nafter'],
    ['1. one\n> said', '1. one\n> said', '1. one\n> said'],
    ['before\n\n---\n\nafter', 'before\n\nafter', 'before\n\nafter'],
    ['before\n\n\n## The **Cellar** ##\n\nafter', 'before\n\n*The Cellar*\nafter', 'before\n\n**The Cellar**\nafter'],
  ])('%s', (markdown, whatsapp, discord) => {
    expect(body(markdown, 'whatsapp')).toBe(whatsapp)
    expect(body(markdown, 'discord')).toBe(discord)
  })
})

describe('the parts of a session', () => {
  const full = session({
    chronicle: '# The Inn\n\nThey went in.',
    condensed: { narrative: 'Shorter.', bulletPoints: ['kept from before'], quickRecap: { narrative: 'In short.', bulletPoints: ['A key'] } },
    extras: {
      quotes: [
        { speaker: 'PC-Alpha', line: 'It is *fine*_', context: 'It was not.' },
        { speaker: 'PC-Alpha, PC-Beta', line: 'flat', exchange: [{ speaker: 'PC-Alpha', line: 'Whose hat?' }, { speaker: 'PC-Beta', line: 'Yours.' }, { speaker: 'PC-Beta', line: 'I take it.', how: 'narrated' }] },
      ],
      jests: ['The hat', 'The comb'],
      gore: [],
      exchanges: { 'The hat': [{ speaker: 'PC-Beta', line: 'Still yours.' }] },
    },
  })

  it('offers those it has, the quick recap first', () => {
    expect(chatParts(full).map((p) => p.label)).toEqual(['Quick recap', 'One page', 'Quotes', 'Jests', 'Full chronicle'])
    expect(chatParts(session())).toEqual([])
    expect(chatMessages(full, [], 'discord')).toEqual([])
    // Only a quick recap was made: there is no one-page version to send.
    expect(chatParts(session({ condensed: { ...full.condensed!, narrative: '', bulletPoints: [] } })).map((p) => p.id)).toEqual(['quickRecap'])
  })

  it('reads a file changed by hand, whatever its quotes lack', () => {
    const extras = { quotes: [{ line: 'Who said it?', context: 5 }, { speaker: 'PC-Beta', exchange: [null] }], jests: [7], gore: [] } as unknown as ChatSession['extras']
    expect(chatMessages(session({ extras }), ['quotes', 'jests'], 'whatsapp').join()).toContain('"Who said it?" _5_')
  })

  it('writes them in that order, whatever order they were ticked in', () => {
    expect(chatMessages(full, ['jests', 'quotes', 'short'], 'whatsapp')).toEqual([
      [
        '*Place-Alpha, session 5: The Inn*',
        '*One page*\nShorter.',
        '- kept from before',
        '*Quotes*\n*PC-Alpha:* "It is fine" _It was not._',
        '*PC-Alpha:* "Whose hat?"\n*PC-Beta:* "Yours." I take it.',
        '*Jests*\n- The hat\n*PC-Beta:* "Still yours."',
        '- The comb',
      ].join('\n\n'),
    ])
  })
})

describe('a session with more quotes than the main set', () => {
  const exchange = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.', 'Eight.'].map((line, i) => ({ speaker: i % 2 ? 'PC-Beta' : 'PC-Alpha', line }))
  const long = { speaker: 'x', line: 'y', kind: 'funny' as const, exchange, short: [2, 7] as [number, number] }
  const session: ChatSession = {
    campaign: 'A', sessionNumber: 1, chronicle: '', condensed: null,
    extras: { quotes: [long, { speaker: 'PC-Alpha', line: 'Later.', kind: 'dark', more: true }], jests: [], gore: [] },
  }

  it('sends the main set in its short form, and every quote whole when asked', () => {
    expect(chatParts(session).map((p) => p.label)).toEqual(['Quotes', 'Every quote'])
    const main = '*Quotes*\n*PC-Beta:* "Two."\n*PC-Alpha:* "Three."\n*PC-Beta:* "Four."\n*PC-Alpha:* "Five."\n*PC-Beta:* "Six."\n*PC-Alpha:* "Seven."'
    expect(chatMessages(session, ['quotes'], 'whatsapp')[0]).toMatch(new RegExp(`${main.replace(/[*.]/g, '\\$&')}$`))
    const every = chatMessages(session, ['everyQuote'], 'whatsapp')[0]
    expect(every).toContain('*Quotes*\n*PC-Alpha:* "One."')
    expect(every).toContain('"Later."')
    expect(chatMessages(session, ['quotes', 'everyQuote'], 'whatsapp')).toEqual([every])
  })

  it('puts a running joke under its name', () => {
    const quotes = [{ speaker: 'PC-Alpha', line: 'Honk.', joke: 'The goose tax' }, { speaker: 'DM', line: 'No.' }]
    const [text] = chatMessages({ ...session, extras: { quotes, jests: [], gore: [] } }, ['quotes'], 'discord')
    expect(text).toMatch(/\*\*DM:\*\* "No\."\n\n\*\*Running joke: The goose tax\*\*\n\*\*PC-Alpha:\*\* "Honk\."$/)
  })

  it('offers no second choice where nothing is left out', () => {
    expect(chatParts({ ...session, extras: { quotes: [{ ...long, short: undefined }], jests: [], gore: [] } }).map((p) => p.label)).toEqual(['Quotes'])
  })
})

describe('one entry by itself', () => {
  const exchange = [{ speaker: 'PC-Alpha', line: 'My hat.' }, { speaker: 'PC-Beta', line: 'Still yours.' }]

  it('is written as it is in the whole session, a quote with its setting', () => {
    const q = { speaker: 'PC-Alpha', line: 'My hat.', kind: 'funny' as const, context: 'The hat is on fire.' }
    expect(chatQuote(q, 'whatsapp')).toBe('*PC-Alpha:* "My hat." _The hat is on fire._')
    expect(chatQuote({ ...q, exchange }, 'discord')).toBe('_The hat is on fire._\n**PC-Alpha:** "My hat."\n**PC-Beta:** "Still yours."')
  })

  it('has no list mark in front of a jest', () => {
    const extras = { quotes: [], jests: ['The hat'], gore: [], exchanges: { 'The hat': exchange } }
    expect(chatMoment(extras, 'The hat', 'whatsapp')).toBe('The hat\n*PC-Alpha:* "My hat."\n*PC-Beta:* "Still yours."')
    expect(chatMoment(null, 'The *comb*', 'discord')).toBe('The comb')
  })
})

describe('a text too long for one Discord message', () => {
  const words = (messages: string[]) => messages.join(' ').split(/\s+/).join(' ')
  const sentence = 'PC-Alpha counted every step of the stair aloud. '

  it('is split between paragraphs, losing nothing, with each heading over its own text', () => {
    const text = Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\n${sentence.repeat(9).trim()}`).join('\n\n')
    const messages = chronicle(text, 'discord')
    expect(messages.length).toBeGreaterThan(2)
    for (const m of messages) {
      expect(m.length).toBeLessThanOrEqual(2000)
      expect(m).toMatch(/aloud\.$/)
    }
    for (const m of messages.slice(1)) expect(m).toMatch(/^\*\*Part \d+\*\*\nPC-Alpha/)
    expect(words(messages)).toBe(words([`## Place-Alpha, session 5: The Inn ### Full chronicle ${text.replace(/## (.*)/g, '**$1**')}`]))
    expect(chronicle(text, 'whatsapp')).toHaveLength(1)
  })

  it('is split between sentences in one long paragraph, and never inside bold or italics', () => {
    const plain = chronicle(sentence.repeat(100), 'discord')
    for (const m of plain) expect(m).toMatch(/aloud\.$/)
    const marked = chronicle(`${sentence.repeat(35)}*${sentence.repeat(8).trim()}* ${sentence.repeat(20)}`, 'discord')
    for (const m of marked) expect(m.split('_').length % 2).toBe(1)
  })

  it('is split anywhere when it has no better place', () => {
    const messages = chronicle('🐉'.repeat(3000), 'discord')
    for (const m of messages) {
      expect(m.length).toBeLessThanOrEqual(2000)
      expect(() => encodeURIComponent(m)).not.toThrow()
    }
    expect(messages.join('').match(/🐉/gu)).toHaveLength(3000)
  })
})
