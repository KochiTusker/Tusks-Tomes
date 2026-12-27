import { describe, expect, it } from 'vitest'
import { formatContextualHints, pickHintsFor } from './preGround.js'
import type { ContextualHint } from './data/corrections.js'

const HINTS: ContextualHint[] = [
  {
    canonical: 'Iz',
    commonMishears: ['is', 'Iza', 'Izz'],
    notes: 'Lord Iz is a player character; sentence-initial "Is" is the trap.',
  },
  {
    canonical: 'Tiamat',
    commonMishears: ['Tia mat', 'Tia-mat', 'Tiomat'],
    notes: 'Five-headed dragon goddess.',
  },
  {
    canonical: 'Tallowmere',
    notes: 'Lord of the city of Osierbank.',
  },
]

describe('pickHintsFor', () => {
  it('returns empty string when no hint matches the chunk', () => {
    const chunk = 'The party walked through a forest, encountered a bear, and won initiative.'
    expect(pickHintsFor(chunk, HINTS)).toBe('')
  })

  it('matches a canonical name in the chunk text', () => {
    const chunk = 'Tallowmere waved them inside the keep.'
    const result = pickHintsFor(chunk, HINTS)
    expect(result).toContain('Tallowmere')
    expect(result).not.toContain('Iz')
    expect(result).not.toContain('Tiamat')
  })

  it('matches when a mis-heard form (not the canonical) appears in the chunk', () => {
    // The hint exists to fix this mis-hearing — filtering it out because
    // only the misspelling appears in the raw text would defeat the
    // hint's purpose.
    const chunk = 'And is he raised his sword, the dragon roared.'
    const result = pickHintsFor(chunk, HINTS)
    expect(result).toContain('Iz')
  })

  it('matches multiple hints when multiple triggers appear', () => {
    const chunk = 'Tallowmere is standing firm as Tiamat descends upon Osierbank.'
    const result = pickHintsFor(chunk, HINTS)
    expect(result).toContain('Tallowmere')
    expect(result).toContain('Tiamat')
    expect(result).toContain('Iz') // "is" mishear triggers
  })

  it('is case-insensitive', () => {
    const chunk = 'TALLOWMERE waited at the gate.'
    expect(pickHintsFor(chunk, HINTS)).toContain('Tallowmere')
  })

  it('returns "" when the hints array is empty', () => {
    expect(pickHintsFor('any text', [])).toBe('')
  })

  it('returns "" when the chunk is empty', () => {
    expect(pickHintsFor('', HINTS)).toBe('')
  })

  it('output format matches formatContextualHints for the filtered subset', () => {
    const chunk = 'Tallowmere waved them inside.'
    const filtered = pickHintsFor(chunk, HINTS)
    const manual = formatContextualHints(HINTS.filter((h) => h.canonical === 'Tallowmere'))
    expect(filtered).toBe(manual)
  })
})
