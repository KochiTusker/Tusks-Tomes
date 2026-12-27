import { describe, expect, it } from 'vitest'
import type { CardBody } from '@shared/contracts/madeWrapped'
import { MAX_CARD_SECONDS, VIDEO_FPS } from '@shared/contracts/wrappedVideo'
import { inventedWrapped } from '@shared/wrapped/invented.fixture'
import { storyOf, tell, type Told } from '@shared/wrapped/tell'
import { lengthOf, minutesAndSeconds, shotsOf } from './film'

const story = storyOf(tell(inventedWrapped(24)), false)
const one = (body: CardBody): Told => ({ ...story[1], card: { ...story[1].card, kind: 'scene', body }, body })
const line = (n: number, words: number, counted = false) => ({ voice: { kind: 'hero' as const, name: 'PC-Alpha' }, text: `${n} ${'word '.repeat(words - 1)}`.trim(), counted })

describe('what is filmed', () => {
  it('films every card players see, in the colours it has in the story, and none of the GM’s', () => {
    const shots = shotsOf(story, 'Harbour Run')
    expect([...new Set(shots.map((s) => s.told.card.id))]).toEqual(story.map((t) => t.card.id))
    expect(shots.every((s) => !s.told.card.gm && story[s.at].card.id === s.told.card.id)).toBe(true)
    expect(shots[0].told.kicker).toBe('Harbour Run: Campaign Wrapped')
  })

  it('asks a question first and answers it after', () => {
    const body: CardBody = { is: 'guess', sessions: 24, choices: [{ what: 'goose', sessions: 20 }, { what: 'plan B', sessions: 9 }, { what: 'crate', sessions: 3 }] }
    const [asked, answered, ...more] = shotsOf([one(body)], '')
    expect(more).toEqual([])
    expect(asked.picked).toBeNull()
    // Not the answer: a video must not say "You know your table".
    expect(answered.picked).toBe(2)
    expect(asked.seconds).toBeCloseTo(answered.seconds + 2, 1)
  })

  it('gives each hero a card of their own', () => {
    const heroes = ['PC-Alpha', 'PC-Beta'].map((hero) => ({ hero, title: 'medic' as const, facts: ['Quoted 2 times'], quote: null }))
    expect(shotsOf([one({ is: 'heroes', heroes })], '').map((s) => s.told.body)).toEqual(heroes.map((h) => ({ is: 'heroes', heroes: [h] })))
  })

  it('keeps the lines around the one an exchange is about, as many as can be read', () => {
    const lines = [1, 2, 3, 4, 5, 6].map((n) => line(n, 20, n === 5))
    const [shot] = shotsOf([one({ is: 'exchange', lines })], '')
    expect(shot.told.body).toMatchObject({ lines: [{ text: lines[3].text }, { text: lines[4].text }, { text: lines[5].text }] })
    const long = [line(1, 45), line(2, 45, true), line(3, 45)]
    expect(shotsOf([one({ is: 'exchange', lines: long })], '')[0].told.body).toMatchObject({ lines: [long[1], long[2]] })
    expect(shotsOf([one({ is: 'exchange', lines: [] })], '')).toHaveLength(1)
  })

  it('goes by what is on the card: not by what is counted behind it, nor asks a lone hero which card is theirs', () => {
    const rows = [{ name: 'PC-Alpha', count: 60 }]
    const events = Array.from({ length: 60 }, () => ({ who: ['PC-Alpha'], worked: false }))
    const seconds = (body: CardBody) => shotsOf([one(body)], '')[0].seconds
    expect(seconds({ is: 'rows', rows, events })).toBe(seconds({ is: 'rows', rows }))
    const heroes = ['PC-Alpha', 'PC-Beta'].map((hero) => ({ hero, title: 'medic' as const, facts: ['Quoted 2 times'], quote: null }))
    expect(shotsOf([one({ is: 'heroes', heroes })], '').map((s) => s.told.headline)).toEqual(['PC-Alpha', 'PC-Beta'])
  })

  it('stands long enough to read, never too long, for a whole number of pictures', () => {
    for (const { seconds } of shotsOf([...story, one({ is: 'exchange', lines: [line(1, 200, true), line(2, 200)] })], 'Harbour Run')) {
      expect(seconds).toBeGreaterThanOrEqual(3)
      expect(seconds).toBeLessThanOrEqual(MAX_CARD_SECONDS)
      expect(seconds * VIDEO_FPS).toBeCloseTo(Math.round(seconds * VIDEO_FPS))
    }
    expect(minutesAndSeconds(lengthOf([{ seconds: 59.7 }, { seconds: 5 }] as never))).toBe('1:05')
  })
})
