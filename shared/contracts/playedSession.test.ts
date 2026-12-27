import { describe, expect, it } from 'vitest'
import { readPlayed } from './playedSession'

describe('readPlayed', () => {
  it('keeps the days, the time and the length', () => {
    const played = { playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 220, transcribedOn: '2026-11-15' }
    expect(readPlayed({ ...played, chronicle: 'text' } as object)).toEqual(played)
  })

  it.each([
    { playedOn: '13/11/2026' }, { playedOn: '2026-02-31' }, { playedOn: 20261113 },
    { playedFrom: '24:00' }, { playedFrom: '7pm' }, { transcribedOn: '2026-11-15T10:00:00Z' }, { transcribedOn: null },
    { playedMinutes: 0 }, { playedMinutes: 90.5 }, { playedMinutes: 1441 }, { playedMinutes: '90' },
  ])('leaves out %o', (bad) => {
    expect(readPlayed(bad)).toEqual({})
  })

  it('empties what is sent as null, and says nothing about the rest', () => {
    const change = readPlayed({ playedOn: null })
    expect('playedOn' in change).toBe(true)
    expect({ playedOn: '2026-11-13', playedMinutes: 90, ...change }).toEqual({ playedOn: undefined, playedMinutes: 90 })
  })
})
