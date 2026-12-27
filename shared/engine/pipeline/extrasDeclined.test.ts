import { describe, expect, it } from 'vitest'
import { applyCuration } from './extrasCuration.js'
import type { UncheckedLists } from './types.js'
import { declinedPart, mergeDeclined, stillUnchecked } from './extrasDeclined.js'

describe('declined parts', () => {
  it('names a part by its number and first words', () => {
    expect(declinedPart('  (Zuri) Hello\nthere  ', 1, 3)).toEqual({ part: 2, of: 3, opening: '(Zuri) Hello there' })
    expect(declinedPart('word '.repeat(80), 0, 1).opening.length).toBeLessThanOrEqual(121)
  })

  it('lists each part once, and is absent when there is none', () => {
    const one = declinedPart('a', 0, 2)
    const two = declinedPart('b', 1, 2)
    expect(mergeDeclined([one], [one, two])).toEqual([one, two])
    expect(mergeDeclined(undefined, [])).toBeUndefined()
  })

  it('survives the final pick', () => {
    const extras = { quotes: [], jests: ['a', 'b', 'c'], gore: [], declined: [declinedPart('a', 0, 1)] }
    expect(applyCuration(extras, '{"keep": ["J1"]}').extras.declined).toEqual(extras.declined)
  })
})

describe('last looks the AI missed', () => {
  it('stand for a list until that list is redone', () => {
    const gore = stillUnchecked(undefined, ['gore'], { sort: ['gore'] })
    expect(gore).toEqual({ sort: ['gore'] })
    expect(stillUnchecked(gore, ['gore'], undefined)).toBeUndefined()
  })

  it('are kept for the lists that were carried over', () => {
    const both = { sort: ['quotes', 'jests'], laughs: ['quotes', 'jests'] } satisfies UncheckedLists
    expect(stillUnchecked(both, ['quotes'], undefined)).toEqual({ sort: ['jests'], laughs: ['jests'] })
    expect(stillUnchecked({ laughs: ['quotes', 'jests'] }, ['gore'], { sort: ['gore'] })).toEqual({
      sort: ['gore'],
      laughs: ['quotes', 'jests'],
    })
  })
})
