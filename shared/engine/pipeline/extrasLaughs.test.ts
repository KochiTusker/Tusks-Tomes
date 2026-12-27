import { describe, expect, it } from 'vitest'
import { LAUGHED_HERE, addLaughedMoments, laughScenes, readLaughedMoments } from './extrasLaughs.js'
import { lineChecker } from './momentLines.js'
import type { ExtrasOutput } from './types.js'

// Invented lines on placeholder names; never real session dialogue.
const lines = (n: number, laughedAt: number[]) =>
  Array.from({ length: n }, (_, i) => `[PC-Alpha] line ${i}${laughedAt.includes(i) ? ' [table laughed]' : ''}`).join('\n')

describe('laughScenes', () => {
  /** Lines as long as a sentence, so that ten of them are a scene's start. */
  const long = (n: number, laughedAt: number[]) =>
    lines(n, laughedAt).replace(/line (\d+)/g, (_, i) => `line ${i} ${'and so on '.repeat(8)}`)
  const one = (transcript: string, maxChars: number) => laughScenes(transcript, maxChars)[0]

  it('shows the lines before a laugh and a few after, with the mark on its own line', () => {
    const { scenes, laughs } = one(long(40, [20]), 10_000)
    expect(laughs).toBe(1)
    const scene = scenes[0].split('\n')
    expect(scene[0]).toContain('line 8 ')
    expect(scene[13]).toBe(LAUGHED_HERE)
    expect(scene.at(-1)).toContain('line 23 ')
    expect(scenes.join()).not.toContain('[table laughed]')
  })

  it('reaches further back over short lines, to what set the joke up, and on to the groans after it', () => {
    const talk = (i: number) => `[PC-Alpha] so, well, ${i}`
    const night = Array.from({ length: 80 }, (_, i) => talk(i))
    night[32] = '[PC-Beta] My aunt has fainted in the soup.'
    night[50] = '[PC-Alpha] I tip the soup back into her. [table laughed]'
    night[55] = '[PC-Beta] That is so weird.'
    const scene = one(night.join('\n'), 10_000).scenes[0]
    expect(scene).toContain('fainted in the soup')
    expect(scene).toContain('That is so weird')
  })

  it('joins scenes that touch, and copes with a laugh at either end', () => {
    const { scenes, laughs } = one(long(60, [0, 5, 59]), 10_000)
    expect(scenes).toHaveLength(2)
    expect(laughs).toBe(3)
  })

  const scene = (tag: string, turn: (i: number) => string) =>
    Array.from({ length: 11 }, (_, i) => `${turn(i)} `.padEnd(110, '.') + tag).join('\n') + ' [table laughed]'
  const talk = (i: number) => `[PC-Alpha] ${i} and so on`

  it.each([
    ['quick back-and-forth', (i: number) => `[PC-${i % 2 ? 'Gamm' : 'Alph'}] ${i} and so on`],
    ['a raised voice', (i: number) => (i === 5 ? '[PC-Alpha] 5 [loud]' : talk(i))],
    ['a written-out laugh', (i: number) => (i === 5 ? '[PC-Alpha] hahaha' : talk(i))],
  ])('when they do not all fit, %s decides between scenes of one length, not which came first', (_sign, turn) => {
    const gap = long(30, [])
    const night = [scene('a', talk), gap, scene('b', talk), gap, scene('c', turn), gap].join('\n')
    const all = one(night, 100_000)
    expect(all.scenes).toHaveLength(3)
    const some = one(night, all.scenes[0].length + all.scenes[2].length)
    expect(some.scenes).toEqual([all.scenes[0], all.scenes[2]])
    expect(some.laughs).toBe(2)
  })

  it('cuts a stretch that never stops laughing, so a small model still gets some of it, each laugh once', () => {
    const merry = long(300, Array.from({ length: 30 }, (_, i) => i * 10))
    const all = one(merry, 100_000)
    expect(all.laughs).toBe(30)
    expect(all.scenes.join('\n').split(LAUGHED_HERE)).toHaveLength(31)
    expect(Math.max(...all.scenes.map((s) => s.length))).toBeLessThanOrEqual(3_000)
    expect(one(merry, 8_000).laughs).toBeGreaterThan(5)
  })

  it('shares them over the requests it may use, in table order', () => {
    const night = long(400, [20, 120, 220, 320])
    const size = one(night, 100_000).scenes[0].length
    expect(laughScenes(night, size * 2 + 10, 3).map((l) => l.laughs)).toEqual([2, 2])
    expect(laughScenes(night, size + 10, 3).map((l) => l.laughs)).toEqual([1, 1, 1])
  })

  it('leaves out a scene too long for the model, and finds nothing without marks', () => {
    expect(laughScenes(long(80, [20]), 300)).toEqual([])
    expect(laughScenes(long(80, []), 10_000)).toEqual([])
  })
})

