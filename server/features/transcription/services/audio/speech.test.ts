import { describe, expect, it } from 'vitest'
import { DEFAULT_PIECE_PLAN, planPieces, speechFromLevels, speechThresholdDb, type Span } from './speech.js'

const SILENT = -120

/** Levels for a track of `ms` with speech (at -25 dB) over `talk`. */
function levelsFor(ms: number, talk: Span[], frameMs = 10, quiet = SILENT): number[] {
  return Array.from({ length: ms / frameMs }, (_, i) =>
    talk.some((t) => i * frameMs >= t.startMs && i * frameMs < t.endMs) ? -25 : quiet,
  )
}

/** True when every speech span lies wholly inside one piece. */
function covered(speech: Span[], pieces: Span[]): boolean {
  return speech.every((s) => pieces.some((p) => p.startMs <= s.startMs && p.endMs >= s.endMs))
}

describe('speechThresholdDb', () => {
  it('uses the shared floor on a gated Discord track', () => {
    expect(speechThresholdDb(levelsFor(60_000, [{ startMs: 1000, endMs: 3000 }]))).toBe(-55)
  })

  it('rises above a steady noise floor on an ungated track', () => {
    expect(speechThresholdDb(levelsFor(60_000, [{ startMs: 1000, endMs: 3000 }], 10, -62))).toBe(-52)
  })

  it('never sits so high it drops quiet talk, however loud the room', () => {
    expect(speechThresholdDb(levelsFor(60_000, [{ startMs: 1000, endMs: 3000 }], 10, -48))).toBe(-40)
  })

  // A line set at median + 10 would cut all the talk from a track that is
  // mostly talk, and the transcript would come back empty.
  it('keeps the talk on a track that is mostly talk', () => {
    const talk = [{ startMs: 0, endMs: 42_000 }]
    for (const quiet of [SILENT, -70]) {
      const levels = levelsFor(60_000, talk, 10, quiet)
      const line = speechThresholdDb(levels)
      expect(speechFromLevels(levels, 10, line, 60_000)).toEqual([{ startMs: 0, endMs: 42_000 }])
    }
  })

  it('never drops below the shared floor', () => {
    expect(speechThresholdDb(levelsFor(60_000, [], 10, -90))).toBe(-55)
  })
})

describe('speechFromLevels', () => {
  it('returns the runs above the line in track milliseconds', () => {
    const talk = [
      { startMs: 1000, endMs: 2500 },
      { startMs: 7000, endMs: 7300 },
    ]
    expect(speechFromLevels(levelsFor(10_000, talk), 10, -55, 10_000)).toEqual(talk)
  })

  it('closes a run that reaches the end of the track', () => {
    expect(speechFromLevels(levelsFor(5_000, [{ startMs: 4000, endMs: 5000 }]), 10, -55, 5_000)).toEqual([
      { startMs: 4000, endMs: 5000 },
    ])
  })
})

