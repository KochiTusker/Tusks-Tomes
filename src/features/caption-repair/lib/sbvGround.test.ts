import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cutShortCall, refusedCall } from '@shared/engine/providers/providers/shared'
import type { SbvCue } from '@/features/pipeline'
import { groundSbvCues, type SbvGroundEvent } from './sbvGround'

const ai = vi.hoisted(() => ({ cutShort: undefined as true | undefined, answer: (_lines: string[], _call: number): string => '', asked: [] as string[][] }))
vi.mock('@shared/engine/pipeline/chosenAi', () => ({
  chosenAi: async () => ({
    model: 'a-model',
    isLocal: false,
    provider: {
      generate: async (req: { userPrompt: string }) => {
        const lines = req.userPrompt.split('\n').filter((l) => /^\[\d+\] cue/.test(l))
        ai.asked.push(lines)
        return { text: ai.answer(lines, ai.asked.length), cutShort: ai.cutShort }
      },
    },
  }),
}))
vi.mock('@/features/corrections', async (real) => ({ ...(await real<object>()), getGlossary: async () => ({ version: 1, safeReplacements: [], contextualHints: [] }) }))

const cues = Array.from({ length: 20 }, (_, i): SbvCue => ({ startStr: '0:00:01.000', endStr: '0:00:02.000', startMs: 0, endMs: 1, text: `cue ${i + 1} of the gaurd` }))
const fixed = (lines: string[]) => lines.map((l) => l.replace('gaurd', 'guard')).join('\n')
const repair = async () => {
  const events: SbvGroundEvent[] = []
  const result = await groundSbvCues({ cues, kb: [], callbacks: { onEvent: (e) => events.push(e) } })
  return { texts: result.cues.map((c) => c.text), done: events.find((e) => e.type === 'complete') }
}

describe('captions the AI left out of its answer', () => {
  beforeEach(() => Object.assign(ai, { asked: [], cutShort: undefined }))

  it('are asked for once more, with the one it may have stopped in the middle of', async () => {
    ai.answer = (lines, call) => (call === 1 ? fixed(lines.slice(0, 12)).slice(0, -4) : fixed(lines))
    const { texts, done } = await repair()
    expect(texts.every((t) => t.endsWith('of the guard'))).toBe(true)
    expect(ai.asked.map((l) => l.length)).toEqual([20, 5, 4])
    expect(done).not.toHaveProperty('skipped')
  })

  it('an answer its AI stopped is not trusted with its last cue, even the last of all', async () => {
    ai.cutShort = true
    ai.answer = (lines, call) => (call === 1 ? fixed(lines).slice(0, -4) : fixed(lines))
    await repair()
    expect(ai.asked.map((l) => l.length)).toEqual([20, 1])
  })

  it.each<[string, () => string, number, number]>([
    ['chat', () => 'Sure! Happy to look at your captions.', 3, 20],
    ['nothing before its limit', () => { throw cutShortCall('no text') }, 3, 20],
    ['a refusal, which is not asked twice', () => { throw refusedCall('blocked') }, 1, 20],
  ])('keep their own words and are counted when the answer is %s', async (_name, answer, calls, skipped) => {
    ai.answer = answer
    const { texts, done } = await repair()
    expect(texts).toEqual(cues.map((c) => c.text))
    expect(ai.asked).toHaveLength(calls)
    expect(done).toMatchObject({ skipped })
  })

  it('an ordinary failure still stops the repair', async () => {
    ai.answer = () => { throw new Error('no network') }
    await expect(repair()).rejects.toThrow('no network')
  })
})
