import { describe, expect, it } from 'vitest'
import { promoteHeadings } from './headingPromotion.js'

describe('promoteHeadings', () => {
  it('returns input unchanged when any # heading already exists', () => {
    const md = '# Existing\n\nBrontar Flintmantle\n\nSome longer body text that should not be promoted.'
    expect(promoteHeadings(md)).toBe(md)
  })

  it('promotes a Title Case line followed by long prose', () => {
    const md = [
      'The Alderwhistle',
      '',
      'The Alderwhistle are tidal flats that vanish twice a day, crossed only by paid bell-ringers.',
    ].join('\n')
    const out = promoteHeadings(md)
    expect(out.split('\n')[0]).toBe('# The Alderwhistle')
  })

  it('promotes a Title Case line followed by structural Capital: line', () => {
    const md = [
      'Pellmarsh',
      '',
      'Capital: Flintmarrow',
      '',
      'Location: On the seaward side of Rimecrown',
    ].join('\n')
    const out = promoteHeadings(md)
    expect(out.split('\n')[0]).toBe('# Pellmarsh')
  })

  it('does NOT promote a sentence ending in punctuation', () => {
    const md = [
      'This is a sentence.',
      '',
      'And here is another paragraph with enough content to qualify on length grounds.',
    ].join('\n')
    expect(promoteHeadings(md)).toBe(md)
  })

  it('does NOT promote a list item starting with -', () => {
    const md = [
      '- Bullet item one',
      '',
      'And a second long paragraph that is much longer than forty characters in length.',
    ].join('\n')
    expect(promoteHeadings(md)).toBe(md)
  })

  it('does NOT promote a key:value line', () => {
    const md = [
      'Capital: Flintmarrow',
      '',
      'A long enough paragraph to satisfy the content length check easily.',
    ].join('\n')
    expect(promoteHeadings(md)).toBe(md)
  })

  it('handles CRLF line endings', () => {
    const md = 'The Alderwhistle\r\n\r\nThe Alderwhistle are tidal flats that vanish twice a day at the bell.'
    const out = promoteHeadings(md)
    expect(out.startsWith('# The Alderwhistle')).toBe(true)
  })
})
