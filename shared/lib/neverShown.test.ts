import { describe, expect, it } from 'vitest'
import { LEFT_OUT, neverShown, withoutNeverShown } from './neverShown'

describe('neverShown', () => {
  it('stops sexual words beside a minor, in any case', () => {
    expect(neverShown('Something sexual about a child.')).toBe(true)
    expect(neverShown('SEXUAL, and she is 15 years old')).toBe(true)
  })

  it.each([
    'The orphans hid while the goblins swore: "Fuck off, you bastards!"',
    'Those fucking kids stole my hat.',
    'She kissed the child on the forehead and drew naked steel.',
    'The two of them had sex in the inn.',
    'The teenager cut the troll in half.',
    'The child slept while the bard sang.',
    'Fuck this, get the kids out!',
    'The children slept with their boots on.',
    'The child aroused suspicion at the gate.',
    'He was thirty-five years old and naked.',
  ])('leaves ordinary table talk alone: %s', (line) => {
    expect(neverShown(line)).toBe(false)
  })

  it('marks only the sentence it stops, and keeps the layout', () => {
    const prose = '# Title\n\nThe gate fell. Something sexual about a child. "Run!" she cried.\n\nThey ran.'
    expect(withoutNeverShown(prose)).toBe(`# Title\n\nThe gate fell. ${LEFT_OUT} "Run!" she cried.\n\nThey ran.`)
  })

  it('stops two sentences that only break the rule side by side', () => {
    expect(withoutNeverShown('The gate fell. She was fifteen years old. The scene was sexual. They ran.')).toBe(
      `The gate fell. ${LEFT_OUT} ${LEFT_OUT} They ran.`,
    )
    const apart = 'The child went home.\n\nThe grown-ups had sex.'
    expect(withoutNeverShown(apart)).toBe(apart)
  })

  it('returns anything else exactly as it was', () => {
    const prose = 'The child laughed.\n\nLater, the grown-ups had sex.  Two spaces stay. '
    expect(withoutNeverShown(prose)).toBe(prose)
  })
})
