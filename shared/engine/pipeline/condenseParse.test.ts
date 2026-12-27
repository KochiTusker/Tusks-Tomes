import { describe, expect, it } from 'vitest'
import { parseCondenseChunk, salvageCondenseChunk } from './condenseParse.js'

describe('parseCondenseChunk', () => {
  it('reads well-formed output unchanged, trimming fields', () => {
    const raw = JSON.stringify({ narrative: '  The gate held.  ', bulletPoints: [' One. ', '', 'Two.'] })
    expect(parseCondenseChunk(raw)).toEqual({ narrative: 'The gate held.', bulletPoints: ['One.', 'Two.'] })
  })

  it('keeps an empty-but-valid object (the refusal sentinel) as an empty result, not a failure', () => {
    expect(parseCondenseChunk('{"narrative":"","bulletPoints":[]}')).toEqual({ narrative: '', bulletPoints: [] })
  })

  it('recovers a narrative whose dialogue quotes were left unescaped', () => {
    const raw =
      '```json\n{\n  "narrative": "The captain turned. "Hand it over," she said, and the room went still.\\n\\nNobody moved.",\n' +
      '  "bulletPoints": ["The party met the captain.", "The captain demanded the map."]\n}\n```'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'The captain turned. "Hand it over," she said, and the room went still.\n\nNobody moved.',
      bulletPoints: ['The party met the captain.', 'The captain demanded the map.'],
    })
  })

  it('recovers bullets that carry bare quotes', () => {
    const raw = '{"narrative": "Short.", "bulletPoints": ["Vell shouted "run" at the gate.", "They ran."]}'
    expect(parseCondenseChunk(raw)?.bulletPoints).toEqual(['Vell shouted "run" at the gate.', 'They ran.'])
  })

  it('recovers when bulletPoints comes before narrative', () => {
    const raw = '{"bulletPoints": ["First."], "narrative": "He said "no" twice."}'
    expect(parseCondenseChunk(raw)).toEqual({ narrative: 'He said "no" twice.', bulletPoints: ['First.'] })
  })

  it('stops the narrative before bulletPoints when a stray closing bracket replaces the separator', () => {
    const raw =
      '{\n"narrative": "PC-Alpha said "hold on" and ran.\n],\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })

    const withQuote =
      '{\n"narrative": "PC-Alpha said "hold on" and ran."\n],\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(withQuote)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('stops the narrative before bulletPoints when a stray closing brace replaces the separator', () => {
    const withQuote =
      '{\n"narrative": "PC-Alpha said "hold on" and ran."\n},\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(withQuote)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })

    const withoutQuote =
      '{\n"narrative": "PC-Alpha said "hold on" and ran.\n},\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(withoutQuote)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('stops the narrative before bulletPoints when doubled closing brackets replace the separator', () => {
    const withQuote =
      '{\n"narrative": "PC-Alpha said "hold on" and ran."\n]],\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(withQuote)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })

    const withoutQuote =
      '{\n"narrative": "PC-Alpha said "hold on" and ran.\n]],\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(withoutQuote)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('preserves a closing bracket inside prose before a stray delimiter', () => {
    const raw =
      '{\n"narrative": "PC-Alpha read "the map [see below]""\n},\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha read "the map [see below]"',
      bulletPoints: ['One thing.'],
    })

    const beforeQuote =
      '{\n"narrative": "PC-Alpha read "go" on the map [see below]"\n},\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(beforeQuote)).toEqual({
      narrative: 'PC-Alpha read "go" on the map [see below]',
      bulletPoints: ['One thing.'],
    })

    const doubled =
      '{\n"narrative": "PC-Alpha read "go" on the map [see below]"\n]],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(doubled)).toEqual({
      narrative: 'PC-Alpha read "go" on the map [see below]',
      bulletPoints: ['One thing.'],
    })

    const noQuote =
      '{\n"narrative": "PC-Alpha read "go" on the map [see below]\n],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(noQuote)).toEqual({
      narrative: 'PC-Alpha read "go" on the map [see below]',
      bulletPoints: ['One thing.'],
    })

    const wikiLink =
      '{\n"narrative": "PC-Alpha read "go" near [[Waterdeep]]\n],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(wikiLink)).toEqual({
      narrative: 'PC-Alpha read "go" near [[Waterdeep]]',
      bulletPoints: ['One thing.'],
    })
  })

  it('preserves a trailing [sic] bracket when salvaging before bulletPoints', () => {
    const raw =
      '{\n"narrative": "PC-Alpha read "Kepe out" [sic]"\n],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha read "Kepe out" [sic]',
      bulletPoints: ['One thing.'],
    })
  })

  it('preserves a trailing bare closing dialogue quote when salvaging before bulletPoints', () => {
    const raw =
      '{\n"narrative": "PC-Alpha said, "Run.""\n],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said, "Run."',
      bulletPoints: ['One thing.'],
    })
  })

  it('preserves a trailing escaped dialogue quote without leaving a stray backslash', () => {
    const raw =
      '{\n"narrative": "PC-Alpha said, \\"Run.\\""\n],\n"bulletPoints": ["One thing."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said, "Run."',
      bulletPoints: ['One thing.'],
    })
  })

  it('handles CRLF line endings when salvaging before bulletPoints', () => {
    const raw =
      '{\r\n"narrative": "PC-Alpha held the gate."\r\n],\r\n"bulletPoints": ["One thing.", "Another."]\r\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha held the gate.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('handles a missing comma before bulletPoints when salvaging', () => {
    const raw =
      '{\n"narrative": "PC-Alpha said "hold on" and ran."\n"bulletPoints": ["One thing.", "Another."]\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('recovers the narrative with empty bullets from a malformed reply with no bulletPoints', () => {
    const raw =
      '{\n"narrative": "PC-Alpha said "hold on" and ran."\n}'
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: [],
    })
  })

  it('keeps strict valid-JSON replies with dialogue quotes unchanged', () => {
    const raw = JSON.stringify({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
    expect(parseCondenseChunk(raw)).toEqual({
      narrative: 'PC-Alpha said "hold on" and ran.',
      bulletPoints: ['One thing.', 'Another.'],
    })
  })

  it('returns null when there is nothing to recover', () => {
    expect(parseCondenseChunk('I could not condense this chronicle.')).toBeNull()
    expect(parseCondenseChunk('{"summary": "wrong shape"}')).toBeNull()
  })
})

describe('salvageCondenseChunk', () => {
  it('returns null when the narrative key is missing', () => {
    expect(salvageCondenseChunk('{"bulletPoints": ["a"]}')).toBeNull()
  })
})