describe('planPieces', () => {
  it('keeps short pauses inside one piece and splits at long silences', () => {
    const speech = [
      { startMs: 1000, endMs: 3000 },
      { startMs: 3800, endMs: 5000 }, // 800 ms pause: same piece
      { startMs: 20_000, endMs: 21_000 }, // 15 s silence: new piece
    ]
    const { pieces, hardCuts } = planPieces(speech, 60_000)
    expect(pieces).toEqual([
      { startMs: 500, endMs: 5500 },
      { startMs: 19_500, endMs: 21_500 },
    ])
    expect(hardCuts).toBe(0)
    expect(covered(speech, pieces)).toBe(true)
  })

  it('never lets two pieces overlap, even when their cushions would', () => {
    // A long talk run forces a piece break inside a short gap.
    const speech: Span[] = []
    for (let s = 0; s < 120_000; s += 5_000) speech.push({ startMs: s + 100, endMs: s + 4_700 })
    const { pieces } = planPieces(speech, 130_000)
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].startMs).toBeGreaterThanOrEqual(pieces[i - 1].endMs)
    expect(pieces.every((p) => p.endMs - p.startMs <= DEFAULT_PIECE_PLAN.maxPieceMs + 2 * DEFAULT_PIECE_PLAN.padMs)).toBe(true)
    expect(covered(speech, pieces)).toBe(true)
  })

  it('cuts a run with no pause at the limit and reports it', () => {
    const { pieces, hardCuts } = planPieces([{ startMs: 0, endMs: 100_000 }], 100_000)
    expect(hardCuts).toBe(2)
    // The limit leaves room for the padding, so no piece passes 45 s.
    expect(pieces.map((p) => [p.startMs, p.endMs])).toEqual([
      [0, 44_000],
      [44_000, 88_000],
      [88_000, 100_000],
    ])
  })

  it('breaks at the pause before the span that does not fit when that pause is the widest', () => {
    // Review cases: a 10 ms dip at 20 s and a 1.5 s pause at 40 s.
    const a = planPieces(
      [
        { startMs: 0, endMs: 20_000 },
        { startMs: 20_010, endMs: 40_000 },
        { startMs: 41_500, endMs: 50_000 },
      ],
      50_000,
    )
    expect(a.hardCuts).toBe(0)
    expect(a.pieces).toHaveLength(2)
    expect(a.pieces[0].endMs).toBeGreaterThan(40_000)
    expect(a.pieces[1].startMs).toBeLessThan(41_500)

    const words: Span[] = []
    for (let t = 0; t < 42_800; t += 1_100) words.push({ startMs: t, endMs: t + 1_000 })
    const last = words[words.length - 1].endMs
    for (let t = last + 1_500; t < 70_000; t += 1_100) words.push({ startMs: t, endMs: t + 1_000 })
    const b = planPieces(words, 70_000)
    expect(b.pieces).toHaveLength(2)
    expect(b.pieces[0].endMs).toBeGreaterThan(last)
    expect(b.pieces[1].startMs).toBeLessThan(last + 1_500)
  })

  it('breaks a long stretch of talk at its widest pause, not at the first short one', () => {
    // Words every 1.1 s with 100 ms gaps, and one 1.5 s pause at 30 s.
    const speech: Span[] = []
    for (let t = 0; t < 29_000; t += 1_100) speech.push({ startMs: t, endMs: t + 1_000 })
    for (let t = 30_500; t < 60_000; t += 1_100) speech.push({ startMs: t, endMs: t + 1_000 })
    const { pieces, hardCuts } = planPieces(speech, 60_000)
    expect(hardCuts).toBe(0)
    expect(pieces).toHaveLength(2)
    expect(pieces[0].endMs).toBeGreaterThan(28_600)
    expect(pieces[1].startMs).toBeLessThan(30_500)
    expect(pieces[0].endMs).toBeLessThanOrEqual(pieces[1].startMs)
    for (const p of pieces) expect(p.endMs - p.startMs).toBeLessThanOrEqual(45_000)
  })

  it('drops a lone click but keeps a short word next to speech', () => {
    const speech = [
      { startMs: 10_000, endMs: 10_040 }, // 40 ms click, alone
      { startMs: 30_000, endMs: 31_000 },
      { startMs: 31_500, endMs: 31_540 }, // 40 ms consonant beside speech
    ]
    const { pieces } = planPieces(speech, 60_000)
    expect(pieces).toEqual([{ startMs: 29_500, endMs: 32_040 }])
  })

  it('keeps a short interjection on its own', () => {
    const { pieces } = planPieces([{ startMs: 5_000, endMs: 5_200 }], 60_000)
    expect(pieces).toEqual([{ startMs: 4_500, endMs: 5_700 }])
  })

  it('stays inside the track at both ends', () => {
    const { pieces } = planPieces([{ startMs: 100, endMs: 1_000 }, { startMs: 9_000, endMs: 9_900 }], 10_000)
    expect(pieces[0].startMs).toBe(0)
    expect(pieces[pieces.length - 1].endMs).toBe(10_000)
  })

  it('sends nothing for a track that is all silence', () => {
    expect(planPieces([], 3_600_000).pieces).toEqual([])
  })
})
