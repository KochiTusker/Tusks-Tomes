import { describe, expect, it } from 'vitest'
import { craigStart, withPart } from './recordedWhen.js'

const HOUR = 3_600_000

describe('craigStart', () => {
  it('reads the start time', () => {
    const info = 'Recording abc123\r\n\r\nGuild:\t\tTable (1)\r\nChannel:\tVoice (2)\r\nRequester:\tPlayer-One (3)\r\nStart time:\t2026-11-13T19:05:00.000Z\r\n\r\nTracks:\r\n\tPlayer-One (3)\r\n'
    expect(craigStart(info)).toBe('2026-11-13T19:05:00.000Z')
  })

  it.each(['', 'Tracks:\n', 'Start time: last night', 'Start time: 2026-11-13T19:05:00', 'Start time: 2026-13-45T19:05:00Z'])(
    'says nothing for %j', (info) => expect(craigStart(info)).toBeNull(),
  )
})

describe('withPart', () => {
  const first = withPart(undefined, true, '2026-11-13T19:00:00.000Z', HOUR)

  it('runs from the first part to the end of the last, the break between them included', () => {
    expect(withPart(first, false, '2026-11-13T20:30:00.000Z', HOUR)).toEqual({ from: '2026-11-13T19:00:00.000Z', to: '2026-11-13T21:30:00.000Z' })
  })

  it('does not mind parts given in the wrong order', () => {
    expect(withPart(first, false, '2026-11-13T17:30:00.000Z', HOUR)).toEqual({ from: '2026-11-13T17:30:00.000Z', to: '2026-11-13T20:00:00.000Z' })
  })

  it('no longer knows the end once a part does not say when it began', () => {
    const open = withPart(first, false, null, HOUR)
    expect(open).toEqual({ from: '2026-11-13T19:00:00.000Z' })
    expect(withPart(open, false, '2026-11-13T22:00:00.000Z', HOUR)).toEqual({ from: '2026-11-13T19:00:00.000Z' })
  })

  it('does not take a later part for the start', () => {
    expect(withPart(undefined, false, '2026-11-13T22:00:00.000Z', HOUR)).toBeUndefined()
  })
})
