// The words an AI writes for the cards, held against what the cards say.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_HUMOUR_TASTE } from '../../contracts/humourTaste.js'
import type { MadeWrapped } from '../../contracts/madeWrapped.js'
import { inventedWrapped } from '../../wrapped/invented.fixture.js'
import { tell } from '../../wrapped/tell.js'
import type { RunSession } from '../routing/sessions.js'
import type { chunkedGenerate } from './chunkedGenerate.js'
import { DECLINED_REPLY } from './extrasDeclined.js'
import { wordCards as cloudPrompt, wordCardsLocal } from './prompts.js'
import { asked, cardsToWord, lettersToWord, readWords, refusedCards, theirJokes, wordCards } from './wordCards.js'

type Asked = Parameters<typeof chunkedGenerate>[0]
const ai = vi.hoisted(() => ({ asked: [] as unknown[], answer: (_prompt: string): string => '{"cards":[]}' }))
vi.mock('./chunkedGenerate.js', () => ({
  chunkedGenerate: async (args: Asked) => {
    args.chunks.forEach((chunk, i) => {
      const prompt = args.buildRequest(chunk, i, args.chunks.length).userPrompt
      ai.asked.push(prompt)
      args.onChunkDone?.(i, ai.answer(prompt))
    })
  },
}))
beforeEach(() => {
  ai.asked = []
})

const made = inventedWrapped(30)
const card = (kind: string, of: MadeWrapped = made) => tell(of).find((t) => t.card.kind === kind)!
const read = (headline: unknown, under: unknown = '', of: MadeWrapped = made) => readWords({ headline, under }, card('damage', of), of)

describe('what holds up of its words', () => {
  it('takes words that leave every fact to Tomes', () => {
    expect(read('{count}, and nobody said sorry', 'Send the bill to {top}.')).toEqual({ headline: '{count}, and nobody said sorry', under: 'Send the bill to {top}.' })
    expect(read('{count}', undefined)).toEqual({ headline: '{count}', under: '' })
  })

  it.each([
    ['a number', '900 damage'],
    ['a dirty joke with a minor in it', 'Naked, like the teenager said'],
    ['a number in words', 'Twelve graves later'],
    ['an order', 'For the third time'],
    ['a very large number', 'A billion regrets'],
    ['somebody in brackets', 'The goose (Gandalf) wins'],
    ['somebody after a dash', 'Bravo—Gandalf did it'],
    ['a sum', 'Twice as much as last time'],
    ['a pair', 'A couple of corpses'],
    ["half a hero's name", 'Alpha did it'],
    ['somebody of its own', 'And Gandalf wept over {count}'],
    ['a quotation in single marks', '‘I regret nothing’, said the goose'],
    ['a name', 'PC-Beta did all of it'],
    ['a quotation', 'As the GM said: “no”'],
    ['a fact the card does not have', '{record} so far'],
    ['half a fact', '{count'],
    ['nothing', '  '],
    ['no text', 7],
    ['too much', 'word '.repeat(40)],
  ])('refuses %s', (_, headline) => {
    expect(read(headline)).toBeNull()
  })

  it('refuses words without the joke, the jest or the line that the card is about', () => {
    const joke = card('joke')
    expect(readWords({ headline: '{count}, and nobody blinked' }, joke, made)).toBeNull()
    expect(readWords({ headline: 'Not again', under: '{what}, {count}.' }, joke, made)).not.toBeNull()
    expect(asked(joke)).toContain('Must hold: {what}')
    const line = joke.body.is === 'pegs' && { is: 'exchange' as const, lines: [{ voice: { kind: 'hero' as const, name: 'PC-Beta' }, text: 'I was never here.', counted: true }] }
    const alone = { ...card('quote'), body: line || joke.body, filler: { line: '“I was never here.”', who: 'PC-Beta' } }
    expect(readWords({ headline: '{line}', under: 'Sure.' }, alone, made)).toBeNull()
    expect(readWords({ headline: '{line}', under: 'Sure, {who}.' }, alone, made)).not.toBeNull()
    expect(read('{count}')).not.toBeNull()
  })

  it('refuses a child beside a flirt, or beside a word that is starred out', () => {
    const starred = { ...card('damage'), card: { ...card('damage').card, body: { is: 'exchange' as const, lines: [{ voice: { kind: 'hero' as const, name: 'PC-Beta' }, text: `I ${['fu', 'cked'].join('')} the innkeeper`, counted: true }] } } }
    expect(readWords({ headline: 'Proud as a teenager' }, starred, made)).toBeNull()
    const flirt = { ...card('damage'), card: { ...card('damage').card, flirts: true as const } }
    expect(readWords({ headline: 'Smooth, for a teenager' }, flirt, made)).toBeNull()
    expect(readWords({ headline: 'Proud as a teenager' }, card('damage'), made)).not.toBeNull()
  })

  it('leaves how bad a crime was to the card, as the words stay when that one is taken off', () => {
    const crimes = card('crime')
    expect(crimes.body.is === 'rows' && crimes.body.rows.some((r) => r.gravest === 'war')).toBe(true)
    expect(asked(crimes)).not.toMatch(/worst|war crime|petty/)
    const says = (headline: string) => readWords({ headline }, crimes, made)
    for (const graded of ['Those are war crimes', 'A war-criminal, then', 'Petty, all of it', 'Some hanging offences there', 'Serious offenders', 'Warcriminals', 'Very naughty', 'Grounded forever']) expect(says(graded), graded).toBeNull()
    for (const fine of ['The watch would like a word', 'Naughty, seriously']) expect(says(fine), fine).not.toBeNull()
  })

  it('refuses what the table asked to leave alone, and anything rude for the family', () => {
    expect(read('Mind the spiders', '', { ...made, never: ['spider'] })).toBeNull()
    expect(read('Well, damn')).not.toBeNull()
    expect(read('Well, damn', '', { ...made, tone: 'family' })).toBeNull()
  })
})

