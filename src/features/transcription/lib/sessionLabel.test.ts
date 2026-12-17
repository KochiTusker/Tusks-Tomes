import { describe, expect, it } from 'vitest'
import { defaultSessionLabel } from './sessionLabel'

describe('defaultSessionLabel', () => {
  it('joins campaign and session number the way the rest of the app titles a session', () => {
    expect(defaultSessionLabel('The Sunken Keep', 42)).toBe('The Sunken Keep — Session 42')
  })
  it('trims the campaign and falls back to the number alone', () => {
    expect(defaultSessionLabel('  The Sunken Keep  ', 3)).toBe('The Sunken Keep — Session 3')
    expect(defaultSessionLabel('   ', 3)).toBe('Session 3')
  })
  it('drops a number that is not a positive whole number', () => {
    expect(defaultSessionLabel('The Sunken Keep', 0)).toBe('The Sunken Keep')
    expect(defaultSessionLabel('', Number.NaN)).toBe('')
  })
})
