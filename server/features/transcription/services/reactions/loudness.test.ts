import { describe, expect, it } from 'vitest'
import { findLoudCues, spanLevelDb, tagLoudCues, type CueLevel } from './loudness.js'
import { frameLevelsDb } from '../audio/levels.js'

function tone(amplitude: number, ms: number, sampleRate = 16_000): Int16Array {
  const n = Math.round((sampleRate * ms) / 1000)
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) out[i] = Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 220 * i) / sampleRate))
  return out
}

describe('frameLevelsDb / spanLevelDb', () => {
  it('measures a sine near its expected dBFS and ignores silence', () => {
    const pcm = new Int16Array([...tone(0, 500), ...tone(0.5, 500)])
    const levels = frameLevelsDb(pcm)
    expect(levels).toHaveLength(20)
    expect(levels[0]).toBeLessThan(-100)
    // A sine at 0.5 peak has RMS 0.354 → about -9 dBFS.
    expect(levels[15]).toBeCloseTo(-9, 0)
    expect(spanLevelDb(levels, 0, 500)).toBeNaN()
    expect(spanLevelDb(levels, 0, 1000)).toBeCloseTo(-9, 0)
  })
})

describe('findLoudCues', () => {
  const cues = (userId: string, levels: number[]): CueLevel[] =>
    levels.map((levelDb, i) => ({ userId, absStartMs: i * 1000, absEndMs: i * 1000 + 800, levelDb }))

  it('judges each player against their own level, so a loud player is not always loud', () => {
    const quiet = cues('quiet', [...Array(20).fill(-30), -18])
    const loudTalker = cues('loudTalker', [...Array(20).fill(-12), -10])
    const { players, loud } = findLoudCues([...quiet, ...loudTalker])
    expect(players.map((p) => p.userId).sort()).toEqual(['loudTalker', 'quiet'])
    expect(loud).toEqual([{ userId: 'quiet', absStartMs: 20_000, absEndMs: 20_800, riseDb: 12 }])
  })

  it('needs a bigger rise from a player whose level swings widely', () => {
    const swingy = cues('swingy', [-30, -20, -30, -20, -30, -20, -30, -20, -30, -20, -30, -20, -12])
    expect(findLoudCues(swingy).loud).toEqual([])
  })

  it('still hears a shout from a player whose level swings so widely that three spreads is beyond full volume', () => {
    const wild = cues('wild', [...Array(10).fill([-34, -24, -16]).flat(), -6])
    const { players, loud } = findLoudCues(wild)
    expect(players[0].thresholdDb).toBe(players[0].medianDb + 9)
    expect(loud.map((l) => l.absStartMs)).toEqual([30_000])
  })

  it('skips players with too few cues to set a baseline', () => {
    expect(findLoudCues(cues('rare', [-30, -30, -5])).players).toEqual([])
  })
})

describe('tagLoudCues', () => {
  const sbv = ['0:00:01.000,0:00:02.500', '[Meera] We march.', '', '0:00:03.000,0:00:04.000', '[Ragnhild] Never!', ''].join('\n')

  it('tags exactly the cues whose timestamps match, once', () => {
    const loud = [{ userId: 'm', absStartMs: 3000, absEndMs: 4000, riseDb: 9 }]
    const once = tagLoudCues(sbv, loud)
    expect(once).toBe(sbv.replace('[Ragnhild] Never!', '[Ragnhild] Never! [loud]'))
    expect(tagLoudCues(once, loud)).toBe(once)
  })

  it('leaves the SBV untouched when nothing is loud or nothing lines up', () => {
    expect(tagLoudCues(sbv, [])).toBe(sbv)
    expect(tagLoudCues(sbv, [{ userId: 'm', absStartMs: 3001, absEndMs: 4000, riseDb: 9 }])).toBe(sbv)
  })
})
