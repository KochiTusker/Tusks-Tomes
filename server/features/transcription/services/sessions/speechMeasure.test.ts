import { describe, expect, it } from 'vitest'
import { addTrack, EMPTY_MEASURE } from './speechMeasure.js'

describe('addTrack', () => {
  it('sums track audio, speech and pieces, and bills short pieces at the minimum', () => {
    const m = addTrack(addTrack(EMPTY_MEASURE, 60_000, [{ startMs: 0, endMs: 4_000 }, { startMs: 20_000, endMs: 35_000 }]), 30_000, [
      { startMs: 1_000, endMs: 3_000 },
    ])
    expect(m).toEqual({
      tracks: 2,
      trackMs: 90_000,
      sentMs: 21_000,
      pieces: 3,
      billedMsAtMinimum: { '10': 10_000 + 15_000 + 10_000 },
    })
  })
})