describe('asking for them', () => {
  const onThisComputer = { phases: { phase4: { phaseTarget: { target: 'local' } } } } as unknown as RunSession
  const ask = (of: MadeWrapped = made) => wordCards({ made: of, taste: { ...NO_HUMOUR_TASTE, level: 'filthy', notes: 'We like geese.' }, session: onThisComputer, signal: new AbortController().signal })

  it('asks about the cards that are told, in small parts on a local model, and keeps what holds up', async () => {
    const cards = cardsToWord(made)
    ai.answer = (prompt) => JSON.stringify({ cards: prompt.split(/^## /m).slice(1).map((one, i) => ({ id: one.split('\n')[0], headline: `${i ? 'Well now' : '12 of them'} ${/^Must hold: (.*)$/m.exec(one)?.[1] ?? ''}`, under: 'Lovely.' })).concat([{ id: 'heroes-1', headline: 'No', under: '' }]) })
    const { words, cards: total } = await ask()
    expect(total).toBe(cards.length)
    expect(ai.asked).toHaveLength(Math.ceil(cards.length / 5))
    expect(Object.keys(words)).toHaveLength(cards.length - ai.asked.length)
    const told = tell({ ...made, words: { cheeky: Object.fromEntries(Object.entries(words).map(([id, w]) => [id, { ...w, by: 'ai' as const }])) } })
    expect(told.filter((t) => t.by === 'ai')).toHaveLength(Object.keys(words).length)
    expect(told.map((t) => t.filler)).toEqual(tell(made).map((t) => t.filler))
  })

  it.each([['declines', DECLINED_REPLY], ['answers with something else', 'Here are some jokes!'], ['answers with odd JSON', '{"cards":[null,3,{"id":4}]}']])('leaves every card as it is when it %s', async (_, reply) => {
    ai.answer = () => reply
    expect((await ask()).words).toEqual({})
  })

  const answered = (prompt: string) => JSON.stringify({ cards: [...prompt.matchAll(/^## (\S+)\n[\s\S]*?^Facts: .*\n(?:Must hold: (.*))?/gm)].map(([, id, must = '']) => ({ id, headline: `Well now ${must}`, under: 'Lovely.' })) })
  const holds = (prompt: string, id: string) => prompt.includes(`## ${id}\n`)

  it.each([['with a block', DECLINED_REPLY], ['in words', "I'm sorry, but I can't help with that."]])('loses only the card it refuses %s, and says which', async (_, no) => {
    const bad = cardsToWord(made)[1].card.id
    ai.answer = (prompt) => (holds(prompt, bad) ? no : answered(prompt))
    const { words, refused } = await ask()
    expect(refused).toEqual([bad])
    expect(Object.keys(words).sort()).toEqual(cardsToWord(made).map((t) => t.card.id).filter((id) => id !== bad).sort())
    const after = { ...made, refused: { [made.tone]: refused } }
    expect(refusedCards(after).map((t) => t.card.id)).toEqual([bad])
    expect(refusedCards({ ...after, tone: 'dark' })).toEqual([])
    expect(refusedCards({ ...after, words: { [made.tone]: { [bad]: { headline: 'Mine', under: '', by: 'you' } } } })).toEqual([])
  })

  it('asks again without the spare moments, as those may be what it refused', async () => {
    ai.answer = (prompt) => (prompt.includes('Moments of theirs') ? DECLINED_REPLY : answered(prompt))
    const { words, refused } = await ask()
    expect([refused, Object.keys(words).length]).toEqual([[], cardsToWord(made).length])
  })

  it('says which card it passed over without a word, and does not ask again', async () => {
    const [skipped, ...rest] = cardsToWord(made).map((t) => t.card.id)
    let times = 0
    ai.answer = (prompt) => {
      if (prompt.includes(`## ${skipped}\n`)) times += 1
      return JSON.stringify({ cards: rest.filter((id) => prompt.includes(`## ${id}\n`)).map((id) => ({ id, headline: 'So it goes' })) })
    }
    const { refused } = await ask()
    expect([refused, times]).toEqual([[skipped], 1])
  })

  it('names every card, and stops, when it refuses them all', async () => {
    ai.answer = () => DECLINED_REPLY
    const cards = cardsToWord(made)
    expect((await ask()).refused.sort()).toEqual(cards.map((t) => t.card.id).sort())
    expect(ai.asked.length).toBeLessThanOrEqual(Math.ceil(cards.length / 5) + cards.length)
  })

  it('asks only about the cards it is given', async () => {
    ai.answer = answered
    const [one] = cardsToWord(made)
    const { cards, words } = await wordCards({ made, cards: [one], taste: NO_HUMOUR_TASTE, session: onThisComputer, signal: new AbortController().signal })
    expect([cards, Object.keys(words)]).toEqual([1, [one.card.id]])
  })

  it.each([cloudPrompt, wordCardsLocal])('leaves how far to go in Dark and Filthy to the AI', (prompt) => {
    const of = (tone: MadeWrapped['tone']) => prompt({ cards: '', tone, taste: NO_HUMOUR_TASTE, jokes: '', never: [] })
    expect((['family', 'cheeky', 'dark', 'filthy'] as const).map((tone) => /slurs/.test(of(tone)))).toEqual([true, true, false, false])
  })

  it("sends no card that is for the GM alone, none the user has worded, and nobody who is left out", () => {
    const damage = card('damage')
    const own = { ...made, out: ['PC-Gamma'], words: { cheeky: { [damage.card.id]: { headline: 'Mine', under: '', by: 'you' as const } } } }
    const cards = cardsToWord(own)
    expect(cards.map((t) => t.card.kind)).not.toContain('damage')
    expect(cards.some((t) => t.card.gm)).toBe(false)
    expect(cards.map((t) => asked(t)).join('\n')).not.toContain('PC-Gamma')
  })

  it('sends a few spare moments, so that the AI hears how they joke, on a local model too', async () => {
    const spare = tell(made).filter((t) => !t.shown && !t.asks && !t.kept && !t.card.ask && t.body.is === 'exchange' && t.body.lines.length)
    const jokes = theirJokes(made)
    expect(spare.length).toBeGreaterThan(5)
    expect(jokes.split('\n\n')).toHaveLength(5)
    expect(lettersToWord(made)).toBe(jokes.length + cardsToWord(made).reduce((n, t) => n + asked(t).length, 0))
    ai.answer = answered
    await ask()
    for (const prompt of ai.asked) expect(prompt).toContain(jokes)
  })

  it('sends no moment that was taken out, names somebody left out, waits for a yes, or is not fit for the tone', () => {
    const none = { ...made, show: Object.fromEntries(made.cards.map((c) => [c.id, false])) }
    expect(theirJokes(none)).toBe('')
    expect(theirJokes({ ...made, out: ['PC-Beta'] })).not.toContain('PC-Beta')
    expect(theirJokes({ ...made, tone: 'family' })).not.toMatch(/damn|bloody/i)
    const asks = tell(made).filter((t) => t.card.ask && t.body.is === 'exchange')
    expect(asks.length).toBeGreaterThan(0)
    for (const t of asks) expect(theirJokes(made)).not.toContain(t.body.is === 'exchange' && t.body.lines[0].text)
  })

  it('tells the AI what the table showed where nobody ticked a kind of joke', async () => {
    ai.answer = () => '{"cards":[]}'
    await ask({ ...made, humour: { ...made.humour, ideas: ['absurd-plans'] } })
    expect(ai.asked[0]).toContain('Kinds they enjoy: absurd plans.')
  })

  it("goes by the tone of the Wrapped, with the table's taste beside it", () => {
    const prompt = cloudPrompt({ cards: asked(card('damage')), tone: 'dark', taste: { ...NO_HUMOUR_TASTE, level: 'filthy', notes: 'We like geese.' }, jokes: 'PC-Beta: The goose outranks you.', never: ['spiders'] })
    expect(prompt).toContain('Dark: edgy')
    expect(prompt).toContain('We like geese.')
    expect(prompt).not.toContain('Filthy')
    expect(prompt).toContain('"spiders"')
    expect(prompt).toContain('{count} = 1,425 damage')
  })
})
