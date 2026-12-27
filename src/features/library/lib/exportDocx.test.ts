import { describe, expect, it } from 'vitest'
import { fileBase } from './exportDocx'

describe('fileBase', () => {
  it('keeps a name in any alphabet, cut by letters to what every disk takes', () => {
    expect(fileBase({ campaign: 'Campaign Älpha', sessionNumber: 1.5 })).toBe('Campaign_Älpha-session-1.5')
    const long = fileBase({ campaign: '🐉'.repeat(200), sessionNumber: 12 })
    expect(new TextEncoder().encode(`${long}-condensed.docx`).length).toBeLessThan(255)
    expect(long).not.toContain('\ufffd')
    expect(fileBase({ campaign: '..', sessionNumber: 1 })).toBe('_-session-1')
  })
})
