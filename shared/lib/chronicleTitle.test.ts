import { describe, expect, it } from 'vitest'
import { splitTitle } from './chronicleTitle.js'

describe('splitTitle', () => {
  it('takes a heading on the first line, and only there', () => {
    expect(splitTitle('\n# **The Lantern Inn**\n\nThey went in.')).toEqual({ title: 'The Lantern Inn', body: 'They went in.' })
    expect(splitTitle('They went in.\n\n# Later')).toEqual({ body: 'They went in.\n\n# Later' })
    expect(splitTitle('## A part\n\nText')).toEqual({ body: '## A part\n\nText' })
    expect(splitTitle('<!--TUSKS-KEPT:a-1-->\n# The Lantern Inn\n\nThey went in.')).toEqual({ title: 'The Lantern Inn', body: 'They went in.' })
    expect(splitTitle('')).toEqual({ body: '' })
  })
})
