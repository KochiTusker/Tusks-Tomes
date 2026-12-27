// Renders a chronicle to .docx, then round-trips it back to markdown (via the
// same mammoth-based converter the lore import uses) so we can assert on the
// actual document content — which sections landed and in what shape.

import { describe, expect, it } from 'vitest'
import mammoth from 'mammoth'
import { renderChronicleDocx } from './docxRenderer.js'
import { docxBufferToMarkdown } from '../../lore/index.js'

const EXTRAS = {
  jests: ['The bard tripped over a chicken.'],
  gore: ['The ogre was bisected.'],
  quotes: [{ speaker: 'Meera', line: 'We do not negotiate with mimics.', kind: 'funny' as const }],
}

const CONDENSED = {
  narrative: 'A tighter retelling of the session in a few sentences.',
  bulletPoints: ['The party reached the cathedral.', 'They fought the ogre.'],
}

const CHRONICLE = 'The party marched at dawn toward the Obsidian Spire.\n\nBattle was joined at the gates.'

describe('renderChronicleDocx', () => {
  it('full mode includes the chronicle AND the condensed chronicle + recap', async () => {
    const buf = await renderChronicleDocx({
      campaign: 'The Lantern Road',
      sessionNumber: 24,
      chronicle: CHRONICLE,
      extras: EXTRAS,
      condensed: CONDENSED,
      mode: 'full',
    })
    const md = await docxBufferToMarkdown(buf)
    expect(md).toContain('Chronicle')
    expect(md).toContain('marched at dawn')
    // The fix: full mode now carries the condensed forms too.
    expect(md).toContain('Condensed Chronicle')
    expect(md).toContain('tighter retelling')
    expect(md).toContain('Catch-up Recap')
    expect(md).toContain('reached the cathedral')
    // Extras present in both modes.
    expect(md).toContain('Gallery of Jests')
    expect(md).toContain('Gallery of Gore')
    expect(md).toContain('Memorable Quotes')
  })

  it('gives a quote its setting, and quote marks only to what was spoken', async () => {
    const quotes = [
      { speaker: 'Meera', line: 'I kick the door in.', how: 'narrated' as const, context: 'The mimic is behind it.' },
      { speaker: 'Ragnhild', line: 'Is that a nine?', how: 'table' as const },
      { speaker: 'Meera', line: 'flat', exchange: [{ speaker: 'Meera', line: 'I bow.', how: 'narrated' as const }, { speaker: 'Meera', line: 'After you.' }] },
    ]
    const buf = await renderChronicleDocx({ campaign: 'C', sessionNumber: 1, chronicle: CHRONICLE, extras: { ...EXTRAS, quotes }, condensed: null, mode: 'full' })
    const { value } = await mammoth.extractRawText({ buffer: buf })
    expect(value).toContain('Meera (narrating): I kick the door in.')
    expect(value).toContain('The mimic is behind it.')
    expect(value).toContain('Ragnhild (table talk): "Is that a nine?"')
    expect(value).toContain('Meera: I bow. "After you."')
  })

  it('puts the lines behind a jest beneath it', async () => {
    const exchanges = {
      [EXTRAS.jests[0]]: [
        { speaker: 'Meera', line: 'Whose chicken is this?' },
        { speaker: 'Ragnhild', line: 'Yours now.' },
      ],
    }
    const extras = { ...EXTRAS, exchanges }
    const buf = await renderChronicleDocx({ campaign: 'C', sessionNumber: 1, chronicle: CHRONICLE, extras, condensed: null, mode: 'full' })
    const md = await docxBufferToMarkdown(buf)
    const at = ['tripped over a chicken', 'Whose chicken is this?', 'Yours now.', 'Gallery of Gore'].map((t) => md.indexOf(t))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
  })

  it('condensed mode includes the condensed narrative but not the full chronicle body', async () => {
    const buf = await renderChronicleDocx({
      campaign: 'The Lantern Road',
      sessionNumber: 24,
      chronicle: CHRONICLE,
      extras: EXTRAS,
      condensed: CONDENSED,
      mode: 'condensed',
    })
    const md = await docxBufferToMarkdown(buf)
    expect(md).toContain('Condensed Chronicle')
    expect(md).toContain('tighter retelling')
    expect(md).toContain('Catch-up Recap')
    // The long Phase 3 prose is omitted in condensed mode.
    expect(md).not.toContain('marched at dawn')
  })

  it('full mode without a condensed output renders just the chronicle + extras', async () => {
    const buf = await renderChronicleDocx({
      campaign: 'The Lantern Road',
      sessionNumber: 24,
      chronicle: CHRONICLE,
      extras: EXTRAS,
      condensed: null,
      mode: 'full',
    })
    const md = await docxBufferToMarkdown(buf)
    expect(md).toContain('marched at dawn')
    expect(md).not.toContain('Condensed Chronicle')
    expect(md).not.toContain('Catch-up Recap')
  })

  it('a quick recap gets its own section, without an empty condensed one', async () => {
    const buf = await renderChronicleDocx({
      campaign: 'The Lantern Road',
      sessionNumber: 24,
      chronicle: CHRONICLE,
      extras: EXTRAS,
      condensed: { narrative: '', bulletPoints: [], quickRecap: { narrative: 'In brief, they won.', bulletPoints: ['The gate fell.'] } },
      mode: 'full',
    })
    const md = await docxBufferToMarkdown(buf)
    expect(md).toContain('Quick Recap')
    expect(md).toContain('In brief, they won.')
    expect(md).toContain('The gate fell.')
    expect(md).not.toContain('Condensed Chronicle')
  })

  const asMarkdown = async (chronicle: string) =>
    docxBufferToMarkdown(await renderChronicleDocx({ campaign: 'C', sessionNumber: 1, chronicle, extras: null, condensed: null, mode: 'full' }))

  it('turns the stars around a word into italics and bold', async () => {
    const buf = await renderChronicleDocx({
      campaign: 'C', sessionNumber: 1, chronicle: 'It was *dense* and **very dark**, she said.', extras: null, condensed: null, mode: 'full',
    })
    const { value } = await mammoth.convertToHtml({ buffer: buf })
    expect(value).toContain('It was <em>dense</em> and <strong>very dark</strong>, she said.')
  })

  it.each([
    ['## **Act One**', '<h2><strong>Act One</strong></h2>'],
    ['*He said **no** loudly*', '<em>He said </em><strong><em>no</em></strong><em> loudly</em>'],
    ['**Bold with *inner* word**', '<strong>Bold with <em>inner</em> word</strong>'],
    ['1. One\n2. Two', '<p>1. One</p><p>2. Two</p>'],
    ['Down we go,\ndeep below', 'Down we go,<br />deep below'],
  ])('%j reads as it was meant', async (chronicle, html) => {
    const buf = await renderChronicleDocx({ campaign: 'C', sessionNumber: 1, chronicle, extras: null, condensed: null, mode: 'full' })
    expect((await mammoth.convertToHtml({ buffer: buf })).value).toContain(html)
  })

  it.each(['п***а и п***ц', 'Holy s*** and what the f***, he said.', '2 * 3 * 4 and 5*6*7', 'snake_case_name', '* * *'])('leaves other stars alone: %s', async (text) => {
    const buf = await renderChronicleDocx({ campaign: 'C', sessionNumber: 1, chronicle: text, extras: null, condensed: null, mode: 'full' })
    expect((await mammoth.extractRawText({ buffer: buf })).value).toContain(text)
  })

  it('a heading and a list in the prose are a real heading and a real list', async () => {
    const md = await asMarkdown('They rode.\n## The Gate\nIt fell.\n\n- one\n  - two\n\nThen slept.')
    expect(md).toMatch(/^## The Gate$/m)
    expect(md).toMatch(/^- +one\n+\s+- +two$/m)
    expect(md).toMatch(/^Then slept\.$/m)
  })
})
