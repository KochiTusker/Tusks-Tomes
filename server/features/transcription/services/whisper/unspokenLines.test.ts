import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Segment } from './invoke.js'
import type { DoubtedLine } from './openrouterFormat.js'
import { withoutUnspokenLines } from './unspokenLines.js'

const line = (text: string, startMs: number): Segment => ({ startMs, endMs: startMs + 500, text, words: [], confidence: -0.6 })
const doubt = (segment: Segment, noVoiceBelow = 0.5): DoubtedLine => ({ segment, startMs: segment.startMs, endMs: segment.endMs, noVoiceBelow })
const pieces = [{ file: 'a.wav' }, { file: 'b.wav' }, { file: 'c.wav' }]

describe('withoutUnspokenLines', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  it('leaves a line out only when it is in doubt and no voice is heard there', async () => {
    const [bye, yes, hello] = [line('Bye.', 0), line('Yes.', 900), line('Hello there.', 0)]
    const ask = vi.fn(async () => [[0.07, 0.96]])
    const answers = [{ segments: [hello], costUsd: 1 }, { segments: [bye, yes], doubted: [doubt(bye), doubt(yes)], costUsd: 2 }, { segments: [] }]
    const kept = await withoutUnspokenLines(pieces, answers, undefined, ask)
    expect(kept.map((a) => a.segments.map((s) => s.text))).toEqual([['Hello there.'], ['Yes.'], []])
    expect(kept[1]).toMatchObject({ costUsd: 2 })
    expect(ask).toHaveBeenCalledWith([{ path: 'b.wav', spans: [[0, 500], [900, 1400]] }], undefined)
  })

  it('holds each line to its own limit', async () => {
    const [scored, short] = [line('Bye.', 0), line('Up.', 900)]
    const answers = [{ segments: [scored, short], doubted: [doubt(scored), doubt(short, 0.1)] }]
    const kept = await withoutUnspokenLines(pieces, answers, undefined, async () => [[0.4, 0.4]])
    expect(kept[0].segments).toEqual([short])
  })

  it('asks nothing when no line is doubted', async () => {
    const ask = vi.fn()
    const answers = [{ segments: [line('Yes.', 0)], doubted: [] }]
    expect(await withoutUnspokenLines(pieces, answers, undefined, ask)).toBe(answers)
    expect(ask).not.toHaveBeenCalled()
  })

  it('keeps every line when the check cannot run', async () => {
    const bye = line('Bye.', 0)
    const answers = [{ segments: [bye], doubted: [doubt(bye)] }]
    const kept = await withoutUnspokenLines(pieces, answers, undefined, () => Promise.reject(new Error('no Python here')))
    expect(kept).toBe(answers)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('no Python here'))
  })

  it('stops with the run', async () => {
    const bye = line('Bye.', 0)
    const stop = new AbortController()
    stop.abort()
    await expect(
      withoutUnspokenLines(pieces, [{ segments: [bye], doubted: [doubt(bye)] }], stop.signal, () => Promise.reject(new Error('stopped'))),
    ).rejects.toThrow('Aborted')
  })
})
