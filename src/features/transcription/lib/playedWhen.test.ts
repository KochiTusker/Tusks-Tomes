import { describe, expect, it } from 'vitest'
import { playedWhen as whenOf } from './playedWhen'

type Session = Parameters<typeof whenOf>[0]
const playedWhen = (s: Omit<Session, 'processing'>, transcribedAt: string | null = null) => whenOf({ ...s, processing: { transcribedAt, sbvPath: null } })

const audio = (...ends: number[]) => [{ discordUserId: 'a', utterances: ends.map((endedAtMs) => ({ utteranceId: 'u', startedAtMs: 0, endedAtMs, filename: 'u.flac', durationMs: endedAtMs })) }]
// Built from local parts, so the test holds in any time zone.
const at = (hour: number, minute: number) => new Date(2026, 10, 13, hour, minute).toISOString()

describe('playedWhen', () => {
  it('gives the local day and time, and the length with its breaks', () => {
    expect(playedWhen({ recorded: { from: at(19, 5), to: at(23, 0) }, participants: audio(3 * 3_600_000) }))
      .toEqual({ playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 235 })
  })

  it('without the start, gives only how long the audio is', () => {
    expect(playedWhen({ participants: audio(3_600_000, 7_260_000) })).toEqual({ playedMinutes: 121 })
  })

  it('gives only what was recorded of several parts whose breaks are not known', () => {
    const [one] = audio(3_600_000)
    const later = { ...one, utterances: [{ ...one.utterances[0], startedAtMs: 3_600_000, endedAtMs: 7_200_000 }] }
    expect(playedWhen({ recorded: { from: at(19, 5) }, participants: [one, later] })).toEqual({ playedOn: '2026-11-13', playedFrom: '19:05', recordedMinutes: 120 })
  })

  it('says when it was transcribed, and never takes that for the day it was played', () => {
    expect(playedWhen({ participants: [] }, at(23, 30))).toEqual({ transcribedOn: '2026-11-13' })
  })

  it('leaves out a length that makes no sense', () => {
    expect(playedWhen({ recorded: { from: at(1, 0), to: new Date(2026, 10, 20).toISOString() }, participants: [] }))
      .toEqual({ playedOn: '2026-11-13', playedFrom: '01:00' })
    expect(playedWhen({ participants: [] })).toEqual({})
  })
})