describe('addLaughedMoments', () => {
  const picked: ExtrasOutput = {
    quotes: [{ speaker: 'PC-Alpha', line: 'The mule outranks you.', kind: 'funny' }],
    jests: ['The mule was promoted.'],
    gore: ['A sentry fell.'],
  }

  it('only ever adds: a fuller copy of a pick is not swapped in', () => {
    const fuller = {
      speaker: 'PC-Alpha & PC-Beta',
      line: '',
      kind: 'funny' as const,
      exchange: [
        { speaker: 'PC-Beta', line: 'Who made the mule a captain?' },
        { speaker: 'PC-Alpha', line: 'The mule outranks you.' },
      ],
    }
    const fresh = { speaker: 'PC-Beta', line: 'I would like to resign to the mule.', kind: 'funny' as const }
    const out = addLaughedMoments(picked, { quotes: [fuller, fresh, fresh], jests: ['The mule was promoted.'] }, 5)
    expect(out).toEqual({ ...picked, quotes: [...picked.quotes, fresh] })
  })

  it('gives no lines to a jest or gore entry that was picked before', () => {
    const turns = [{ speaker: 'PC-Beta', line: 'Who?' }, { speaker: 'PC-Alpha', line: 'Him.' }]
    const jests = ['The mule was promoted.', 'A sentry fell.', 'The mule resigned.']
    const out = addLaughedMoments(picked, { quotes: [], jests, exchanges: Object.fromEntries(jests.map((j) => [j, turns])) }, 5)
    expect(out.jests).toEqual(['The mule was promoted.', 'The mule resigned.'])
    expect(out.exchanges).toEqual({ 'The mule resigned.': turns })
  })

  it('adds no more than one entry per laugh', () => {
    const quotes = ['one fish', 'two boats', 'three hats'].map((line) => ({ speaker: 'PC-Beta', line, kind: 'funny' as const }))
    const out = addLaughedMoments(picked, { quotes, jests: ['Another.'] }, 2)
    expect(out.quotes).toHaveLength(3)
    expect(out.jests).toEqual(picked.jests)
  })
})

describe('readLaughedMoments', () => {
  it('takes out any mark that was copied along with the words', () => {
    const turn = (speaker: string, line: string) => ({ speaker, line })
    const out = readLaughedMoments({
      jests: [`The mule won. ${LAUGHED_HERE}`, LAUGHED_HERE, 7],
      quotes: [
        { ...turn('PC-Alpha', 'Onward. [table laughed]'), kind: 'funny' },
        { kind: 'funny', context: `The mule leads. ${LAUGHED_HERE}`, exchange: [turn('PC-Beta', 'Who?'), turn('PC-Alpha', `Him. ${LAUGHED_HERE}`)] },
      ],
    }, lineChecker(''))
    expect(out.jests).toEqual(['The mule won.'])
    expect(out.quotes).toHaveLength(2)
    expect(JSON.stringify(out)).not.toMatch(/LAUGHED HERE|table laughed/)
    expect(out.quotes[1].exchange?.[1].line).toBe('Him.')
  })
})
