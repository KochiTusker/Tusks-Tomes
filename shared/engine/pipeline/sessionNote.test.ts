import { describe, expect, it } from 'vitest'
import { assembleIndex, type EntityRecord } from '../../contracts/aliasIndex.js'
import { knownNotes, linkNotes } from './noteLinks.js'
import { sessionNote, type NoteSource } from './sessionNote.js'

const SESSION: NoteSource = {
  campaign: 'The "Ash" Road: north',
  sessionNumber: 7,
  playedOn: '2026-11-13',
  chronicle: 'They rode.',
  groundedTranscript: '[PC-Alpha (Player 1)] We ride.\n[DM (Player 2)] You do.\n[Guard (Player 2)] Halt.\n[PC-Beta (Player 3)] No.',
  condensed: { narrative: 'In short, they rode to Place-One.', bulletPoints: ['PC-Alpha met NPC-Gamma of Guild-One.'] },
  extras: {
    jests: ['A horse is named.'],
    gore: [],
    quotes: [
      { speaker: 'PC-Beta', line: 'No.', kind: 'dark' },
      { speaker: 'PC-Alpha & DM', line: 'x', kind: 'funny', context: 'At the gate.', exchange: [{ speaker: 'PC-Alpha', line: 'We ride.' }, { speaker: 'DM', line: 'You do.' }, { speaker: 'DM', line: 'The gate opens.', how: 'narrated' }] },
    ],
  },
}

const entity = (name: string, type: EntityRecord['type'], more: Partial<EntityRecord> = {}): EntityRecord => ({
  name, type, aliases: [], affiliations: [], section: name, file: `People/${name}.md`, ...more,
})
const notes = (...records: EntityRecord[]) => knownNotes(assembleIndex(records, { withFrontmatter: [], withoutFrontmatter: [] }))

describe('a session as a note', () => {
  it('has properties, the short version as its chronicle, and one list of quotes with each exchange nested', () => {
    expect(sessionNote(SESSION, 'short')).toBe(`---
type: session
campaign: "The \\"Ash\\" Road: north"
session: 7
played: 2026-11-13
characters:
  - "PC-Alpha"
  - "PC-Beta"
previous: "[[Session 6]]"
next: "[[Session 8]]"
---

## Chronicle

In short, they rode to Place-One.

## Key Events
- PC-Alpha met NPC-Gamma of Guild-One.

## Jests
- A horse is named.

## Quotes
- **PC-Beta:** "No."
- **PC-Alpha & DM** — _At the gate._
  - **PC-Alpha:** "We ride."
  - **DM:** "You do." The gate opens.
`)
  })

  it('links the notes the user has, in the text and as properties', () => {
    const vault = notes(entity('PC-Alpha', 'character'), entity('NPC-Gamma', 'character'), entity('Place-One', 'location'), entity('Guild-One', 'faction'))
    const note = sessionNote(SESSION, 'short', vault)
    expect(note).toContain('characters:\n  - "[[PC-Alpha]]"\n  - "PC-Beta"\nnpcs:\n  - "[[NPC-Gamma]]"\nlocations:\n  - "[[Place-One]]"\nfactions:\n  - "[[Guild-One]]"\nprevious:')
    expect(note).toContain('they rode to [[Place-One]].')
    expect(note).toContain('- [[PC-Alpha]] met [[NPC-Gamma]] of [[Guild-One]].')
    expect(note).toContain('- **PC-Alpha:** "We ride."'.replace('- ', '  - '))
  })

  it('stays readable when a record was edited by hand, and keeps a bullet whole', () => {
    const note = sessionNote({ ...SESSION, sessionNumber: 0, playedOn: '13/11: x', extras: { jests: ['One.\n\nTwo.'], gore: [], quotes: [] } }, 'short')
    expect(note).toContain('\nsession:\nplayed:\n')
    expect(note).toContain('\nprevious:\nnext:\n')
    expect(note).toContain('- One. Two.')
  })

  it('makes real lists of typed bullets, one line for each entry', () => {
    const condensed = { narrative: 'They rode.\n• North\n  • Slowly', bulletPoints: ['• A gate\nopened.', '- A bell rang.', 'The road\n  • North\n  - *Then* east'], quickRecap: { narrative: '• In short.', bulletPoints: [] } }
    const note = sessionNote({ ...SESSION, condensed, extras: { jests: ['• A pause.'], gore: [], quotes: [] } }, 'short')
    expect(note).toContain('They rode.\n- North\n  - Slowly\n')
    expect(note).toContain('## Key Events\n- A gate opened.\n- A bell rang.\n- The road\n  - North\n  - *Then* east\n')
    expect(note).toContain('## Quick Recap\n\n- In short.\n')
    expect(note).toContain('## Jests\n- A pause.\n')
  })

  it('calls a speaker what the table does', () => {
    const groundedTranscript = '[Gamma Stone (Guest)] No.\n[DM (Host)] Gamma? Gamma! Gamma.'
    const extras = { jests: [], gore: [], quotes: [{ speaker: 'Gamma Stone', line: 'No.', kind: 'dark' as const }] }
    const note = sessionNote({ ...SESSION, groundedTranscript, extras }, 'short')
    expect(note).toContain('- **Gamma:** "No."')
    expect(note).toContain('characters:\n  - "Gamma Stone"\n')
  })

  it('leaves what nobody has said empty, and never guesses the day', () => {
    const transcribed = { transcribedOn: '2026-12-01' }
    const note = sessionNote({ ...SESSION, ...transcribed, campaign: '', sessionNumber: 1, playedOn: undefined, groundedTranscript: undefined }, 'full')
    expect(note).toContain('---\ntype: session\ncampaign:\nsession: 1\nplayed:\ncharacters:\nprevious:\nnext: "[[Session 2]]"\n---\n')
    expect(note).toContain('## Chronicle\n\nThey rode.')
    expect(note).not.toContain('2026')
  })
})

