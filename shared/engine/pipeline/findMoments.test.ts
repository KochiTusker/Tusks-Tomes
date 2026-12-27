// What an AI says it found, held against the transcript it read.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MOMENT_KINDS, type FoundMoment } from '../../contracts/foundMoments.js'
import type { chunkedGenerate } from './chunkedGenerate.js'
import { DECLINED_REPLY } from './extrasDeclined.js'
import { findMoments, onceEach, partsOf, readMoments } from './findMoments.js'

type Asked = Parameters<typeof chunkedGenerate>[0]
const ai = vi.hoisted(() => ({ asked: [] as unknown[], answers: [] as string[] }))
vi.mock('./chunkedGenerate.js', () => ({
  chunkedGenerate: async (args: Asked) => {
    ai.asked.push(args)
    args.chunks.forEach((_, i) => args.onChunkDone?.(i, ai.answers[i] ?? '{"moments":[]}'))
  },
}))
beforeEach(() => {
  ai.asked = []
  ai.answers = []
})

const line = (speaker: string, text: string) => ({ speaker, text })
const TALE = [
  line('GM', 'The harbour is dark.'),
  line('PC-Alpha', "I'll nick the harbourmaster's lantern."),
  line('GM', 'You have it. Nobody saw.'),
  line('PC-Beta', 'My lantern now, my lantern forever.'),
  line('PC-Alpha', 'Give it back!'),
  line('GM', 'The gull looks at you, hungry.'),
]
const HEROES = ['PC-Alpha', 'PC-Beta']
const WANTED = { kinds: MOMENT_KINDS, counters: [{ id: 'c1', name: 'We forget the horse' }] }
const read = (...moments: object[]) => readMoments({ moments }, TALE, HEROES, WANTED)
const theft = { kind: 'crime', line: 2, words: "I'll nick the harbourmaster's lantern", first: 1, last: 3, who: ['PC-Alpha'] }

describe('what holds up of an answer', () => {
  it('keeps a moment whose words are on the line it names, with its exchange', () => {
    expect(read(theft)).toEqual([{ what: 'crime', at: 1, from: 0, to: 2, who: ['PC-Alpha'], result: null }])
  })

  it('finds the line when its number is a little off, and drops words nobody said', () => {
    expect(read({ ...theft, line: 4 })).toMatchObject([{ at: 1 }])
    expect(read({ ...theft, words: 'I set fire to the harbour' })).toEqual([])
    expect(read({ ...theft, line: 60 })).toEqual([])
  })

  it('takes only what it was asked for, about heroes who are there, with an ending it knows', () => {
    expect(read({ ...theft, kind: 'treason' }, { ...theft, who: ['Stranger'] })).toEqual([])
    expect(read({ ...theft, kind: 'romance', result: 'it was lovely' })).toMatchObject([{ result: null }])
    expect(read({ ...theft, result: 'hanging' }, { ...theft, line: 4, words: 'My lantern now', result: 'treason' }).map((m) => m.result)).toEqual(['hanging', null])
    expect(read({ ...theft, kind: 'c1', result: 'pc-beta' })).toMatchObject([{ what: 'c1', result: 'PC-Beta' }])
  })

  it.each([[null], ['text'], [{ moments: 'none' }], [{ moments: [null, 7, {}] }]])('makes nothing of %j', (answer) => {
    expect(readMoments(answer, TALE, HEROES, WANTED)).toEqual([])
  })
})

describe('each thing once', () => {
  const moment = (what: string, at: number, from = at, to = at, who: string[] = ['PC-Alpha']): FoundMoment => ({ what, at, from, to, who, result: null })
  it('takes the same thing from two parts for one, and two things of a kind for two', () => {
    expect(onceEach([moment('crime', 3, 2, 5), moment('crime', 4, 3, 6), moment('crime', 40)])).toHaveLength(2)
  })
  it('leaves out a funny scene that is there under its own kind', () => {
    expect(onceEach([moment('scene', 4, 2, 6), moment('crime', 3), moment('scene', 20)]).map((m) => [m.what, m.at])).toEqual([['crime', 3], ['scene', 20]])
  })
})

it('cuts a session into parts that share their edge, and loses no line', () => {
  const lines = Array.from({ length: 200 }, (_, i) => line('GM', `word ${i} `.repeat(4).trim()))
  const parts = partsOf(lines, 2000)
  const numbers = parts.map((p) => p.lines.trim().split('\n').map((l) => Number(l.split(' ')[0])))
  expect(new Set(numbers.flat()).size).toBe(200)
  numbers.slice(1).forEach((own, i) => expect(own[0]).toBeLessThan(numbers[i].at(-1)!))
  expect(partsOf([line('GM', 'x'.repeat(5000)), line('GM', 'y')], 2000)).toHaveLength(2)
})

const find = (lines = TALE) => findMoments({ lines, heroes: HEROES, wanted: WANTED, session: null, signal: new AbortController().signal, onPart: () => {} })

describe('reading a session', () => {
  it('asks on the local model with its own prompt, and keeps phrases that were said', async () => {
    ai.answers = [JSON.stringify({ moments: [theft], phrases: ['my lantern', 'never said'] })]
    expect(await find()).toMatchObject({ moments: [{ what: 'crime' }], phrases: ['my lantern'], looked: Object.fromEntries([...MOMENT_KINDS, 'c1'].map((k) => [k, 'all'])) })
    const [asked] = ai.asked as Asked[]
    const { userPrompt } = asked.buildRequest(asked.chunks[0], 0, 1)!
    expect(userPrompt).toContain("2 PC-Alpha: I'll nick the harbourmaster's lantern.")
    expect(userPrompt).toContain('We forget the horse')
  })

  it('counts a part the AI declined, or answered with something else, and keeps the rest', async () => {
    const long = Array.from({ length: 12 }, () => TALE).flat().map((l) => ({ ...l, text: `${l.text} ${'and so on '.repeat(300)}` }))
    ai.answers = [JSON.stringify({ moments: [theft] }), DECLINED_REPLY, 'I cannot help with that.']
    const found = await find(long)
    expect([found.looked.crime, found.moments.length]).toEqual(['some', 1])
    ai.answers = Array.from({ length: 20 }, () => DECLINED_REPLY)
    expect((await find(long)).looked).toMatchObject({ crime: 'none', c1: 'none' })
  })
})
