import { describe, expect, it } from 'vitest'
import {
  computeCondenseTarget,
  countWords,
  estimateChronicleWords,
  proportionalChunkTarget,
  roughly,
  spokenWords,
} from './wordCount.js'

describe('countWords', () => {
  it('returns 0 for empty input', () => {
    expect(countWords('')).toBe(0)
  })

  it('returns 0 for whitespace-only input', () => {
    expect(countWords('   \n\t  ')).toBe(0)
  })

  it('counts simple words', () => {
    expect(countWords('hello world')).toBe(2)
  })

  it('collapses multiple whitespace', () => {
    expect(countWords('hello   world')).toBe(2)
    expect(countWords('hello\n\nworld')).toBe(2)
    expect(countWords('hello\tworld')).toBe(2)
  })

  it('treats punctuation as part of a word', () => {
    // "Hello, world!" is two whitespace-separated tokens — punctuation
    // doesn't split. This matches the rough-prose-counter contract the
    // Phase 6 prompt operates on (so the model's word count matches ours).
    expect(countWords('Hello, world!')).toBe(2)
    expect(countWords("don't go")).toBe(2)
  })

  it('counts a representative chronicle paragraph', () => {
    // "silver-and-grey" is hyphenated and counts as one whitespace-
    // separated token. Same as how the LLM's word-count check will see it.
    const para =
      'The party reached Plovergate at dusk. A guard in silver-and-grey livery stepped forward, spear held more out of habit than vigilance.'
    expect(countWords(para)).toBe(21)
  })
})

describe('computeCondenseTarget', () => {
  it('returns 0 for empty chronicle', () => {
    expect(computeCondenseTarget(0, 25)).toBe(0)
  })

  it('returns 0 for 0% slider', () => {
    expect(computeCondenseTarget(10000, 0)).toBe(0)
  })

  it('returns the chronicle word count at 100%', () => {
    expect(computeCondenseTarget(12345, 100)).toBe(12345)
  })

  it('rounds 25% of 12000 to 3000', () => {
    expect(computeCondenseTarget(12000, 25)).toBe(3000)
  })

  it('rounds 20% of 8000 to 1600 (the new default for typical sessions)', () => {
    expect(computeCondenseTarget(8000, 20)).toBe(1600)
  })

  it('rounds 5% of 8000 to 400 (the cheapest setting)', () => {
    expect(computeCondenseTarget(8000, 5)).toBe(400)
  })

  it('handles 5% increment steps cleanly across a realistic chronicle size', () => {
    // 14,000 words is a typical 3-hour Craig session.
    expect(computeCondenseTarget(14000, 5)).toBe(700)
    expect(computeCondenseTarget(14000, 10)).toBe(1400)
    expect(computeCondenseTarget(14000, 15)).toBe(2100)
    expect(computeCondenseTarget(14000, 20)).toBe(2800)
    expect(computeCondenseTarget(14000, 25)).toBe(3500)
    expect(computeCondenseTarget(14000, 50)).toBe(7000)
    expect(computeCondenseTarget(14000, 75)).toBe(10500)
  })

  it('rounds half values away from zero (Math.round) to keep target integral', () => {
    // 25% of 11 = 2.75; Math.round rounds to 3. Doc-anchored: any future
    // change from Math.round to Math.floor changes the cap behaviour for
    // boundary cases and should fail this test deliberately.
    expect(computeCondenseTarget(11, 25)).toBe(3)
  })
})

describe('proportionalChunkTarget', () => {
  it('passes the target through unchanged for a single full-size chunk', () => {
    expect(proportionalChunkTarget(2000, 10000, 10000)).toBe(2000)
  })

  it('splits the target by each chunk\'s share of the total', () => {
    // Two equal chunks of a 2000-word target → ~1000 each; the sum lands on
    // the whole target regardless of how many chunks it took.
    expect(proportionalChunkTarget(2000, 5000, 10000)).toBe(1000)
    // A 30% chunk gets 30% of the target.
    expect(proportionalChunkTarget(2000, 3000, 10000)).toBe(600)
  })

  it('three uneven chunks sum back to (approximately) the whole target', () => {
    const total = 12000
    const chunks = [6000, 4000, 2000]
    const sum = chunks.reduce((s, c) => s + (proportionalChunkTarget(2000, c, total) ?? 0), 0)
    expect(sum).toBe(2000)
  })

  it('returns the target unchanged when there is no target or zero total', () => {
    expect(proportionalChunkTarget(undefined, 5000, 10000)).toBeUndefined()
    expect(proportionalChunkTarget(0, 5000, 10000)).toBe(0)
    expect(proportionalChunkTarget(2000, 5000, 0)).toBe(2000)
  })

  it('never returns 0 for a non-empty target on a tiny chunk', () => {
    expect(proportionalChunkTarget(2000, 1, 1_000_000)).toBe(1)
  })
})

describe('spokenWords', () => {
  it('counts what was said, however the transcript is tagged', () => {
    const said = ['The gate opens slowly', 'I walk through it']
    const texts = [
      `[DM (Name)] ${said[0]}\n[PC-Alpha (Name)] ${said[1]}`,
      `0:00:01.000,0:00:04.000\n[DM (Name)] ${said[0]}\n\n0:00:04.000,0:00:06.000\n[PC-Alpha (Name)] ${said[1]}`,
      said.join('\n'),
    ]
    expect(texts.map(spokenWords)).toEqual([8, 8, 8])
  })
  it('is 0 without a transcript', () => expect(spokenWords('')).toBe(0))
})

describe('estimateChronicleWords', () => {
  const sessions = (...ratios: number[]) => ratios.map((r) => ({ spoken: 10_000, chronicle: 10_000 * r }))

  it('lands within 10% of the measured long session, where the old figure was 22% short', () => {
    // 42,918 words spoken, 33,187 in the chronicle; 25,761 was shown.
    expect(Math.abs(estimateChronicleWords(42_918, []) / 33_187 - 1)).toBeLessThan(0.1)
  })
  it('moves towards what this install writes, and one odd session does not throw it', () => {
    expect(estimateChronicleWords(10_000, sessions(0.5))).toBe(6000)
    expect(estimateChronicleWords(10_000, sessions(0.5, 0.52, 0.48))).toBe(5100)
    expect(estimateChronicleWords(10_000, sessions(0.5, 1.9, 0.52, 0.48))).toBe(5200)
  })
  it('goes by the newest five', () => {
    expect(estimateChronicleWords(10_000, sessions(1, 1, 1, 1, 1, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3))).toBe(10_000)
  })
  it('passes over snippets and chronicles that do not match their transcript', () => {
    const odd = [{ spoken: 300, chronicle: 300 }, { spoken: 10_000, chronicle: 900 }, { spoken: 2000, chronicle: 30_000 }]
    expect(estimateChronicleWords(10_000, odd)).toBe(7000)
  })
  it('is 0 without a transcript', () => expect(estimateChronicleWords(0, [])).toBe(0))
})

describe('roughly', () => {
  it('shows two figures', () => {
    expect([30_043, 3004, 987, 40, 0].map(roughly)).toEqual(['30,000', '3,000', '990', '40', '0'])
  })
})