describe('links to notes', () => {
  const link = (text: string, ...records: EntityRecord[]) => linkNotes([text], notes(...records)).texts[0]
  const gamma = entity('Gamma Stone', 'character', { aliases: ['Gamma'] })

  it('links the first mention only, showing the words that are there', () => {
    expect(link('Gamma waved. Gamma Stone left.', gamma)).toBe('[[Gamma Stone|Gamma]] waved. Gamma Stone left.')
    expect(link("Gamma Stone's hat", gamma)).toBe("[[Gamma Stone]]'s hat")
  })

  it('leaves speech, headings, links and parts of words alone', () => {
    const text = '## Gamma\n"Gamma!" he said. “Gamma?” [[Gamma]] [Gamma](x) Gammas'
    expect(link(text, gamma)).toBe(text)
  })

  it('leaves a name out when it could be two notes, or an ordinary word', () => {
    expect(link('Gamma waved.', gamma, entity('Gamma Hill', 'location', { aliases: ['Gamma'] }))).toBe('Gamma waved.')
    expect(link('Rust fell. The rust spread.', entity('Rust', 'character'))).toBe('Rust fell. The rust spread.')
    expect(link('Magic is odd.', entity('Magic', 'other'))).toBe('Magic is odd.')
    expect(link('Aide came.', entity('Someone', 'character', { nicknames: ['Aide'] }))).toBe('Aide came.')
  })

  it('leaves tables, code blocks and addresses whole, and one word of a longer name', () => {
    const text = '| Gamma | 3 |\n```\nGamma\n```\nhttps://example.com/Gamma and Gamma Marr'
    expect(link(text, gamma)).toBe(text)
  })

  it('names no note a link could not reach', () => {
    const twice = [entity('Gate', 'location', { file: 'A/Gate.md' }), entity('Gate of A', 'location', { file: 'B/Gate.md' })]
    expect(notes(...twice)).toEqual([])
    const same = assembleIndex([entity('Gate', 'location', { file: 'A/Gate.md' })], { withFrontmatter: ['A/Gate.md', 'B/Gate.md'], withoutFrontmatter: [] })
    expect(knownNotes(same)).toEqual([])
    expect(notes(entity('A#B', 'location', { file: 'A#B.md' }))).toEqual([])
    expect(notes(entity('Old Name', 'location', { file: 'Places/New Name.md' }))[0]).toMatchObject({ note: 'New Name', forms: ['Old Name'] })
  })
})
