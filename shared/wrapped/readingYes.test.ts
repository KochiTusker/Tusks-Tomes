import { describe, expect, it } from 'vitest'
import { notCovered, yesIn, type Payer } from './readingYes.js'

const price = (usd: number, ...paidBy: Payer[]) => ({ paidBy, usd })

describe('what a yes covers', () => {
  it('is the keys it was given for, and their repairs, but never more than repairs', () => {
    expect(notCovered(price(0), price(0))).toBeNull()
    expect(notCovered(price(0), price(0.3, 'gemini'))).toBe('charges')
    expect(notCovered(price(0.3, 'gemini'), price(0.3, 'openrouter'))).toBe('charges')
    expect(notCovered(price(0.3, 'gemini'), price(0, 'gemini-repairs'))).toBeNull()
    expect(notCovered(price(0, 'gemini-repairs'), price(0.01, 'gemini'))).toBe('charges')
    expect(notCovered(price(0, 'gemini-repairs'), price(0, 'openrouter-repairs'))).toBe('charges')
    expect(notCovered(price(0.3, 'gemini'), price(0))).toBeNull()
  })

  it('is about the price that was shown: more than double, and at least 5 cents more, is asked about', () => {
    const from = (yes: number, now: number) => notCovered(price(yes, 'openrouter'), price(now, 'openrouter'))
    expect(from(0.03, 0.35)).toBe('dearer')
    expect(from(0.01, 0.05)).toBeNull()
    expect(from(0.02, 0.07)).toBe('dearer')
    expect(from(0.2, 0.4)).toBeNull()
    expect(from(0.2, 0.41)).toBe('dearer')
    expect(from(0.4, 0.1)).toBeNull()
  })

  it('is nothing where it was saved without them', () => {
    expect(yesIn(null)).toEqual(price(0))
    expect(yesIn({ wrappedReadsPaidBy: ['somebody', 'gemini'], wrappedReadsUsd: -1 })).toEqual(price(0, 'gemini'))
    expect(yesIn({ wrappedReadsPaidBy: 'gemini', wrappedReadsUsd: 0.2 })).toEqual(price(0.2))
  })
})
