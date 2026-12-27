import { describe, expect, it } from 'vitest'
import { findTableLaughs, type Laugh } from './laughter.js'

const laugh = (userId: string, startMs: number, endMs: number, score = 0.4): Laugh => ({ userId, startMs, endMs, score })

describe('findTableLaughs', () => {
  it('joins people laughing at the same time, or just after each other, into one moment', () => {
    expect(
      findTableLaughs([laugh('b', 2_500, 4_000), laugh('a', 1_000, 2_000), laugh('c', 6_000, 7_000)], false),
    ).toEqual([{ startMs: 1_000, endMs: 7_000, userIds: ['a', 'b', 'c'] }])
  })

  it('leaves out one person laughing alone, and doubtful laughs', () => {
    expect(findTableLaughs([laugh('a', 0, 500), laugh('b', 9_000, 9_500)], false)).toEqual([])
    expect(findTableLaughs([laugh('a', 0, 500), laugh('b', 100, 500, 0.12)], false)).toEqual([])
    expect(findTableLaughs([laugh('a', 0, 500), laugh('a', 1_000, 1_500)], false)).toEqual([])
  })

  it('counts every sure laugh when one track holds everyone', () => {
    expect(findTableLaughs([laugh('all', 0, 500), laugh('all', 9_000, 9_500, 0.1)], true)).toEqual([
      { startMs: 0, endMs: 500, userIds: ['all'] },
    ])
  })
})
