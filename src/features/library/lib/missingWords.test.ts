import { describe, expect, it } from 'vitest'
import { missingWords } from './missingWords'

describe('what a finished chronicle says about missing lines', () => {
  it('says nothing when there are none', () => {
    expect(missingWords()).toBeNull()
    expect(missingWords(0)).toBeNull()
  })

  it('says about how many, and where they still are', () => {
    expect(missingWords(1)).toBe('About 1 line seems to be missing from the corrected transcript. The transcript you gave Tomes still has it.')
    expect(missingWords(1200)).toBe('About 1,200 lines seem to be missing from the corrected transcript. The transcript you gave Tomes still has them.')
  })
})
